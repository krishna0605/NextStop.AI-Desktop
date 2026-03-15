import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { type UiMode } from '@/lib/uiMode';
import { ArrowRight, CheckCircle2, ExternalLink, FileText, RefreshCw, Save } from 'lucide-react';

interface IntegrationStatus {
  provider: 'notion' | 'google_calendar';
  connected: boolean;
  workspaceName?: string | null;
}

interface NotionDestination {
  id: string;
  title: string;
  kind: 'page';
  url?: string | null;
}

interface NotionConfig {
  parentPageId?: string | null;
  parentPageTitle?: string | null;
  pageTitleTemplate?: string | null;
  includeTranscript?: boolean;
  includeSummary?: boolean;
  includeHighlights?: boolean;
  includeDecisions?: boolean;
  includeActionItems?: boolean;
  includeRisks?: boolean;
  includeFollowUpContext?: boolean;
  includeTags?: boolean;
  autoFollowUpDetection?: boolean;
}

interface NotionSyncHistoryItem {
  id: string;
  meetingId: string;
  status: string;
  createdAt: string;
  payload?: {
    meetingTitle?: string | null;
    pageTitle?: string | null;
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
    tags?: string[] | null;
  } | null;
}

interface NotionViewProps {
  onNavigateToIntegrations: () => void;
  uiMode?: UiMode;
}

const NONE_VALUE = '__none__';
const REQUIRED_PARENT_PREFIX = 'NextStopAI';
const AUTO_PAGE_TITLE_TEMPLATE = '{meeting_title} - {date}';

const getHistoryBadgeClassName = (status: string) =>
  status === 'success'
    ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
    : 'border-amber-500/20 bg-amber-500/10 text-amber-200';

const SECTION_TOGGLES = [
  { key: 'includeTranscript', label: 'Transcript', helper: 'Attach the cleaned meeting transcript to the page.' },
  { key: 'includeSummary', label: 'AI Summary', helper: 'Show the generated meeting summary near the top.' },
  { key: 'includeHighlights', label: 'Smart Highlights', helper: 'Include important moments and labeled highlights.' },
  { key: 'includeDecisions', label: 'Decisions', helper: 'Embed detected decisions directly in the page.' },
  { key: 'includeActionItems', label: 'Action Items', helper: 'Show extracted tasks with owners and due dates.' },
  { key: 'includeRisks', label: 'Risks / Blockers', helper: 'Promote blockers and risks into a dedicated section.' },
  { key: 'includeFollowUpContext', label: 'Follow-Up Context', helper: 'Surface follow-up signals and continuity cues.' },
  { key: 'includeTags', label: 'Tags', helper: 'Show the meeting tags selected in review.' },
] as const;

