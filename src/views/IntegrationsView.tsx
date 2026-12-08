import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrent } from '@tauri-apps/plugin-deep-link';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  FileText,
  LoaderCircle,
  PlugZap,
  Settings,
} from 'lucide-react';

interface IntegrationStatus {
  provider: 'notion' | 'google_calendar';
  connected: boolean;
  workspaceName?: string | null;
  needsReconnect?: boolean;
  warningMessage?: string | null;
}

type ProviderKey = 'notion' | 'google';

interface IntegrationsViewProps {
  onOpenGoogle: () => void;
  onOpenNotion: () => void;
}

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

export const IntegrationsView: React.FC<IntegrationsViewProps> = ({
  onOpenGoogle,
  onOpenNotion,
}) => {
  const [notionConnected, setNotionConnected] = useState(false);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [googleNeedsReconnect, setGoogleNeedsReconnect] = useState(false);
  const [googleWarningMessage, setGoogleWarningMessage] = useState('');
  const [notionWorkspace, setNotionWorkspace] = useState('');
  const [pendingProvider, setPendingProvider] = useState<ProviderKey | null>(null);
  const [followUpEmails, setFollowUpEmails] = useState(true);
  const [osNotifications, setOsNotifications] = useState(false);
  const [syncInterval, setSyncInterval] = useState('15');

  const loadStatuses = async () => {
    const statuses = await invoke<IntegrationStatus[]>('get_integration_status');
    const notion = statuses.find((item) => item.provider === 'notion');
    const google = statuses.find((item) => item.provider === 'google_calendar');
    const nextNotionConnected = Boolean(notion?.connected);
    const nextGoogleConnected = Boolean(google?.connected);
    const nextGoogleNeedsReconnect = Boolean(google?.needsReconnect);

    setNotionConnected(nextNotionConnected);
    setGoogleConnected(nextGoogleConnected);
    setGoogleNeedsReconnect(nextGoogleNeedsReconnect);
    setGoogleWarningMessage(google?.warningMessage ?? '');
    setNotionWorkspace(notion?.workspaceName ?? '');

    return {
      notion: nextNotionConnected,
      google: nextGoogleConnected,
    };
  };

  useEffect(() => {
    const subscriptions: Promise<() => void>[] = [];
    let isActive = true;

    const finishPendingProvider = async (provider: ProviderKey) => {
      for (let attempt = 0; attempt < 8 && isActive; attempt += 1) {
        try {
          const statuses = await loadStatuses();
          if (statuses[provider]) {
            setPendingProvider((current) => (current === provider ? null : current));
            toast.success(`${providerLabels[provider]} connected successfully`);
            return;
          }
        } catch (_) {
          // The next retry gives the app a moment to settle after the browser callback.
        }

        await new Promise((resolve) => window.setTimeout(resolve, attempt === 0 ? 250 : 500));
      }

      if (!isActive) {
        return;
      }

      setPendingProvider((current) => (current === provider ? null : current));
      await loadStatuses().catch(() => {});
      toast.error(
        `${providerLabels[provider]} finished in the browser, but NextStop AI could not confirm the connection yet.`,
      );
    };

    const processDeepLink = (url: string) => {
      const { provider, status } = parseProviderStatus(url);
      if (!provider) {
        return;
      }

      if (status === 'success') {
        setPendingProvider(provider);
        toast.info(`Finishing ${providerLabels[provider]} connection in NextStop AI...`);
        void finishPendingProvider(provider);
        return;
      }

      if (status === 'error') {
        setPendingProvider(null);
        toast.error(`${providerLabels[provider]} sign-in did not complete`);
      }
    };

    void loadStatuses().catch(() => {});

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
        setPendingProvider((current) => (current === 'notion' ? null : current));
        void loadStatuses();
      }),
    );

    subscriptions.push(
      listen('google_connected', () => {
        setPendingProvider((current) => (current === 'google' ? null : current));
        void loadStatuses();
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

    subscriptions.push(
      listen<{ provider: ProviderKey; message: string }>('integration_oauth_warning', (event) => {
        const provider = event.payload?.provider;
        const message = event.payload?.message;
        if (!provider || !message) {
          return;
        }

        toast.warning(`${providerLabels[provider]}: ${message}`);
        void loadStatuses();
      }),
    );

    return () => {
      isActive = false;
      subscriptions.forEach(async (unsubscribe) => (await unsubscribe)());
    };
  }, []);

  const connectNotion = async () => {
    try {
      setPendingProvider('notion');
      toast.info('Opening Notion in your browser...');
      await invoke('connect_notion');
      toast.message(
        'Finish the Notion consent screen in your browser, then accept the Open NextStop AI prompt.',
      );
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
      setGoogleNeedsReconnect(false);
      setGoogleWarningMessage('');
      toast.info('Google Calendar disconnected');
    } catch (error) {
      toast.error(`Failed: ${error}`);
    }
  };

  const notionBusy = pendingProvider === 'notion';
  const googleBusy = pendingProvider === 'google';

  return (
    <ScrollArea className="h-full">
      <div className="relative mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
          <h1 className="text-3xl font-bold tracking-tight text-white">Integrations</h1>
          <p className="mt-1.5 bg-gradient-to-r from-sky-400 to-emerald-300 bg-clip-text text-sm text-transparent">
            Use this hub to connect services first, then manage each workflow from its dedicated
            Google or Notion workspace.
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mt-8"
        >
          <div className="mb-4 flex items-center gap-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Connected Services
            </p>
            <Separator className="flex-1 bg-white/[0.04]" />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
              <CardContent className="p-6">
                <div className="mb-5 flex items-start justify-between">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-zinc-800">
                    <Calendar className="h-5 w-5 text-zinc-300" />
                  </div>
                  <Badge
                    className={`px-2.5 py-0.5 text-[10px] font-semibold ${
                      googleBusy
                        ? 'border-sky-500/30 bg-transparent text-sky-300'
                        : googleConnected
                          ? 'border-emerald-500/30 bg-transparent text-emerald-400'
                          : 'border-zinc-700 bg-transparent text-zinc-500'
                    }`}
                  >
                    {googleBusy ? 'CONNECTING' : googleConnected ? 'CONNECTED' : 'DISCONNECTED'}
                  </Badge>
                </div>

                <h3 className="mb-1.5 text-lg font-bold text-white">Google</h3>
                <p className="mb-5 text-sm leading-relaxed text-zinc-500">
                  Connect Google Calendar here, then use the Google page to create Meet links,
                  schedule events, and open upcoming meetings.
                </p>

                {googleBusy && (
                  <div className="brand-subcard mb-4 rounded-xl border border-sky-500/20 bg-sky-500/10 px-4 py-3 text-xs text-sky-100">
                    <div className="flex items-center gap-2 font-medium">
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      Waiting for Google approval
                    </div>
                    <p className="mt-1 text-sky-100/80">
                      Complete the browser sign-in flow, then return to NextStop AI.
                    </p>
                  </div>
                )}

                {googleConnected ? (
                  <div className="space-y-3">
                    <div className="brand-subcard rounded-xl border border-emerald-500/15 bg-emerald-500/10 px-4 py-3">
                      <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                        <CheckCircle2 className="h-4 w-4" />
                        Google Calendar connection is active
                      </div>
                      <p className="mt-1 text-xs text-emerald-100/75">
                        Create Google Meet events from the dedicated Google workspace in the
                        sidebar.
                      </p>
                    </div>

                    {googleNeedsReconnect && (
                      <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3">
                        <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
                          <Settings className="h-4 w-4" />
                          Reconnect Google soon
                        </div>
                        <p className="mt-1 text-xs text-amber-100/80">
                          {googleWarningMessage ||
                            'Google is connected with the current access token, but long-term access could not be stored securely on this device.'}
                        </p>
                      </div>
                    )}

                    <div className="flex gap-2">
                      <Button
                        onClick={onOpenGoogle}
                        className="flex-1 cursor-pointer gap-2 bg-white font-semibold text-black hover:bg-zinc-200"
                      >
                        <ArrowRight className="h-4 w-4" />
                        Open Google Workspace
                      </Button>
                      <Button
                        variant="outline"
                        onClick={disconnectGoogle}
                        className="brand-chip flex-1 cursor-pointer gap-2 border-white/[0.06] text-zinc-400 hover:bg-white/[0.04] hover:text-white"
                      >
                        <Settings className="h-3.5 w-3.5" />
                        Disconnect
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    onClick={connectGoogle}
                    disabled={pendingProvider !== null}
                    className="w-full cursor-pointer gap-2 bg-white font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
                  >
                    {googleBusy ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <PlugZap className="h-4 w-4" />
                    )}
                    {googleBusy ? 'Connecting...' : 'Connect Google'}
                  </Button>
                )}
              </CardContent>
            </Card>

            <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
              <CardContent className="p-6">
                <div className="mb-5 flex items-start justify-between">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-zinc-800">
                    <FileText className="h-5 w-5 text-white" />
                  </div>
                  <Badge
                    className={`px-2.5 py-0.5 text-[10px] font-semibold ${
                      notionBusy
                        ? 'border-sky-500/30 bg-transparent text-sky-300'
                        : notionConnected
                          ? 'border-emerald-500/30 bg-transparent text-emerald-400'
                          : 'border-zinc-700 bg-transparent text-zinc-500'
                    }`}
                  >
                    {notionBusy ? 'CONNECTING' : notionConnected ? 'CONNECTED' : 'DISCONNECTED'}
                  </Badge>
                </div>

                <h3 className="mb-1.5 text-lg font-bold text-white">Notion</h3>
                <p className="mb-5 text-sm leading-relaxed text-zinc-500">
                  Connect Notion here, then use the Notion page to choose where meeting notes,
                  summaries, and tasks should land.
                </p>

                {notionBusy && (
                  <div className="brand-subcard mb-4 rounded-xl border border-sky-500/20 bg-sky-500/10 px-4 py-3 text-xs text-sky-100">
                    <div className="flex items-center gap-2 font-medium">
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      Waiting for Notion approval
                    </div>
                    <p className="mt-1 text-sky-100/80">
                      Finish the browser flow, then approve reopening NextStop AI.
                    </p>
                  </div>
                )}

                {notionConnected ? (
                  <div className="space-y-3">
                    <div className="brand-subcard rounded-xl border border-emerald-500/15 bg-emerald-500/10 px-4 py-3">
                      <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                        <CheckCircle2 className="h-4 w-4" />
                        Connected to {notionWorkspace || 'your Notion workspace'}
                      </div>
                      <p className="mt-1 text-xs text-emerald-100/75">
                        Configure destination databases from the dedicated Notion workspace in the
                        sidebar.
                      </p>
                    </div>

                    <div className="flex gap-2">
                      <Button
                        onClick={onOpenNotion}
                        className="flex-1 cursor-pointer gap-2 bg-white font-semibold text-black hover:bg-zinc-200"
                      >
                        <ArrowRight className="h-4 w-4" />
                        Open Notion Workspace
                      </Button>
                      <Button
                        variant="outline"
                        onClick={disconnectNotion}
                        className="brand-chip flex-1 cursor-pointer gap-2 border-white/[0.06] text-zinc-400 hover:bg-white/[0.04] hover:text-white"
                      >
                        <Settings className="h-3.5 w-3.5" />
                        Disconnect
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    onClick={connectNotion}
                    disabled={pendingProvider !== null}
                    className="w-full cursor-pointer gap-2 bg-white font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
                  >
                    {notionBusy ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <PlugZap className="h-4 w-4" />
                    )}
                    {notionBusy ? 'Connecting...' : 'Connect Notion'}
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
          <div className="mb-4 flex items-center gap-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Global Preferences
            </p>
            <Separator className="flex-1 bg-white/[0.04]" />
          </div>

          <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
            <CardContent className="p-0">
              <div className="brand-subcard m-3 flex items-center justify-between rounded-xl border border-transparent px-6 py-5">
                <div>
                  <p className="text-sm font-semibold text-white">Follow-up Emails</p>
                  <p className="mt-0.5 max-w-md text-xs text-zinc-500">
                    Automatically send recap emails after major integration syncs or meeting
                    summaries.
                  </p>
                </div>
                <Switch
                  checked={followUpEmails}
                  onCheckedChange={setFollowUpEmails}
                  className="cursor-pointer"
                />
              </div>

              <Separator className="bg-white/[0.04]" />

              <div className="brand-subcard m-3 flex items-center justify-between rounded-xl border border-transparent px-6 py-5">
                <div>
                  <p className="text-sm font-semibold text-white">OS Notifications</p>
                  <p className="mt-0.5 max-w-md text-xs text-zinc-500">
                    Notify me when scheduled meetings start or when an integration needs attention.
                  </p>
                </div>
                <Switch
                  checked={osNotifications}
                  onCheckedChange={setOsNotifications}
                  className="cursor-pointer"
                />
              </div>

              <Separator className="bg-white/[0.04]" />

              <div className="brand-subcard m-3 flex items-center justify-between rounded-xl border border-transparent px-6 py-5">
                <div>
                  <p className="text-sm font-semibold text-white">Sync Interval</p>
                  <p className="mt-0.5 max-w-md text-xs text-zinc-500">
                    Control how often NextStop checks connected services for fresh calendar and
                    workspace data.
                  </p>
                </div>
                <div className="w-[180px]">
                  <Label className="sr-only">Sync interval</Label>
                  <Select value={syncInterval} onValueChange={(value) => value && setSyncInterval(value)}>
                    <SelectTrigger className="h-9 cursor-pointer border-white/[0.06] bg-[#111] text-sm text-zinc-300">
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
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </ScrollArea>
  );
};
