import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrent } from '@tauri-apps/plugin-deep-link';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Calendar,
  CheckCircle2,
  ExternalLink,
  FileText,
  LoaderCircle,
  PlugZap,
  Settings,
} from 'lucide-react';

interface NotionDB {
  id: string;
  title: string;
}

interface IntegrationStatus {
  provider: 'notion' | 'google_calendar';
  connected: boolean;
  workspaceName?: string | null;
}

type ProviderKey = 'notion' | 'google';

const providerLabels: Record<ProviderKey, string> = {
  notion: 'Notion',
  google: 'Google Calendar',
};

function parseProviderStatus(url: string): { provider: ProviderKey | null; status: string | null } {
  try {
    const parsed = new URL(url);
    const provider = parsed.searchParams.get('provider');
    const status = parsed.searchParams.get('status');

    if (provider === 'notion' || provider === 'google') {
      return { provider, status };
    }
  } catch (_) {
    // Ignore malformed deep links.
  }

  return { provider: null, status: null };
}

export const IntegrationsView: React.FC = () => {
  const [notionConnected, setNotionConnected] = useState(false);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [notionWorkspace, setNotionWorkspace] = useState('');
  const [pendingProvider, setPendingProvider] = useState<ProviderKey | null>(null);
  const [notionDbs, setNotionDbs] = useState<NotionDB[]>([]);
  const [selectedDb, setSelectedDb] = useState('');
  const [followUpEmails, setFollowUpEmails] = useState(true);
  const [osNotifications, setOsNotifications] = useState(false);
  const [syncInterval, setSyncInterval] = useState('15');

  const loadStatuses = async () => {
    const statuses = await invoke<IntegrationStatus[]>('get_integration_status');
    const notion = statuses.find((item) => item.provider === 'notion');
    const google = statuses.find((item) => item.provider === 'google_calendar');

    setNotionConnected(Boolean(notion?.connected));
    setGoogleConnected(Boolean(google?.connected));
    setNotionWorkspace(notion?.workspaceName ?? '');
  };

  const loadNotionDatabases = async () => {
    try {
      const dbs = await invoke<NotionDB[]>('list_notion_databases');
      setNotionDbs(dbs);
      if (!selectedDb && dbs.length > 0) {
        setSelectedDb(dbs[0].id);
      }
    } catch (_) {
      setNotionDbs([]);
    }
  };

  useEffect(() => {
    let mounted = true;

    const sync = async () => {
      try {
        await loadStatuses();
        if (mounted) {
          const connected = await invoke<boolean>('is_notion_connected');
          if (connected) {
            await loadNotionDatabases();
          }
        }
      } catch (_) {
        // Ignore initial load issues and let the UI remain interactive.
      }
    };

    sync();

    const subscriptions: Promise<() => void>[] = [];

    const completeConnection = async (provider: ProviderKey) => {
      setPendingProvider(null);
      await loadStatuses();

      if (provider === 'notion') {
        await loadNotionDatabases();
        toast.success('Notion connected successfully');
      } else {
        toast.success('Google Calendar connected successfully');
      }
    };

    const processDeepLink = (url: string) => {
      const { provider, status } = parseProviderStatus(url);
      if (!provider) {
        return;
      }

      if (status === 'success') {
        setPendingProvider(provider);
        toast.info(`Finishing ${providerLabels[provider]} connection in NextStop AI...`);
        return;
      }

      if (status === 'error') {
        setPendingProvider(null);
        toast.error(`${providerLabels[provider]} sign-in did not complete`);
      }
    };

    void getCurrent()
      .then((urls) => {
        urls?.forEach(processDeepLink);
      })
      .catch(() => {});

    subscriptions.push(
      listen<string[]>('oauth-deep-link', (event) => {
        const urls = Array.isArray(event.payload) ? event.payload : [];
        urls.forEach(processDeepLink);
      }),
    );

    subscriptions.push(
      listen('notion_connected', () => {
        void completeConnection('notion');
      }),
    );

    subscriptions.push(
      listen('google_connected', () => {
        void completeConnection('google');
      }),
    );

    subscriptions.push(
      listen<{ provider: ProviderKey; message: string }>('integration_oauth_error', (event) => {
        const provider = event.payload?.provider;
        const message = event.payload?.message || 'Authentication failed.';
        if (!provider) {
          return;
        }

        setPendingProvider(null);
        toast.error(`${providerLabels[provider]}: ${message}`);
      }),
    );

    return () => {
      mounted = false;
      subscriptions.forEach(async (unsubscribe) => (await unsubscribe)());
    };
  }, []);

  const connectNotion = async () => {
    try {
      setPendingProvider('notion');
      toast.info('Opening Notion in your browser...');
      await invoke('connect_notion');
      toast.message('Finish the Notion consent screen in your browser, then accept the Open NextStop AI prompt.');
    } catch (error) {
      setPendingProvider(null);
      toast.error(`Failed to connect Notion: ${error}`);
    }
  };

  const disconnectNotion = async () => {
    try {
      await invoke('disconnect_notion');
      setNotionConnected(false);
      setNotionWorkspace('');
      setNotionDbs([]);
      setSelectedDb('');
      toast.info('Notion disconnected');
    } catch (error) {
      toast.error(`Failed: ${error}`);
    }
  };

  const connectGoogle = async () => {
    try {
      setPendingProvider('google');
      toast.info('Opening Google Calendar in your browser...');
      await invoke('connect_google');
      toast.message('Approve access in your browser, then accept the Open NextStop AI prompt.');
    } catch (error) {
      setPendingProvider(null);
      toast.error(`Failed to connect Google Calendar: ${error}`);
    }
  };

  const disconnectGoogle = async () => {
    try {
      await invoke('disconnect_google');
      setGoogleConnected(false);
      toast.info('Google Calendar disconnected');
    } catch (error) {
      toast.error(`Failed: ${error}`);
    }
  };

  const notionBusy = pendingProvider === 'notion';
  const googleBusy = pendingProvider === 'google';

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8 relative">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
          <h1 className="text-3xl font-bold tracking-tight text-white">Integrations</h1>
          <p className="text-sm mt-1.5 bg-gradient-to-r from-sky-400 to-emerald-300 bg-clip-text text-transparent">
            Connect your calendar and workspace tools without leaving the desktop flow.
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mt-8"
        >
          <div className="flex items-center gap-3 mb-4">
            <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">Connected Services</p>
            <Separator className="flex-1 bg-white/[0.04]" />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card className="bg-[#1C1C1C] border-white/[0.06]">
              <CardContent className="p-6">
                <div className="flex items-start justify-between mb-5">
                  <div className="w-12 h-12 rounded-xl bg-zinc-800 border border-white/10 flex items-center justify-center">
                    <FileText className="w-5 h-5 text-white" />
                  </div>
                  <Badge
                    className={`text-[10px] font-semibold px-2.5 py-0.5 ${
                      notionBusy
                        ? 'bg-transparent border-sky-500/30 text-sky-300'
                        : notionConnected
                          ? 'bg-transparent border-emerald-500/30 text-emerald-400'
                          : 'bg-transparent border-zinc-700 text-zinc-500'
                    }`}
                  >
                    {notionBusy ? 'CONNECTING' : notionConnected ? 'CONNECTED' : 'DISCONNECTED'}
                  </Badge>
                </div>

                <h3 className="text-lg font-bold text-white mb-1.5">Notion</h3>
                <p className="text-sm text-zinc-500 mb-5 leading-relaxed">
                  Push structured meeting notes, summaries, and action items into the workspace your team already uses.
                </p>

                {(notionBusy || googleBusy) && notionBusy && (
                  <div className="mb-4 rounded-xl border border-sky-500/20 bg-sky-500/10 px-4 py-3 text-xs text-sky-100">
                    <div className="flex items-center gap-2 font-medium">
                      <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                      Waiting for Notion approval
                    </div>
                    <p className="mt-1 text-sky-100/80">
                      Finish the browser flow, then accept the native Open NextStop AI prompt.
                    </p>
                  </div>
                )}

                {notionConnected ? (
                  <div className="space-y-3">
                    <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/10 px-4 py-3">
                      <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                        <CheckCircle2 className="w-4 h-4" />
                        Connected to {notionWorkspace || 'your Notion workspace'}
                      </div>
                      <p className="mt-1 text-xs text-emerald-100/75">
                        Next we can wire database selection and export templates into this connection.
                      </p>
                    </div>

                    {notionDbs.length > 0 && (
                      <div className="space-y-1.5">
                        <Label className="text-xs text-zinc-500">Accessible Databases</Label>
                        <Select value={selectedDb} onValueChange={(value) => value && setSelectedDb(value)}>
                          <SelectTrigger className="h-9 bg-[#111] border-white/[0.06] text-sm text-zinc-300">
                            <SelectValue placeholder="Select a database" />
                          </SelectTrigger>
                          <SelectContent>
                            {notionDbs.map((db) => (
                              <SelectItem key={db.id} value={db.id}>
                                {db.title}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        onClick={() => void loadNotionDatabases()}
                        className="flex-1 border-white/[0.06] text-zinc-300 hover:text-white hover:bg-white/[0.04] cursor-pointer gap-2"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Refresh
                      </Button>
                      <Button
                        variant="outline"
                        onClick={disconnectNotion}
                        className="flex-1 border-white/[0.06] text-zinc-400 hover:text-white hover:bg-white/[0.04] cursor-pointer gap-2"
                      >
                        <Settings className="w-3.5 h-3.5" />
                        Disconnect
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    onClick={connectNotion}
                    disabled={pendingProvider !== null}
                    className="w-full bg-white text-black hover:bg-zinc-200 font-semibold cursor-pointer gap-2 disabled:opacity-60"
                  >
                    {notionBusy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />}
                    {notionBusy ? 'Connecting...' : 'Connect'}
                  </Button>
                )}
              </CardContent>
            </Card>

            <Card className="bg-[#1C1C1C] border-white/[0.06]">
              <CardContent className="p-6">
                <div className="flex items-start justify-between mb-5">
                  <div className="w-12 h-12 rounded-xl bg-zinc-800 border border-white/10 flex items-center justify-center">
                    <Calendar className="w-5 h-5 text-zinc-300" />
                  </div>
                  <Badge
                    className={`text-[10px] font-semibold px-2.5 py-0.5 ${
                      googleBusy
                        ? 'bg-transparent border-sky-500/30 text-sky-300'
                        : googleConnected
                          ? 'bg-transparent border-emerald-500/30 text-emerald-400'
                          : 'bg-transparent border-zinc-700 text-zinc-500'
                    }`}
                  >
                    {googleBusy ? 'CONNECTING' : googleConnected ? 'CONNECTED' : 'DISCONNECTED'}
                  </Badge>
                </div>

                <h3 className="text-lg font-bold text-white mb-1.5">Google Calendar</h3>
                <p className="text-sm text-zinc-500 mb-5 leading-relaxed">
                  Create meetings and receive desktop reminders right when a scheduled call is about to begin.
                </p>

                {googleBusy && (
                  <div className="mb-4 rounded-xl border border-sky-500/20 bg-sky-500/10 px-4 py-3 text-xs text-sky-100">
                    <div className="flex items-center gap-2 font-medium">
                      <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
                      Waiting for Google approval
                    </div>
                    <p className="mt-1 text-sky-100/80">
                      Complete the Google sign-in in your browser and use the browser prompt to reopen NextStop AI.
                    </p>
                  </div>
                )}

                {googleConnected ? (
                  <div className="space-y-3">
                    <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/10 px-4 py-3">
                      <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                        <CheckCircle2 className="w-4 h-4" />
                        Calendar connection is active
                      </div>
                      <p className="mt-1 text-xs text-emerald-100/75">
                        This unlocks scheduled meeting creation, reminders, and follow-up automation from the desktop app.
                      </p>
                    </div>

                    <Button
                      variant="outline"
                      onClick={disconnectGoogle}
                      className="w-full border-white/[0.06] text-zinc-400 hover:text-white hover:bg-white/[0.04] cursor-pointer gap-2"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      Disconnect
                    </Button>
                  </div>
                ) : (
                  <Button
                    onClick={connectGoogle}
                    disabled={pendingProvider !== null}
                    className="w-full bg-white text-black hover:bg-zinc-200 font-semibold cursor-pointer gap-2 disabled:opacity-60"
                  >
                    {googleBusy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />}
                    {googleBusy ? 'Connecting...' : 'Connect'}
                  </Button>
                )}
              </CardContent>
            </Card>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="mt-10"
        >
          <div className="flex items-center gap-3 mb-4">
            <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">Global Preferences</p>
            <Separator className="flex-1 bg-white/[0.04]" />
          </div>

          <Card className="bg-[#1C1C1C] border-white/[0.06]">
            <CardContent className="p-0">
              <div className="flex items-center justify-between px-6 py-5">
                <div>
                  <p className="text-sm font-semibold text-white">Follow-up Emails</p>
                  <p className="text-xs text-zinc-500 mt-0.5 max-w-md">
                    Automatically send recap emails after major integration syncs or meeting summaries.
                  </p>
                </div>
                <Switch checked={followUpEmails} onCheckedChange={setFollowUpEmails} className="cursor-pointer" />
              </div>

              <Separator className="bg-white/[0.04]" />

              <div className="flex items-center justify-between px-6 py-5">
                <div>
                  <p className="text-sm font-semibold text-white">OS Notifications</p>
                  <p className="text-xs text-zinc-500 mt-0.5 max-w-md">
                    Notify me when scheduled meetings start or when an integration needs attention.
                  </p>
                </div>
                <Switch checked={osNotifications} onCheckedChange={setOsNotifications} className="cursor-pointer" />
              </div>

              <Separator className="bg-white/[0.04]" />

              <div className="flex items-center justify-between px-6 py-5">
                <div>
                  <p className="text-sm font-semibold text-white">Sync Interval</p>
                  <p className="text-xs text-zinc-500 mt-0.5 max-w-md">
                    Control how often NextStop checks connected services for fresh calendar and workspace data.
                  </p>
                </div>
                <Select value={syncInterval} onValueChange={(value) => value && setSyncInterval(value)}>
                  <SelectTrigger className="w-[160px] h-9 bg-[#111] border-white/[0.06] text-sm text-zinc-300 cursor-pointer">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="5">Every 5 minutes</SelectItem>
                    <SelectItem value="15">Every 15 minutes</SelectItem>
                    <SelectItem value="30">Every 30 minutes</SelectItem>
                    <SelectItem value="60">Every hour</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </ScrollArea>
  );
};