export const NotionView: React.FC<NotionViewProps> = ({ onNavigateToIntegrations, uiMode = 'advanced' }) => {
  const [notionConnected, setNotionConnected] = useState(false);
  const [notionWorkspace, setNotionWorkspace] = useState('');
  const [destinations, setDestinations] = useState<NotionDestination[]>([]);
  const [syncHistory, setSyncHistory] = useState<NotionSyncHistoryItem[]>([]);
  const [parentPageId, setParentPageId] = useState('');
  const [pageTitleTemplate] = useState(AUTO_PAGE_TITLE_TEMPLATE);
  const [preferences, setPreferences] = useState({
    includeTranscript: true,
    includeSummary: true,
    includeHighlights: true,
    includeDecisions: true,
    includeActionItems: true,
    includeRisks: true,
    includeFollowUpContext: true,
    includeTags: true,
    autoFollowUpDetection: true,
  });
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [retryingMeetingId, setRetryingMeetingId] = useState<string | null>(null);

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

      const nextPages = nextDestinations.filter((destination) => destination.kind === 'page');
      const configuredPageId = config.parentPageId?.trim() ?? '';
      const resolvedParentPageId = nextPages.some((page) => page.id === configuredPageId)
        ? configuredPageId
        : nextPages.length === 1
          ? nextPages[0].id
          : '';

      setDestinations(nextPages);
      setSyncHistory(history);
      setParentPageId(resolvedParentPageId);
      setPreferences({
        includeTranscript: config.includeTranscript ?? true,
        includeSummary: config.includeSummary ?? true,
        includeHighlights: config.includeHighlights ?? true,
        includeDecisions: config.includeDecisions ?? true,
        includeActionItems: config.includeActionItems ?? true,
        includeRisks: config.includeRisks ?? true,
        includeFollowUpContext: config.includeFollowUpContext ?? true,
        includeTags: config.includeTags ?? true,
        autoFollowUpDetection: config.autoFollowUpDetection ?? true,
      });
    } catch (error) {
      console.error('[NotionView] Failed to load Notion data:', error);
      setDestinations([]);
      setSyncHistory([]);
      setParentPageId('');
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
        parentPageId: parentPageId || null,
        parentPageTitle: parentPageId ? findDestinationTitle(parentPageId) : null,
        pageTitleTemplate,
        includeTranscript: preferences.includeTranscript,
        includeSummary: preferences.includeSummary,
        includeHighlights: preferences.includeHighlights,
        includeDecisions: preferences.includeDecisions,
        includeActionItems: preferences.includeActionItems,
        includeRisks: preferences.includeRisks,
        includeFollowUpContext: preferences.includeFollowUpContext,
        includeTags: preferences.includeTags,
        autoFollowUpDetection: preferences.autoFollowUpDetection,
      });
      toast.success('Notion page export setup saved');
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

  if (uiMode === 'simple') {
    return (
      <ScrollArea className="h-full">
        <div className="relative mx-auto max-w-[1080px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-wrap items-start justify-between gap-4"
          >
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-white">Notion</h1>
              <p className="mt-1.5 text-sm text-zinc-500">
                Connect once, save your default page, and keep exports simple.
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
            <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
              <CardContent className="space-y-4 p-6">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-zinc-800">
                    <FileText className="h-5 w-5 text-zinc-200" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-white">Notion is not connected</h2>
                    <p className="mt-1 text-sm text-zinc-500">
                      Open Integrations to connect Notion first. Once connected, you can choose one default page here.
                    </p>
                  </div>
                </div>
                <Button
                  onClick={onNavigateToIntegrations}
                  className="h-11 cursor-pointer gap-2 rounded-2xl bg-white font-semibold text-black hover:bg-zinc-200"
                >
                  <ArrowRight className="h-4 w-4" />
                  Go To Integrations
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardContent className="space-y-5 p-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-semibold text-white">Default Notion Page</h2>
                      <p className="mt-1 text-sm text-zinc-500">
                        Save one page and use it as the default destination for future meeting exports.
                      </p>
                    </div>
                    <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-300">
                      Connected
                    </Badge>
                  </div>

                  <div className="rounded-2xl border border-emerald-500/15 bg-emerald-500/10 px-4 py-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" />
                      Connected to {notionWorkspace || 'your Notion workspace'}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Default Parent Page</Label>
                    <Select
                      value={parentPageId || NONE_VALUE}
                      onValueChange={(value) =>
                        setParentPageId(!value || value === NONE_VALUE ? '' : value)
                      }
                    >
                      <SelectTrigger className="h-10 w-full border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
                        <SelectValue placeholder={`Select a ${REQUIRED_PARENT_PREFIX} page`}>
                          {parentPageId ? findDestinationTitle(parentPageId) : undefined}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_VALUE}>No page selected yet</SelectItem>
                        {destinations.map((page) => (
                          <SelectItem key={page.id} value={page.id}>
                            {page.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-zinc-600">
                      Advanced mode lets you change export sections and sync history. Simple mode keeps just the saved destination.
                    </p>
                  </div>

                  <Button
                    onClick={saveNotionConfig}
                    disabled={isSaving || !parentPageId}
                    className="h-12 w-full cursor-pointer gap-2 rounded-2xl bg-white font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
                  >
                    {isSaving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    {isSaving ? 'Saving...' : 'Save Default Page'}
                  </Button>
                </CardContent>
              </Card>

              <div className="space-y-6">
                <Card className="brand-card-mixed border-white/[0.06] bg-[#111111]">
                  <CardContent className="space-y-3 p-6">
                    <p className="text-sm font-semibold text-white">Current destination</p>
                    <p className="text-sm leading-6 text-zinc-400">
                      {parentPageId ? findDestinationTitle(parentPageId) : 'No page selected yet'}
                    </p>
                    <p className="text-xs text-zinc-500">
                      Export meetings from Meeting Review and they will use this saved page by default.
                    </p>
                  </CardContent>
                </Card>

                {syncHistory.length > 0 && syncHistory[0]?.payload?.externalUrl ? (
                  <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                    <CardContent className="space-y-4 p-6">
                      <p className="text-sm font-semibold text-white">Latest synced page</p>
                      <p className="text-sm text-zinc-400">
                        {syncHistory[0].payload?.pageTitle || syncHistory[0].payload?.meetingTitle || 'Meeting export'}
                      </p>
                      <Button
                        variant="outline"
                        onClick={() => void openExternalUrl(syncHistory[0].payload?.externalUrl)}
                        className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open Latest Page
                      </Button>
                    </CardContent>
                  </Card>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </ScrollArea>
    );
  }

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
              Save AI meeting notes directly into Notion pages without needing databases or schema setup.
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
            <Card className="brand-card-blue w-full max-w-2xl border-white/[0.06] bg-[#1C1C1C]">
              <CardContent className="flex flex-col items-center px-8 py-12 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-zinc-800">
                  <FileText className="h-6 w-6 text-zinc-100" />
                </div>
                <h2 className="mt-5 text-2xl font-semibold text-white">Notion is not connected</h2>
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-zinc-500">
                  Connect Notion from the Integrations hub first. After that, just pick one parent
                  page and every meeting will sync as a child page under it.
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
              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardContent className="space-y-5 p-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-semibold text-white">Page-First Setup</h2>
                      <p className="mt-1 text-xs text-zinc-500">
                        Choose one parent page and NextStop will create a child page for each exported meeting.
                      </p>
                    </div>
                    <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-300">
                      Connected
                    </Badge>
                  </div>

                  <div className="brand-subcard rounded-xl border border-emerald-500/15 bg-emerald-500/10 px-4 py-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" />
                      Connected to {notionWorkspace || 'your Notion workspace'}
                    </div>
                    <p className="mt-1 text-xs text-emerald-100/75">
                      Recommended setup: create top-level pages named like <span className="font-medium text-emerald-100">NextStopAI</span>,
                      <span className="font-medium text-emerald-100"> NextStopAI_Engineering</span>, or
                      <span className="font-medium text-emerald-100"> NextStopAI_Product</span>, then choose one below.
                    </p>
                  </div>

                  <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-500">
                      Simple Setup
                    </p>
                    <p className="mt-2 text-sm text-zinc-300">
                      1. Create a page in Notion whose title starts with <span className="font-medium text-white">{REQUIRED_PARENT_PREFIX}</span>
                    </p>
                    <p className="mt-1 text-sm text-zinc-300">
                      2. Share it with the NextStop AI integration
                    </p>
                    <p className="mt-1 text-sm text-zinc-300">
                      3. Select that page here and save
                    </p>
                    <p className="mt-1 text-sm text-zinc-300">
                      4. Export any meeting and it will appear as a child page with the saved meeting title and date
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Default Parent Page</Label>
                    <Select
                      value={parentPageId || NONE_VALUE}
                      onValueChange={(value) =>
                        setParentPageId(!value || value === NONE_VALUE ? '' : value)
                      }
                    >
                      <SelectTrigger className="h-10 w-full border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
                        <SelectValue placeholder={`Select a ${REQUIRED_PARENT_PREFIX} page`}>
                          {parentPageId ? findDestinationTitle(parentPageId) : undefined}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_VALUE}>No page selected yet</SelectItem>
                        {destinations.map((page) => (
                          <SelectItem key={page.id} value={page.id}>
                            {page.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-zinc-600">
                      Only Notion pages whose title starts with `{REQUIRED_PARENT_PREFIX}` are shown here.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Page Title Pattern</Label>
                    <Input
                      value={pageTitleTemplate}
                      readOnly
                      className="h-10 border-white/[0.06] bg-[#090909] text-sm text-zinc-300 opacity-80"
                    />
                    <p className="text-[11px] text-zinc-600">
                      The page title is auto-built from the saved meeting name in NextStop AI plus the meeting date.
                    </p>
                  </div>

                  <Separator className="bg-white/[0.04]" />

                  <div className="space-y-4">
                    <div>
                      <h3 className="text-sm font-semibold text-white">Sections To Include</h3>
                      <p className="mt-1 text-xs text-zinc-500">
                        Everything stays inside the meeting page itself, including tasks, decisions, and transcript.
                      </p>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      {SECTION_TOGGLES.map((toggle) => (
                        <div
                          key={toggle.key}
                          className="brand-subcard flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3"
                        >
                          <div className="space-y-1">
                            <p className="text-sm font-medium text-white">{toggle.label}</p>
                            <p className="text-[11px] leading-relaxed text-zinc-600">{toggle.helper}</p>
                          </div>
                          <Switch
                            checked={preferences[toggle.key]}
                            onCheckedChange={(checked) =>
                              setPreferences((current) => ({ ...current, [toggle.key]: checked }))
                            }
                            className="cursor-pointer"
                          />
                        </div>
                      ))}
                    </div>

                    <div className="brand-subcard flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-white">Auto Follow-Up Detection</p>
                        <p className="text-[11px] leading-relaxed text-zinc-600">
                          Add lightweight follow-up context when the meeting looks like part of an ongoing thread.
                        </p>
                      </div>
                      <Switch
                        checked={preferences.autoFollowUpDetection}
                        onCheckedChange={(checked) =>
                          setPreferences((current) => ({
                            ...current,
                            autoFollowUpDetection: checked,
                          }))
                        }
                        className="cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <Button
                      variant="outline"
                      onClick={() => void loadNotionWorkspaceData()}
                      disabled={isRefreshing}
                      className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                      Refresh Pages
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
                      {isSaving ? 'Saving...' : 'Save Page Setup'}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                <CardContent className="p-6">
                  <div className="mb-4">
                    <h2 className="text-lg font-semibold text-white">Recent Syncs</h2>
                    <p className="mt-1 text-xs text-zinc-500">
                      Each export creates a markdown artifact locally first, then saves the meeting as a Notion child page.
                    </p>
                  </div>

                  <Separator className="mb-4 bg-white/[0.04]" />

                  <div className="space-y-3">
                    <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Current Parent Page
                      </p>
                      <p className="mt-2 text-sm font-medium text-white">
                        {parentPageId ? findDestinationTitle(parentPageId) : 'Not configured yet'}
                      </p>
                    </div>

                    <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Available Pages
                      </p>
                      <p className="mt-2 text-sm font-medium text-white">
                        {destinations.length} allowed {REQUIRED_PARENT_PREFIX} page{destinations.length === 1 ? '' : 's'} available to this integration
                      </p>
                    </div>

                    <div className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Page-First Export
                      </p>
                      <p className="mt-2 text-sm text-zinc-300">
                        Export from Meeting Review to preview the final page title, tags, destination page, and markdown before syncing.
                      </p>
                    </div>
                  </div>

                  <Separator className="my-4 bg-white/[0.04]" />

                  {syncHistory.length > 0 ? (
                    <div className="space-y-3">
                      {syncHistory.map((item) => (
                        <div
                          key={item.id}
                          className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="text-sm font-semibold text-white">
                                {item.payload?.pageTitle || item.payload?.meetingTitle || 'Meeting export'}
                              </p>
                              <p className="mt-1 text-xs text-zinc-500">
                                {item.payload?.destinationSummary || 'Destination summary unavailable'}
                              </p>
                              {item.payload?.structuredSummary && (
                                <p className="mt-1 text-[11px] text-zinc-400">
                                  {item.payload.structuredSummary}
                                </p>
                              )}
                              {!!item.payload?.tags?.length && (
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {item.payload.tags.map((tag) => (
                                    <Badge
                                      key={`${item.id}-${tag}`}
                                      className="border-sky-500/20 bg-sky-500/10 text-sky-200"
                                    >
                                      {tag}
                                    </Badge>
                                  ))}
                                </div>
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
