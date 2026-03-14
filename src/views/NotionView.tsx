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
import { ArrowRight, CheckCircle2, ExternalLink, FileText, RefreshCw, Save } from 'lucide-react';

interface IntegrationStatus {
  provider: 'notion' | 'google_calendar';
  connected: boolean;
  workspaceName?: string | null;
}

interface NotionDestination {
  id: string;
  title: string;
  kind: 'page' | 'database';
  url?: string | null;
}

interface NotionConfig {
  syncMode?: string | null;
  parentPageId?: string | null;
  parentPageTitle?: string | null;
  meetingDbId?: string | null;
  meetingDbTitle?: string | null;
  tasksDbId?: string | null;
  tasksDbTitle?: string | null;
}

interface NotionSyncHistoryItem {
  id: string;
  meetingId: string;
  status: string;
  createdAt: string;
  payload?: {
    meetingTitle?: string | null;
    syncMode?: string | null;
    destinationSummary?: string | null;
    structuredSummary?: string | null;
    stats?: {
      metadata_count?: number;
      highlight_count?: number;
      decision_count?: number;
      action_item_count?: number;
    } | null;
    externalUrl?: string | null;
    markdownPath?: string | null;
  } | null;
}

interface NotionViewProps {
  onNavigateToIntegrations: () => void;
}

const SYNC_MODE_OPTIONS = [
  { value: 'page_only', label: 'Page only' },
  { value: 'database_only', label: 'Database only' },
  { value: 'page_and_tasks', label: 'Page + tasks' },
  { value: 'database_and_tasks', label: 'Database + tasks' },
];

const NONE_VALUE = '__none__';

const getHistoryBadgeClassName = (status: string) =>
  status === 'success'
    ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
    : 'border-amber-500/20 bg-amber-500/10 text-amber-200';

