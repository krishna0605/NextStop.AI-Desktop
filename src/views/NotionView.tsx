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
  decisionsDbId?: string | null;
  decisionsDbTitle?: string | null;
  meetingFieldMap?: NotionMeetingFieldMap | null;
  taskFieldMap?: NotionTaskFieldMap | null;
  decisionFieldMap?: NotionDecisionFieldMap | null;
}

interface NotionMeetingFieldMap {
  title_property?: string | null;
  date_property?: string | null;
  status_property?: string | null;
}

interface NotionTaskFieldMap {
  title_property?: string | null;
  due_date_property?: string | null;
  assignee_property?: string | null;
  status_property?: string | null;
}

interface NotionDecisionFieldMap {
  title_property?: string | null;
  date_property?: string | null;
  owner_property?: string | null;
}

interface NotionSchemaProperty {
  id: string;
  name: string;
  propertyType: string;
}

interface NotionDatabaseSchema {
  databaseId: string;
  title: string;
  properties: NotionSchemaProperty[];
}

interface NotionValidationResult {
  scope: string;
  status: string;
  messages: string[];
}

interface NotionMappingSummary {
  meeting: Array<{ field: string; property: string }>;
  task: Array<{ field: string; property: string }>;
  decision: Array<{ field: string; property: string }>;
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

const getValidationBadgeClassName = (status: string) => {
  if (status === 'valid') {
    return 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300';
  }
  if (status === 'invalid') {
    return 'border-red-500/20 bg-red-500/10 text-red-300';
  }
  return 'border-amber-500/20 bg-amber-500/10 text-amber-200';
};

const firstPropertyOfType = (
  schema: NotionDatabaseSchema | null,
  preferredNames: string[],
  allowedTypes: string[],
) => {
  if (!schema) {
    return '';
  }

  for (const preferredName of preferredNames) {
    const match = schema.properties.find(
      (property) =>
        property.name.toLowerCase() === preferredName.toLowerCase() &&
        allowedTypes.includes(property.propertyType),
    );
    if (match) {
      return match.name;
    }
  }

  return (
    schema.properties.find((property) => allowedTypes.includes(property.propertyType))?.name ?? ''
  );
};

const getScopeTone = (scope: string) => {
  if (scope.toLowerCase().includes('meeting')) {
    return 'border-sky-500/20 bg-sky-500/10 text-sky-200';
  }
  if (scope.toLowerCase().includes('task')) {
    return 'border-emerald-500/20 bg-emerald-500/10 text-emerald-200';
  }
  return 'border-amber-500/20 bg-amber-500/10 text-amber-200';
};

const formatScopeHeading = (scope: string) => {
  if (scope === 'Meetings DB') {
    return 'Meetings database mapping';
  }
  if (scope === 'Tasks DB') {
    return 'Tasks database mapping';
  }
  if (scope === 'Decisions DB') {
    return 'Decisions database mapping';
  }
  return scope;
};

export const NotionView: React.FC<NotionViewProps> = ({ onNavigateToIntegrations }) => {
  const [notionConnected, setNotionConnected] = useState(false);
  const [notionWorkspace, setNotionWorkspace] = useState('');
  const [destinations, setDestinations] = useState<NotionDestination[]>([]);
  const [syncHistory, setSyncHistory] = useState<NotionSyncHistoryItem[]>([]);
  const [syncMode, setSyncMode] = useState('database_and_tasks');
  const [parentPageId, setParentPageId] = useState('');
  const [meetingDbId, setMeetingDbId] = useState('');
  const [tasksDbId, setTasksDbId] = useState('');
  const [decisionsDbId, setDecisionsDbId] = useState('');
  const [meetingFieldMap, setMeetingFieldMap] = useState<NotionMeetingFieldMap>({});
  const [taskFieldMap, setTaskFieldMap] = useState<NotionTaskFieldMap>({});
  const [decisionFieldMap, setDecisionFieldMap] = useState<NotionDecisionFieldMap>({});
  const [meetingSchema, setMeetingSchema] = useState<NotionDatabaseSchema | null>(null);
  const [tasksSchema, setTasksSchema] = useState<NotionDatabaseSchema | null>(null);
  const [decisionsSchema, setDecisionsSchema] = useState<NotionDatabaseSchema | null>(null);
  const [validation, setValidation] = useState<NotionValidationResult[]>([]);
  const [mappingSummary, setMappingSummary] = useState<NotionMappingSummary>({
    meeting: [],
    task: [],
    decision: [],
  });
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [retryingMeetingId, setRetryingMeetingId] = useState<string | null>(null);

  const pageDestinations = destinations.filter((destination) => destination.kind === 'page');
  const databaseDestinations = destinations.filter((destination) => destination.kind === 'database');

  const findDestinationTitle = (id: string) =>
    destinations.find((destination) => destination.id === id)?.title ?? '';

  const loadCurrentValidation = async () => {
    try {
      const result = await invoke<{ validation: NotionValidationResult[]; mappingSummary: NotionMappingSummary }>(
        'get_notion_mapping_validation',
      );
      setValidation(result.validation);
      setMappingSummary(result.mappingSummary);
    } catch (error) {
      console.error('[NotionView] Failed to load mapping validation:', error);
      setValidation([]);
      setMappingSummary({ meeting: [], task: [], decision: [] });
    }
  };

  const loadSchema = async (databaseId: string) => {
    if (!databaseId.trim()) {
      return null;
    }

    try {
      return await invoke<NotionDatabaseSchema>('get_notion_database_schema', { databaseId });
    } catch (error) {
      console.error('[NotionView] Failed to load database schema:', error);
      return null;
    }
  };

  const renderPropertySelect = (
    label: string,
    value: string | undefined | null,
    schema: NotionDatabaseSchema | null,
    allowedTypes: string[],
    onChange: (nextValue: string) => void,
    helperText?: string,
  ) => {
    const options = schema?.properties.filter((property) => allowedTypes.includes(property.propertyType)) ?? [];

    return (
      <div className="space-y-1.5">
        <Label className="text-xs text-zinc-500">{label}</Label>
        <Select
          value={value && value.trim() ? value : NONE_VALUE}
          onValueChange={(nextValue) => onChange(!nextValue || nextValue === NONE_VALUE ? '' : nextValue)}
        >
          <SelectTrigger className="h-10 w-full border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
            <SelectValue placeholder={schema ? 'Select a property' : 'Choose a database first'} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE_VALUE}>No property selected</SelectItem>
            {options.map((property) => (
              <SelectItem key={`${property.id}-${property.name}`} value={property.name}>
                {property.name} ({property.propertyType})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-zinc-600">
          {helperText ??
            (schema
              ? `Supported types: ${allowedTypes.join(', ')}`
              : 'Pick a database above to discover its Notion properties.')}
        </p>
      </div>
    );
  };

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
      setDecisionsDbId(config.decisionsDbId && config.decisionsDbId.trim() ? config.decisionsDbId : '');
      setMeetingFieldMap(config.meetingFieldMap ?? {});
      setTaskFieldMap(config.taskFieldMap ?? {});
      setDecisionFieldMap(config.decisionFieldMap ?? {});
      await loadCurrentValidation();
    } catch (error) {
      console.error('[NotionView] Failed to load Notion data:', error);
      setDestinations([]);
      setSyncHistory([]);
      setParentPageId('');
      setMeetingDbId('');
      setTasksDbId('');
      setDecisionsDbId('');
      setMeetingFieldMap({});
      setTaskFieldMap({});
      setDecisionFieldMap({});
      setValidation([]);
      setMappingSummary({ meeting: [], task: [], decision: [] });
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

  useEffect(() => {
    if (!notionConnected) {
      setMeetingSchema(null);
      setTasksSchema(null);
      setDecisionsSchema(null);
      return;
    }

    let active = true;

    const syncSchemas = async () => {
      const [nextMeetingSchema, nextTasksSchema, nextDecisionsSchema] = await Promise.all([
        loadSchema(meetingDbId),
        loadSchema(tasksDbId),
        loadSchema(decisionsDbId),
      ]);

      if (!active) {
        return;
      }

      setMeetingSchema(nextMeetingSchema);
      setTasksSchema(nextTasksSchema);
      setDecisionsSchema(nextDecisionsSchema);

      if (nextMeetingSchema) {
        setMeetingFieldMap((current) => ({
          title_property:
            current.title_property ||
            firstPropertyOfType(nextMeetingSchema, ['Name', 'Title', 'Meeting'], ['title']),
          date_property:
            current.date_property ||
            firstPropertyOfType(nextMeetingSchema, ['Date', 'Meeting Date'], ['date']),
          status_property:
            current.status_property ||
            firstPropertyOfType(nextMeetingSchema, ['Status'], ['status', 'select', 'rich_text']),
        }));
      }

      if (nextTasksSchema) {
        setTaskFieldMap((current) => ({
          title_property:
            current.title_property ||
            firstPropertyOfType(nextTasksSchema, ['Name', 'Task', 'Title'], ['title']),
          due_date_property:
            current.due_date_property ||
            firstPropertyOfType(nextTasksSchema, ['Due Date', 'Deadline', 'Due'], ['date']),
          assignee_property:
            current.assignee_property ||
            firstPropertyOfType(nextTasksSchema, ['Assignee', 'Owner'], ['rich_text']),
          status_property:
            current.status_property ||
            firstPropertyOfType(nextTasksSchema, ['Status'], ['status', 'select', 'rich_text']),
        }));
      }

      if (nextDecisionsSchema) {
        setDecisionFieldMap((current) => ({
          title_property:
            current.title_property ||
            firstPropertyOfType(nextDecisionsSchema, ['Decision', 'Name', 'Title'], ['title']),
          date_property:
            current.date_property ||
            firstPropertyOfType(nextDecisionsSchema, ['Date', 'Decision Date'], ['date']),
          owner_property:
            current.owner_property ||
            firstPropertyOfType(nextDecisionsSchema, ['Owner', 'Decision Owner'], ['rich_text']),
        }));
      }
    };

    void syncSchemas();

    return () => {
      active = false;
    };
  }, [notionConnected, meetingDbId, tasksDbId, decisionsDbId]);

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
        decisionsDbId: decisionsDbId || null,
        decisionsDbTitle: decisionsDbId ? findDestinationTitle(decisionsDbId) : null,
        meetingFieldMap,
        taskFieldMap,
        decisionFieldMap,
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
                      <SelectTrigger className="h-10 w-full border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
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
                      <SelectTrigger className="h-10 w-full border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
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
                      <SelectTrigger className="h-10 w-full border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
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
                      <SelectTrigger className="h-10 w-full border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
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

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Decisions Database</Label>
                    <Select
                      value={decisionsDbId || NONE_VALUE}
                      onValueChange={(value) =>
                        setDecisionsDbId(!value || value === NONE_VALUE ? '' : value)
                      }
                    >
                      <SelectTrigger className="h-10 w-full border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
                        <SelectValue placeholder="Select an optional decisions database" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_VALUE}>No decisions database selected</SelectItem>
                        {databaseDestinations.map((database) => (
                          <SelectItem key={database.id} value={database.id}>
                            {database.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-zinc-600">
                      Optional. When selected, inferred meeting decisions will be created as
                      separate rows during sync.
                    </p>
                  </div>

                  <Separator className="bg-white/[0.04]" />

                  <div className="space-y-4">
                    <div>
                      <h3 className="text-sm font-semibold text-white">Property Mapping</h3>
                      <p className="mt-1 text-xs text-zinc-500">
                        Match NextStop meeting fields to the Notion properties available in your
                        selected databases.
                      </p>
                    </div>

                    {meetingSchema && (
                      <div className="space-y-3 rounded-xl border border-white/[0.06] bg-black/20 px-4 py-4">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-white">Meetings Database</p>
                            <p className="mt-1 text-[11px] text-zinc-500">{meetingSchema.title}</p>
                          </div>
                          <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                            {meetingSchema.properties.length} properties
                          </Badge>
                        </div>

                        {renderPropertySelect(
                          'Meeting Title',
                          meetingFieldMap.title_property,
                          meetingSchema,
                          ['title'],
                          (nextValue) =>
                            setMeetingFieldMap((current) => ({ ...current, title_property: nextValue })),
                          'Required for meeting rows in the meetings database.',
                        )}
                        {renderPropertySelect(
                          'Meeting Date',
                          meetingFieldMap.date_property,
                          meetingSchema,
                          ['date'],
                          (nextValue) =>
                            setMeetingFieldMap((current) => ({ ...current, date_property: nextValue })),
                        )}
                        {renderPropertySelect(
                          'Meeting Status',
                          meetingFieldMap.status_property,
                          meetingSchema,
                          ['status', 'select', 'rich_text'],
                          (nextValue) =>
                            setMeetingFieldMap((current) => ({ ...current, status_property: nextValue })),
                        )}
                      </div>
                    )}

                    {tasksSchema && (
                      <div className="space-y-3 rounded-xl border border-white/[0.06] bg-black/20 px-4 py-4">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-white">Tasks Database</p>
                            <p className="mt-1 text-[11px] text-zinc-500">{tasksSchema.title}</p>
                          </div>
                          <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-200">
                            {tasksSchema.properties.length} properties
                          </Badge>
                        </div>

                        {renderPropertySelect(
                          'Task Description',
                          taskFieldMap.title_property,
                          tasksSchema,
                          ['title'],
                          (nextValue) =>
                            setTaskFieldMap((current) => ({ ...current, title_property: nextValue })),
                          'Required for task rows created from action items.',
                        )}
                        {renderPropertySelect(
                          'Task Due Date',
                          taskFieldMap.due_date_property,
                          tasksSchema,
                          ['date'],
                          (nextValue) =>
                            setTaskFieldMap((current) => ({ ...current, due_date_property: nextValue })),
                        )}
                        {renderPropertySelect(
                          'Task Assignee',
                          taskFieldMap.assignee_property,
                          tasksSchema,
                          ['rich_text'],
                          (nextValue) =>
                            setTaskFieldMap((current) => ({ ...current, assignee_property: nextValue })),
                        )}
                        {renderPropertySelect(
                          'Task Status',
                          taskFieldMap.status_property,
                          tasksSchema,
                          ['status', 'select', 'rich_text'],
                          (nextValue) =>
                            setTaskFieldMap((current) => ({ ...current, status_property: nextValue })),
                        )}
                      </div>
                    )}

                    {decisionsSchema && (
                      <div className="space-y-3 rounded-xl border border-white/[0.06] bg-black/20 px-4 py-4">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-white">Decisions Database</p>
                            <p className="mt-1 text-[11px] text-zinc-500">{decisionsSchema.title}</p>
                          </div>
                          <Badge className="border-amber-500/20 bg-amber-500/10 text-amber-200">
                            {decisionsSchema.properties.length} properties
                          </Badge>
                        </div>

                        {renderPropertySelect(
                          'Decision Text',
                          decisionFieldMap.title_property,
                          decisionsSchema,
                          ['title'],
                          (nextValue) =>
                            setDecisionFieldMap((current) => ({ ...current, title_property: nextValue })),
                          'Required if you want decisions written as separate Notion rows.',
                        )}
                        {renderPropertySelect(
                          'Decision Date',
                          decisionFieldMap.date_property,
                          decisionsSchema,
                          ['date'],
                          (nextValue) =>
                            setDecisionFieldMap((current) => ({ ...current, date_property: nextValue })),
                        )}
                        {renderPropertySelect(
                          'Decision Owner',
                          decisionFieldMap.owner_property,
                          decisionsSchema,
                          ['rich_text'],
                          (nextValue) =>
                            setDecisionFieldMap((current) => ({ ...current, owner_property: nextValue })),
                        )}
                      </div>
                    )}

                    {!meetingSchema && !tasksSchema && !decisionsSchema && (
                      <div className="rounded-xl border border-dashed border-white/[0.08] bg-black/10 px-4 py-4">
                        <p className="text-sm text-zinc-400">No database schema loaded yet.</p>
                        <p className="mt-1 text-xs text-zinc-600">
                          Select a meetings, tasks, or decisions database to start mapping fields.
                        </p>
                      </div>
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

                    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                          Mapping Validation
                        </p>
                        <Badge
                          className={
                            validation.some((item) => item.status === 'invalid')
                              ? 'border-red-500/20 bg-red-500/10 text-red-300'
                              : validation.some((item) => item.status === 'warning')
                                ? 'border-amber-500/20 bg-amber-500/10 text-amber-200'
                                : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
                          }
                        >
                          {validation.length === 0
                            ? 'No database mappings yet'
                            : validation.some((item) => item.status === 'invalid')
                              ? 'Needs attention'
                              : validation.some((item) => item.status === 'warning')
                                ? 'Ready with warnings'
                                : 'Ready to sync'}
                        </Badge>
                      </div>

                      {validation.length > 0 ? (
                        <div className="mt-3 space-y-3">
                          {validation.map((item) => (
                            <div
                              key={item.scope}
                              className="rounded-lg border border-white/[0.06] bg-zinc-900/80 px-3 py-3"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge className={getScopeTone(item.scope)}>
                                  {formatScopeHeading(item.scope)}
                                </Badge>
                                <Badge className={getValidationBadgeClassName(item.status)}>
                                  {item.status}
                                </Badge>
                              </div>
                              <div className="mt-2 space-y-1">
                                {item.messages.map((message) => (
                                  <p key={message} className="text-xs text-zinc-400">
                                    {message}
                                  </p>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-2 text-sm text-zinc-400">
                          Save a config with one or more databases selected to validate the field
                          mappings.
                        </p>
                      )}
                    </div>

                    <div className="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Active Property Mappings
                      </p>
                      <div className="mt-3 space-y-3">
                        {([
                          {
                            label: 'Meetings',
                            items: mappingSummary.meeting,
                            className: 'border-sky-500/20 bg-sky-500/10 text-sky-200',
                          },
                          {
                            label: 'Tasks',
                            items: mappingSummary.task,
                            className: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-200',
                          },
                          {
                            label: 'Decisions',
                            items: mappingSummary.decision,
                            className: 'border-amber-500/20 bg-amber-500/10 text-amber-200',
                          },
                        ] as const).map((group) => (
                          <div key={group.label} className="rounded-lg border border-white/[0.06] bg-zinc-900/80 px-3 py-3">
                            <div className="flex items-center gap-2">
                              <Badge className={group.className}>{group.label}</Badge>
                              <span className="text-xs text-zinc-500">
                                {group.items.length} mapped field{group.items.length === 1 ? '' : 's'}
                              </span>
                            </div>
                            {group.items.length > 0 ? (
                              <div className="mt-2 space-y-1">
                                {group.items.map((item) => (
                                  <p key={`${group.label}-${item.field}`} className="text-xs text-zinc-400">
                                    {item.field}: <span className="text-zinc-200">{item.property}</span>
                                  </p>
                                ))}
                              </div>
                            ) : (
                              <p className="mt-2 text-xs text-zinc-600">No mapped fields saved yet.</p>
                            )}
                          </div>
                        ))}
                      </div>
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
