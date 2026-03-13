import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { ArrowRight, CheckCircle2, FileText, RefreshCw, Save } from 'lucide-react';

interface IntegrationStatus {
  provider: 'notion' | 'google_calendar';
  connected: boolean;
  workspaceName?: string | null;
}

interface NotionDB {
  id: string;
  title: string;
}

interface NotionConfig {
  meetingDbId?: string | null;
  tasksDbId?: string | null;
}

interface NotionViewProps {
  onNavigateToIntegrations: () => void;
}

export const NotionView: React.FC<NotionViewProps> = ({ onNavigateToIntegrations }) => {
  const [notionConnected, setNotionConnected] = useState(false);
  const [notionWorkspace, setNotionWorkspace] = useState('');
  const [notionDbs, setNotionDbs] = useState<NotionDB[]>([]);
  const [meetingDbId, setMeetingDbId] = useState('');
  const [tasksDbId, setTasksDbId] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const loadNotionStatus = async () => {
    const statuses = await invoke<IntegrationStatus[]>('get_integration_status');
    const notion = statuses.find((item) => item.provider === 'notion');
    const connected = Boolean(notion?.connected);
    setNotionConnected(connected);
    setNotionWorkspace(notion?.workspaceName ?? '');
    return connected;
  };

  const loadNotionWorkspaceData = async () => {
    try {
      const [databases, config] = await Promise.all([
        invoke<NotionDB[]>('list_notion_databases'),
        invoke<NotionConfig>('get_notion_config'),
      ]);

      setNotionDbs(databases);

      const firstDbId = databases[0]?.id ?? '';
      const secondDbId = databases[1]?.id ?? firstDbId;

      setMeetingDbId(config.meetingDbId && config.meetingDbId.trim() ? config.meetingDbId : firstDbId);
      setTasksDbId(config.tasksDbId && config.tasksDbId.trim() ? config.tasksDbId : secondDbId);
    } catch (error) {
      console.error('[NotionView] Failed to load Notion data:', error);
      setNotionDbs([]);
      setMeetingDbId('');
      setTasksDbId('');
    }
  };

  useEffect(() => {
    let mounted = true;
    const subscriptions: Promise<() => void>[] = [];

    const sync = async () => {
      const connected = await loadNotionStatus();
      if (mounted && connected) {
        await loadNotionWorkspaceData();
      }
    };

    void sync().catch(() => {});

    subscriptions.push(
      listen('notion_connected', () => {
        void sync();
      }),
    );

    return () => {
      mounted = false;
      subscriptions.forEach(async (unsubscribe) => (await unsubscribe)());
    };
  }, []);

  const saveNotionConfig = async () => {
    if (!meetingDbId || !tasksDbId) {
      toast.error('Choose both the meeting notes and tasks databases first.');
      return;
    }

    try {
      setIsSaving(true);
      await invoke('set_notion_config', {
        meetingDbId,
        tasksDbId,
      });
      toast.success('Notion destination settings saved');
    } catch (error) {
      toast.error(`Failed to save Notion configuration: ${error}`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <ScrollArea className="h-full">
      <div className="relative mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-wrap items-start justify-between gap-4"
        >
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-white">Notion</h1>
            <p className="mt-1.5 bg-gradient-to-r from-sky-400 to-emerald-300 bg-clip-text text-sm text-transparent">
              Choose the Notion databases that should receive meeting notes, summaries, and tasks
              from NextStop AI.
            </p>
          </div>

          <Button
            variant="outline"
            onClick={onNavigateToIntegrations}
            className="cursor-pointer gap-2 border-white/[0.06] text-zinc-300 hover:bg-white/[0.04] hover:text-white"
          >
            <ArrowRight className="h-4 w-4" />
            Manage Integrations
          </Button>
        </motion.div>

        {!notionConnected ? (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="flex min-h-[70vh] items-center justify-center"
          >
            <Card className="w-full max-w-2xl border-white/[0.06] bg-[#1C1C1C]">
              <CardContent className="flex flex-col items-center px-8 py-12 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-zinc-800">
                  <FileText className="h-6 w-6 text-zinc-100" />
                </div>
                <h2 className="mt-5 text-2xl font-semibold text-white">Notion is not connected</h2>
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-zinc-500">
                  Connect Notion from the Integrations hub before configuring export destinations
                  for meeting notes, summaries, and follow-up tasks.
                </p>
                <Button
                  onClick={onNavigateToIntegrations}
                  className="mt-6 cursor-pointer gap-2 bg-white font-semibold text-black hover:bg-zinc-200"
                >
                  <ArrowRight className="h-4 w-4" />
                  Go To Integrations
                </Button>
              </CardContent>
            </Card>
          </motion.div>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="mt-8 space-y-8"
          >
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.05fr_0.95fr]">
              <Card className="border-white/[0.06] bg-[#1C1C1C]">
                <CardContent className="space-y-5 p-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-semibold text-white">Destination Databases</h2>
                      <p className="mt-1 text-xs text-zinc-500">
                        Choose where exported meeting notes and task lists should land in Notion.
                      </p>
                    </div>
                    <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-300">
                      Connected
                    </Badge>
                  </div>

                  <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/10 px-4 py-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" />
                      Connected to {notionWorkspace || 'your Notion workspace'}
                    </div>
                    <p className="mt-1 text-xs text-emerald-100/75">
                      Once saved, meeting exports can reuse this destination configuration.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Meeting Notes Database</Label>
                    <Select
                      value={meetingDbId}
                      onValueChange={(value) => setMeetingDbId(value ?? '')}
                    >
                      <SelectTrigger className="h-10 border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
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

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Tasks Database</Label>
                    <Select
                      value={tasksDbId}
                      onValueChange={(value) => setTasksDbId(value ?? '')}
                    >
                      <SelectTrigger className="h-10 border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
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

                  <div className="flex flex-wrap gap-3">
                    <Button
                      variant="outline"
                      onClick={() => void loadNotionWorkspaceData()}
                      className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Refresh Databases
                    </Button>
                    <Button
                      onClick={saveNotionConfig}
                      disabled={isSaving}
                      className="cursor-pointer gap-2 bg-white font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
                    >
                      {isSaving ? (
                        <RefreshCw className="h-4 w-4 animate-spin" />
                      ) : (
                        <Save className="h-4 w-4" />
                      )}
                      {isSaving ? 'Saving...' : 'Save Configuration'}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-white/[0.06] bg-[#1C1C1C]">
                <CardContent className="p-6">
                  <div className="mb-4">
                    <h2 className="text-lg font-semibold text-white">Workspace Summary</h2>
                    <p className="mt-1 text-xs text-zinc-500">
                      Keep the Notion integration focused on export readiness rather than auth
                      setup. Connection management stays in Integrations.
                    </p>
                  </div>

                  <Separator className="mb-4 bg-white/[0.04]" />

                  <div className="space-y-4">
                    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Workspace
                      </p>
                      <p className="mt-2 text-sm font-medium text-white">
                        {notionWorkspace || 'Connected workspace'}
                      </p>
                    </div>

                    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Available Databases
                      </p>
                      <p className="mt-2 text-sm font-medium text-white">
                        {notionDbs.length} database{notionDbs.length === 1 ? '' : 's'} visible
                      </p>
                    </div>

                    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Export Routing
                      </p>
                      <p className="mt-2 text-sm text-zinc-300">
                        Meeting notes and task exports will use the saved database mapping from
                        this page.
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </motion.div>
        )}
      </div>
    </ScrollArea>
  );
};