export const NotionView: React.FC<NotionViewProps> = ({ onNavigateToIntegrations }) => {
  const [notionConnected, setNotionConnected] = useState(false);
  const [notionWorkspace, setNotionWorkspace] = useState('');
  const [destinations, setDestinations] = useState<NotionDestination[]>([]);
  const [syncHistory, setSyncHistory] = useState<NotionSyncHistoryItem[]>([]);
  const [syncMode, setSyncMode] = useState('database_and_tasks');
  const [parentPageId, setParentPageId] = useState('');
  const [meetingDbId, setMeetingDbId] = useState('');
  const [tasksDbId, setTasksDbId] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [retryingMeetingId, setRetryingMeetingId] = useState<string | null>(null);

  const pageDestinations = destinations.filter((destination) => destination.kind === 'page');
  const databaseDestinations = destinations.filter((destination) => destination.kind === 'database');

  const findDestinationTitle = (id: string) =>
    destinations.find((destination) => destination.id === id)?.title ?? '';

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
      setIsRefreshing(true);
      const [nextDestinations, config, history] = await Promise.all([
        invoke<NotionDestination[]>('list_notion_destinations'),
        invoke<NotionConfig>('get_notion_config'),
        invoke<NotionSyncHistoryItem[]>('get_notion_sync_history'),
      ]);

      setDestinations(nextDestinations);
      setSyncHistory(history);
      setSyncMode(config.syncMode && config.syncMode.trim() ? config.syncMode : 'database_and_tasks');
      setParentPageId(config.parentPageId && config.parentPageId.trim() ? config.parentPageId : '');
      setMeetingDbId(config.meetingDbId && config.meetingDbId.trim() ? config.meetingDbId : '');
      setTasksDbId(config.tasksDbId && config.tasksDbId.trim() ? config.tasksDbId : '');
    } catch (error) {
      console.error('[NotionView] Failed to load Notion data:', error);
      setDestinations([]);
      setSyncHistory([]);
      setParentPageId('');
      setMeetingDbId('');
      setTasksDbId('');
    } finally {
      setIsRefreshing(false);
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

    subscriptions.push(
      listen('notion_sync_history_changed', () => {
        void loadNotionWorkspaceData();
      }),
    );

    return () => {
      mounted = false;
      subscriptions.forEach(async (unsubscribe) => (await unsubscribe)());
    };
  }, []);

  const saveNotionConfig = async () => {
    try {
      setIsSaving(true);
      await invoke('set_notion_config', {
        syncMode,
        parentPageId: parentPageId || null,
        parentPageTitle: parentPageId ? findDestinationTitle(parentPageId) : null,
        meetingDbId,
        meetingDbTitle: meetingDbId ? findDestinationTitle(meetingDbId) : null,
        tasksDbId,
        tasksDbTitle: tasksDbId ? findDestinationTitle(tasksDbId) : null,
      });
      toast.success('Notion sync configuration saved');
      await loadNotionWorkspaceData();
    } catch (error) {
      toast.error(`Failed to save Notion configuration: ${error}`);
    } finally {
      setIsSaving(false);
    }
  };

  const retrySync = async (meetingId: string) => {
    try {
      setRetryingMeetingId(meetingId);
      const result = await invoke<{ externalUrl?: string | null; message: string }>('retry_notion_export', {
        meetingId,
      });
      toast.success(result.message || 'Notion sync retried successfully');
      await loadNotionWorkspaceData();
    } catch (error) {
      toast.error(`Failed to retry Notion sync: ${error}`);
    } finally {
      setRetryingMeetingId(null);
    }
  };

  const openExternalUrl = async (url?: string | null) => {
    if (!url) {
      return;
    }

    try {
      await invoke('open_external_url', { url });
    } catch (error) {
      toast.error(`Failed to open link: ${error}`);
    }
  };

  const requiresParentPage = syncMode === 'page_only' || syncMode === 'page_and_tasks';
  const requiresMeetingDb = syncMode === 'database_only' || syncMode === 'database_and_tasks';
  const requiresTasksDb = syncMode === 'page_and_tasks' || syncMode === 'database_and_tasks';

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
              Configure destination routing, structured meeting intelligence previews, and recent
              export history for your Notion workspace.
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
                  Connect Notion from the Integrations hub before configuring markdown exports,
                  parent pages, and database routing.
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
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.1fr_0.9fr]">
              <Card className="border-white/[0.06] bg-[#1C1C1C]">
                <CardContent className="space-y-5 p-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-semibold text-white">Sync Destinations</h2>
                      <p className="mt-1 text-xs text-zinc-500">
                        Save a workspace-level default so each meeting can preview a markdown export
                        before it syncs to Notion.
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
                      Phase 2 now adds structured meeting metadata, smarter highlights, decisions,
                      and enriched action items on top of the Phase 1 foundation.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Default Sync Mode</Label>
                    <Select
                      value={syncMode}
                      onValueChange={(value) => setSyncMode(value || 'database_and_tasks')}
                    >
                      <SelectTrigger className="h-10 border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
                        <SelectValue placeholder="Select a sync mode" />
                      </SelectTrigger>
                      <SelectContent>
                        {SYNC_MODE_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Parent Page</Label>
                    <Select
                      value={parentPageId || NONE_VALUE}
                      onValueChange={(value) =>
                        setParentPageId(!value || value === NONE_VALUE ? '' : value)
                      }
                    >
                      <SelectTrigger className="h-10 border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
                        <SelectValue placeholder="Select a parent page" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_VALUE}>No parent page selected</SelectItem>
                        {pageDestinations.map((page) => (
                          <SelectItem key={page.id} value={page.id}>
                            {page.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {requiresParentPage && (
                      <p className="text-[11px] text-amber-300">Required for the selected sync mode.</p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Meetings Database</Label>
                    <Select
                      value={meetingDbId || NONE_VALUE}
                      onValueChange={(value) =>
                        setMeetingDbId(!value || value === NONE_VALUE ? '' : value)
                      }
                    >
                      <SelectTrigger className="h-10 border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
                        <SelectValue placeholder="Select a meetings database" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_VALUE}>No meetings database selected</SelectItem>
                        {databaseDestinations.map((database) => (
                          <SelectItem key={database.id} value={database.id}>
                            {database.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {requiresMeetingDb && (
                      <p className="text-[11px] text-amber-300">Required for the selected sync mode.</p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Tasks Database</Label>
                    <Select
                      value={tasksDbId || NONE_VALUE}
                      onValueChange={(value) =>
                        setTasksDbId(!value || value === NONE_VALUE ? '' : value)
                      }
                    >
                      <SelectTrigger className="h-10 border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
                        <SelectValue placeholder="Select a tasks database" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_VALUE}>No tasks database selected</SelectItem>
                        {databaseDestinations.map((database) => (
                          <SelectItem key={database.id} value={database.id}>
                            {database.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {requiresTasksDb && (
                      <p className="text-[11px] text-amber-300">Required for the selected sync mode.</p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <Button
                      variant="outline"
                      onClick={() => void loadNotionWorkspaceData()}
                      disabled={isRefreshing}
                      className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                      Refresh Sources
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
                    <h2 className="text-lg font-semibold text-white">Recent Syncs</h2>
                    <p className="mt-1 text-xs text-zinc-500">
                      Every meeting export now saves a local markdown artifact first, then records
                      the Notion sync result here.
                    </p>
                  </div>

                  <Separator className="mb-4 bg-white/[0.04]" />

                  <div className="space-y-3">
                    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Current Mode
                      </p>
                      <p className="mt-2 text-sm font-medium text-white">
                        {SYNC_MODE_OPTIONS.find((option) => option.value === syncMode)?.label ?? 'Not configured'}
                      </p>
                    </div>

                    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Available Sources
                      </p>
                      <p className="mt-2 text-sm font-medium text-white">
                        {pageDestinations.length} page{pageDestinations.length === 1 ? '' : 's'} and{' '}
                        {databaseDestinations.length} database{databaseDestinations.length === 1 ? '' : 's'}
                      </p>
                    </div>

                    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Structured Export
                      </p>
                      <p className="mt-2 text-sm text-zinc-300">
                        Use the Notion button in Meeting Review to preview metadata, highlights,
                        decisions, and action items before syncing them into the configured
                        destination.
                      </p>
                    </div>
                  </div>

                  <Separator className="my-4 bg-white/[0.04]" />

                  {syncHistory.length > 0 ? (
                    <div className="space-y-3">
                      {syncHistory.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="text-sm font-semibold text-white">
                                {item.payload?.meetingTitle || 'Meeting export'}
                              </p>
                              <p className="mt-1 text-xs text-zinc-500">
                                {item.payload?.destinationSummary || 'Destination summary unavailable'}
                              </p>
                              {item.payload?.structuredSummary && (
                                <p className="mt-1 text-[11px] text-zinc-400">
                                  {item.payload.structuredSummary}
                                </p>
                              )}
                              <p className="mt-1 text-[11px] text-zinc-600">
                                {new Date(item.createdAt).toLocaleString()}
                              </p>
                            </div>
                            <Badge className={getHistoryBadgeClassName(item.status)}>
                              {item.status}
                            </Badge>
                          </div>

                          <div className="mt-3 flex flex-wrap gap-2">
                            {item.payload?.stats && (
                              <>
                                <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                                  M {item.payload.stats.metadata_count ?? 0}
                                </Badge>
                                <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-200">
                                  H {item.payload.stats.highlight_count ?? 0}
                                </Badge>
                                <Badge className="border-amber-500/20 bg-amber-500/10 text-amber-200">
                                  D {item.payload.stats.decision_count ?? 0}
                                </Badge>
                                <Badge className="border-fuchsia-500/20 bg-fuchsia-500/10 text-fuchsia-200">
                                  A {item.payload.stats.action_item_count ?? 0}
                                </Badge>
                              </>
                            )}
                            {item.payload?.externalUrl && (
                              <Button
                                variant="outline"
                                onClick={() => void openExternalUrl(item.payload?.externalUrl)}
                                className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                Open Page
                              </Button>
                            )}
                            <Button
                              variant="outline"
                              onClick={() => void retrySync(item.meetingId)}
                              disabled={retryingMeetingId === item.meetingId}
                              className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                            >
                              <RefreshCw className={`h-3.5 w-3.5 ${retryingMeetingId === item.meetingId ? 'animate-spin' : ''}`} />
                              Retry
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-white/[0.08] bg-black/10 px-4 py-6 text-center">
                      <p className="text-sm text-zinc-400">No Notion sync history yet.</p>
                      <p className="mt-1 text-xs text-zinc-600">
                        Export any meeting from the review page and it will appear here.
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </motion.div>
        )}
      </div>
    </ScrollArea>
  );
};
