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
import { Input } from '@/components/ui/input';
import {
  Calendar,
  CheckCircle2,
  ExternalLink,
  FileText,
  LoaderCircle,
  PlugZap,
  Settings,
  Video,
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

interface GoogleCalendarInfo {
  id: string;
  summary: string;
}

interface ScheduledMeeting {
  id: string;
  provider: string;
  calendarId: string;
  externalEventId: string;
  externalEventUrl?: string | null;
  externalMeetUrl?: string | null;
  title: string;
  description?: string | null;
  startTime: string;
  endTime: string;
  timeZone: string;
  attendeesJson?: string | null;
  status: string;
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
  const [googleCalendars, setGoogleCalendars] = useState<GoogleCalendarInfo[]>([]);
  const [selectedGoogleCalendarId, setSelectedGoogleCalendarId] = useState('primary');
  const [scheduledMeetings, setScheduledMeetings] = useState<ScheduledMeeting[]>([]);
  const [isCreatingGoogleMeet, setIsCreatingGoogleMeet] = useState(false);
  const [meetingTitle, setMeetingTitle] = useState('');
  const [meetingDescription, setMeetingDescription] = useState('');
  const [meetingDate, setMeetingDate] = useState('');
  const [meetingStartTime, setMeetingStartTime] = useState('');
  const [meetingEndTime, setMeetingEndTime] = useState('');
  const [meetingAttendees, setMeetingAttendees] = useState('');
  const [latestCreatedMeeting, setLatestCreatedMeeting] = useState<ScheduledMeeting | null>(null);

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

  const loadGoogleSchedulingData = async () => {
    try {
      const [calendars, persistedCalendarId, meetings] = await Promise.all([
        invoke<GoogleCalendarInfo[]>('list_google_calendars'),
        invoke<string | null>('get_google_calendar_id'),
        invoke<ScheduledMeeting[]>('get_scheduled_meetings', {
          provider: 'google_calendar',
        }),
      ]);

      setGoogleCalendars(calendars);
      setScheduledMeetings(meetings);

      const nextCalendarId =
        persistedCalendarId && persistedCalendarId.trim()
          ? persistedCalendarId
          : calendars[0]?.id || 'primary';
      setSelectedGoogleCalendarId(nextCalendarId);
    } catch (error) {
      console.error('[IntegrationsView] Failed to load Google scheduling data:', error);
      setGoogleCalendars([]);
      setScheduledMeetings([]);
    }
  };

  const persistGoogleCalendarSelection = async (calendarId: string) => {
    setSelectedGoogleCalendarId(calendarId);
    try {
      await invoke('set_google_calendar_id', { calendarId });
    } catch (error) {
      console.error('[IntegrationsView] Failed to save Google calendar selection:', error);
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
          const googleIsConnected = await invoke<boolean>('is_google_connected');
          if (googleIsConnected) {
            await loadGoogleSchedulingData();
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
        await loadGoogleSchedulingData();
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

    subscriptions.push(
      listen<{ provider?: string }>('scheduled_meetings_changed', (event) => {
        if (event.payload?.provider === 'google_calendar') {
          void loadGoogleSchedulingData();
        }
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
      setGoogleCalendars([]);
      setScheduledMeetings([]);
      setSelectedGoogleCalendarId('primary');
      setLatestCreatedMeeting(null);
      toast.info('Google Calendar disconnected');
    } catch (error) {
      toast.error(`Failed: ${error}`);
    }
  };

  const createGoogleMeet = async () => {
    if (!googleConnected) {
      toast.error('Connect Google Calendar first.');
      return;
    }

    if (!meetingTitle.trim() || !meetingDate || !meetingStartTime || !meetingEndTime) {
      toast.error('Title, date, start time, and end time are required.');
      return;
    }

    const start = new Date(`${meetingDate}T${meetingStartTime}:00`);
    const end = new Date(`${meetingDate}T${meetingEndTime}:00`);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      toast.error('Enter a valid meeting date and time.');
      return;
    }

    if (end <= start) {
      toast.error('End time must be after start time.');
      return;
    }

    const attendees = meetingAttendees
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

    try {
      setIsCreatingGoogleMeet(true);
      const result = await invoke<ScheduledMeeting>('create_google_meet_event', {
        calendarId: selectedGoogleCalendarId,
        title: meetingTitle.trim(),
        description: meetingDescription.trim(),
        startDatetime: start.toISOString(),
        endDatetime: end.toISOString(),
        timeZone,
        attendees: attendees.length > 0 ? attendees : null,
      });

      setLatestCreatedMeeting(result);
      setMeetingTitle('');
      setMeetingDescription('');
      setMeetingAttendees('');
      toast.success('Google Meet created and saved to your calendar');
      await loadGoogleSchedulingData();
    } catch (error) {
      toast.error(`Failed to create Google Meet: ${error}`);
    } finally {
      setIsCreatingGoogleMeet(false);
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

  const formatMeetingWindow = (startTime: string, endTime: string) => {
    const start = new Date(startTime);
    const end = new Date(endTime);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return 'Scheduled time unavailable';
    }

    return `${start.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })} | ${start.toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    })} - ${end.toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    })}`;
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

                    <div className="space-y-3 rounded-xl border border-white/[0.06] bg-[#111111] p-4">
                      <div>
                        <p className="text-sm font-semibold text-white">Create Google Meet</p>
                        <p className="mt-1 text-xs text-zinc-500">
                          Schedule a calendar event and generate a Google Meet link directly from NextStop AI.
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-xs text-zinc-500">Target Calendar</Label>
                        <Select
                          value={selectedGoogleCalendarId}
                          onValueChange={(value) => {
                            if (value) {
                              void persistGoogleCalendarSelection(value);
                            }
                          }}
                        >
                          <SelectTrigger className="h-9 bg-[#090909] border-white/[0.06] text-sm text-zinc-300">
                            <SelectValue placeholder="Select a calendar" />
                          </SelectTrigger>
                          <SelectContent>
                            {googleCalendars.map((calendar) => (
                              <SelectItem key={calendar.id} value={calendar.id}>
                                {calendar.summary}
                              </SelectItem>
                            ))}
                            {googleCalendars.length === 0 && (
                              <SelectItem value="primary">Primary Calendar</SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-xs text-zinc-500">Meeting Title</Label>
                        <Input
                          value={meetingTitle}
                          onChange={(event) => setMeetingTitle(event.target.value)}
                          placeholder="Product Sync - Monday"
                          className="h-9 border-white/[0.06] bg-[#090909] text-sm text-zinc-200"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-xs text-zinc-500">Description</Label>
                        <Input
                          value={meetingDescription}
                          onChange={(event) => setMeetingDescription(event.target.value)}
                          placeholder="Weekly product review and blockers"
                          className="h-9 border-white/[0.06] bg-[#090909] text-sm text-zinc-200"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                        <div className="space-y-1.5">
                          <Label className="text-xs text-zinc-500">Date</Label>
                          <Input
                            type="date"
                            value={meetingDate}
                            onChange={(event) => setMeetingDate(event.target.value)}
                            className="h-9 border-white/[0.06] bg-[#090909] text-sm text-zinc-200"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs text-zinc-500">Start Time</Label>
                          <Input
                            type="time"
                            value={meetingStartTime}
                            onChange={(event) => setMeetingStartTime(event.target.value)}
                            className="h-9 border-white/[0.06] bg-[#090909] text-sm text-zinc-200"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs text-zinc-500">End Time</Label>
                          <Input
                            type="time"
                            value={meetingEndTime}
                            onChange={(event) => setMeetingEndTime(event.target.value)}
                            className="h-9 border-white/[0.06] bg-[#090909] text-sm text-zinc-200"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-xs text-zinc-500">Attendees</Label>
                        <Input
                          value={meetingAttendees}
                          onChange={(event) => setMeetingAttendees(event.target.value)}
                          placeholder="krishna@example.com, manager@example.com"
                          className="h-9 border-white/[0.06] bg-[#090909] text-sm text-zinc-200"
                        />
                        <p className="text-[11px] text-zinc-600">
                          Separate email addresses with commas.
                        </p>
                      </div>

                      <Button
                        onClick={createGoogleMeet}
                        disabled={isCreatingGoogleMeet || googleBusy}
                        className="w-full bg-white text-black hover:bg-zinc-200 font-semibold cursor-pointer gap-2 disabled:opacity-60"
                      >
                        {isCreatingGoogleMeet ? (
                          <LoaderCircle className="w-4 h-4 animate-spin" />
                        ) : (
                          <Video className="w-4 h-4" />
                        )}
                        {isCreatingGoogleMeet ? 'Creating Google Meet...' : 'Create Google Meet'}
                      </Button>
                    </div>

                    {latestCreatedMeeting && (
                      <div className="rounded-xl border border-sky-500/20 bg-sky-500/10 px-4 py-4">
                        <div className="flex items-center gap-2 text-sm font-semibold text-sky-200">
                          <Video className="w-4 h-4" />
                          Google Meet created
                        </div>
                        <p className="mt-2 text-sm text-white">{latestCreatedMeeting.title}</p>
                        <p className="mt-1 text-xs text-sky-100/80">
                          {formatMeetingWindow(
                            latestCreatedMeeting.startTime,
                            latestCreatedMeeting.endTime,
                          )}
                        </p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Button
                            variant="outline"
                            onClick={() => void openExternalUrl(latestCreatedMeeting.externalEventUrl)}
                            className="border-white/[0.06] text-zinc-200 hover:text-white hover:bg-white/[0.04] cursor-pointer gap-2"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Open Calendar Event
                          </Button>
                          <Button
                            variant="outline"
                            onClick={() => void openExternalUrl(latestCreatedMeeting.externalMeetUrl)}
                            className="border-white/[0.06] text-zinc-200 hover:text-white hover:bg-white/[0.04] cursor-pointer gap-2"
                          >
                            <Video className="w-3.5 h-3.5" />
                            Join Meet
                          </Button>
                        </div>
                      </div>
                    )}

                    <div className="space-y-3 rounded-xl border border-white/[0.06] bg-[#111111] p-4">
                      <div>
                        <p className="text-sm font-semibold text-white">Scheduled Google Meetings</p>
                        <p className="mt-1 text-xs text-zinc-500">
                          Meetings created from NextStop AI are stored locally and visible here.
                        </p>
                      </div>

                      {scheduledMeetings.length > 0 ? (
                        <div className="space-y-3">
                          {scheduledMeetings.map((meeting) => (
                            <div
                              key={meeting.id}
                              className="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div>
                                  <p className="text-sm font-semibold text-white">{meeting.title}</p>
                                  <p className="mt-1 text-xs text-zinc-500">
                                    {formatMeetingWindow(meeting.startTime, meeting.endTime)}
                                  </p>
                                </div>
                                <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-300">
                                  {meeting.status || 'confirmed'}
                                </Badge>
                              </div>

                              <div className="mt-3 flex flex-wrap gap-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void openExternalUrl(meeting.externalMeetUrl)}
                                  className="border-white/[0.06] text-zinc-200 hover:text-white hover:bg-white/[0.04] cursor-pointer gap-2"
                                >
                                  <Video className="w-3.5 h-3.5" />
                                  Join Meet
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void openExternalUrl(meeting.externalEventUrl)}
                                  className="border-white/[0.06] text-zinc-200 hover:text-white hover:bg-white/[0.04] cursor-pointer gap-2"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  Open Event
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-zinc-500">
                          No Google meetings have been created from the desktop app yet.
                        </p>
                      )}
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
