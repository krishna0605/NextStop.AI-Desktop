import React, { useEffect, useRef, useState } from 'react';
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
import { type UiMode } from '@/lib/uiMode';
import {
  ArrowRight,
  Calendar,
  Clock3,
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  Video,
} from 'lucide-react';

interface IntegrationStatus {
  provider: 'notion' | 'google_calendar';
  connected: boolean;
  workspaceName?: string | null;
  needsReconnect?: boolean;
  warningMessage?: string | null;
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

interface GoogleViewProps {
  onNavigateToIntegrations: () => void;
  uiMode?: UiMode;
}

function isGoogleReconnectRequiredError(error: unknown) {
  const message = String(error).toLowerCase();
  return (
    message.includes('google calendar needs to be reconnected') ||
    message.includes('google_refresh_token') ||
    message.includes('secure storage')
  );
}

function formatDateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatTimeInputValue(date: Date) {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function getNextSelectableMinute(now: Date) {
  const next = new Date(now.getTime());
  next.setSeconds(0, 0);
  if (now.getSeconds() > 0 || now.getMilliseconds() > 0) {
    next.setMinutes(next.getMinutes() + 1);
  }
  return next;
}

function maxTimeValue(...values: Array<string | undefined>) {
  const validValues = values.filter((value): value is string => Boolean(value)).sort();
  return validValues.length > 0 ? validValues[validValues.length - 1] : undefined;
}

export const GoogleView: React.FC<GoogleViewProps> = ({ onNavigateToIntegrations, uiMode = 'advanced' }) => {
  const [googleConnected, setGoogleConnected] = useState(false);
  const [googleNeedsReconnect, setGoogleNeedsReconnect] = useState(false);
  const [googleWarningMessage, setGoogleWarningMessage] = useState('');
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
  const [nowTimestamp, setNowTimestamp] = useState(() => Date.now());
  const meetingDateInputRef = useRef<HTMLInputElement | null>(null);
  const meetingStartTimeInputRef = useRef<HTMLInputElement | null>(null);
  const meetingEndTimeInputRef = useRef<HTMLInputElement | null>(null);

  const dateTimeInputClassName =
    'h-10 border-white/[0.06] bg-[#090909] pr-11 text-sm text-zinc-200 [color-scheme:dark] ' +
    '[&::-webkit-calendar-picker-indicator]:cursor-pointer ' +
    '[&::-webkit-calendar-picker-indicator]:opacity-0 ' +
    '[&::-webkit-datetime-edit]:text-zinc-200 ' +
    '[&::-webkit-datetime-edit-fields-wrapper]:text-zinc-200 ' +
    '[&::-webkit-datetime-edit-text]:text-zinc-500 ' +
    '[&::-webkit-datetime-edit-month-field:focus]:bg-transparent ' +
    '[&::-webkit-datetime-edit-day-field:focus]:bg-transparent ' +
    '[&::-webkit-datetime-edit-year-field:focus]:bg-transparent ' +
    '[&::-webkit-datetime-edit-hour-field:focus]:bg-transparent ' +
    '[&::-webkit-datetime-edit-minute-field:focus]:bg-transparent';
  const nextSelectableMinute = getNextSelectableMinute(new Date(nowTimestamp));
  const minimumMeetingDate = formatDateInputValue(nextSelectableMinute);
  const minimumStartTime =
    meetingDate === minimumMeetingDate ? formatTimeInputValue(nextSelectableMinute) : undefined;
  const minimumEndTime =
    meetingDate === minimumMeetingDate
      ? maxTimeValue(meetingStartTime || undefined, minimumStartTime)
      : meetingStartTime || undefined;

  const openNativePicker = (input: HTMLInputElement | null) => {
    if (!input) {
      return;
    }

    input.focus();

    if (typeof input.showPicker === 'function') {
      input.showPicker();
    }
  };

  const loadGoogleStatus = async () => {
    const statuses = await invoke<IntegrationStatus[]>('get_integration_status');
    const google = statuses.find((item) => item.provider === 'google_calendar');
    const connected = Boolean(google?.connected);
    setGoogleConnected(connected);
    setGoogleNeedsReconnect(Boolean(google?.needsReconnect));
    setGoogleWarningMessage(google?.warningMessage ?? '');
    return connected;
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
      console.error('[GoogleView] Failed to load Google scheduling data:', error);
      if (isGoogleReconnectRequiredError(error)) {
        setGoogleConnected(false);
        setGoogleNeedsReconnect(false);
        setGoogleWarningMessage('');
      }
      setGoogleCalendars([]);
      setScheduledMeetings([]);
    }
  };

  const persistGoogleCalendarSelection = async (calendarId: string) => {
    setSelectedGoogleCalendarId(calendarId);
    try {
      await invoke('set_google_calendar_id', { calendarId });
    } catch (error) {
      console.error('[GoogleView] Failed to save Google calendar selection:', error);
    }
  };

  useEffect(() => {
    let mounted = true;
    const subscriptions: Promise<() => void>[] = [];

    const sync = async () => {
      const connected = await loadGoogleStatus();
      if (mounted && connected) {
        await loadGoogleSchedulingData();
      }
    };

    void sync().catch(() => {});

    subscriptions.push(
      listen('google_connected', () => {
        void sync();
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

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNowTimestamp(Date.now());
    }, 30000);

    return () => {
      window.clearInterval(interval);
    };
  }, []);

  const handleMeetingDateChange = (value: string) => {
    const nextDate = value && value < minimumMeetingDate ? minimumMeetingDate : value;
    setMeetingDate(nextDate);

    if (nextDate === minimumMeetingDate && meetingStartTime && minimumStartTime && meetingStartTime < minimumStartTime) {
      setMeetingStartTime(minimumStartTime);
    }

    const nextMinimumEndTime =
      nextDate === minimumMeetingDate
        ? maxTimeValue(meetingStartTime || minimumStartTime, minimumStartTime)
        : meetingStartTime || undefined;

    if (meetingEndTime && nextMinimumEndTime && meetingEndTime < nextMinimumEndTime) {
      setMeetingEndTime(nextMinimumEndTime);
    }
  };

  const handleMeetingStartTimeChange = (value: string) => {
    const nextStartTime =
      minimumStartTime && meetingDate === minimumMeetingDate && value < minimumStartTime
        ? minimumStartTime
        : value;
    setMeetingStartTime(nextStartTime);

    if (meetingEndTime && meetingEndTime < nextStartTime) {
      setMeetingEndTime(nextStartTime);
    }
  };

  const handleMeetingEndTimeChange = (value: string) => {
    const nextEndTime = minimumEndTime && value < minimumEndTime ? minimumEndTime : value;
    setMeetingEndTime(nextEndTime);
  };

  const createGoogleMeet = async () => {
    if (!googleConnected) {
      toast.error('Connect Google Calendar in Integrations first.');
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
      if (isGoogleReconnectRequiredError(error)) {
        setGoogleConnected(false);
        setGoogleNeedsReconnect(false);
        setGoogleWarningMessage('');
        setGoogleCalendars([]);
        toast.error('Google Calendar needs to be reconnected. Open Integrations and connect Google again.');
        return;
      }
      toast.error(`Failed to create Google Meet: ${error}`);
    } finally {
      setIsCreatingGoogleMeet(false);
    }
  };

  const quickCreateGoogleMeet = async () => {
    if (!googleConnected) {
      toast.error('Connect Google Calendar in Integrations first.');
      return;
    }

    const now = new Date();
    const start = new Date(now.getTime() + 5 * 60 * 1000);
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

    try {
      setIsCreatingGoogleMeet(true);
      const result = await invoke<ScheduledMeeting>('create_google_meet_event', {
        calendarId: selectedGoogleCalendarId || 'primary',
        title: `NextStop AI Meeting - ${start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
        description: 'Quick meeting created from NextStop AI simple mode.',
        startDatetime: start.toISOString(),
        endDatetime: end.toISOString(),
        timeZone,
        attendees: null,
      });

      setLatestCreatedMeeting(result);
      toast.success('Google Meet created with your default settings');
      await loadGoogleSchedulingData();
    } catch (error) {
      if (isGoogleReconnectRequiredError(error)) {
        setGoogleConnected(false);
        setGoogleNeedsReconnect(false);
        setGoogleWarningMessage('');
        setGoogleCalendars([]);
        toast.error('Google Calendar needs to be reconnected. Open Integrations and connect Google again.');
        return;
      }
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

  const getMeetingDisplayStatus = (meeting: ScheduledMeeting) => {
    const endTime = new Date(meeting.endTime).getTime();
    if (!Number.isNaN(endTime) && endTime <= nowTimestamp) {
      return {
        label: 'ended',
        className: 'border-zinc-500/20 bg-zinc-500/10 text-zinc-300',
      };
    }

    return {
      label: meeting.status || 'confirmed',
      className: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300',
    };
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
              <h1 className="text-3xl font-bold tracking-tight text-white">Google</h1>
              <p className="mt-1.5 text-sm text-zinc-500">
                Connect once, then create a Meet link in one click.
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

          {!googleConnected ? (
            <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
              <CardContent className="space-y-4 p-6">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-zinc-800">
                    <Calendar className="h-5 w-5 text-zinc-200" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-white">Google is not connected</h2>
                    <p className="mt-1 text-sm text-zinc-500">
                      Open Integrations to connect your calendar once. After that, simple mode can create Meet links for you.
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
                      <h2 className="text-lg font-semibold text-white">One-click Google Meet</h2>
                      <p className="mt-1 text-sm text-zinc-500">
                        We use your saved calendar and create a meeting starting shortly from now.
                      </p>
                    </div>
                    <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-300">
                      Connected
                    </Badge>
                  </div>

                  <div className="rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-4">
                    <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Default Calendar</p>
                    <p className="mt-2 text-sm font-medium text-white">
                      {googleCalendars.find((calendar) => calendar.id === selectedGoogleCalendarId)?.summary || 'Primary Calendar'}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      Advanced mode lets you choose attendees, title, and exact meeting time.
                    </p>
                  </div>

                  {googleNeedsReconnect && (
                    <div className="rounded-2xl border border-amber-500/20 bg-amber-500/10 px-4 py-4 text-sm text-amber-200">
                      {googleWarningMessage ||
                        'The current Google access token works, but the app could not store a refresh token for long-term access.'}
                    </div>
                  )}

                  <Button
                    onClick={quickCreateGoogleMeet}
                    disabled={isCreatingGoogleMeet}
                    className="h-12 w-full cursor-pointer gap-2 rounded-2xl bg-white font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
                  >
                    {isCreatingGoogleMeet ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <Video className="h-4 w-4" />
                    )}
                    {isCreatingGoogleMeet ? 'Creating Meet Link...' : 'Create Meet Link'}
                  </Button>
                </CardContent>
              </Card>

              <div className="space-y-6">
                {latestCreatedMeeting ? (
                  <Card className="brand-card-blue border-sky-500/20 bg-sky-500/10">
                    <CardContent className="space-y-4 p-6">
                      <div className="flex items-center gap-2 text-sm font-semibold text-sky-200">
                        <Video className="h-4 w-4" />
                        Latest meeting
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-white">{latestCreatedMeeting.title}</p>
                        <p className="mt-1 text-xs text-sky-100/80">
                          {formatMeetingWindow(latestCreatedMeeting.startTime, latestCreatedMeeting.endTime)}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          onClick={() => void openExternalUrl(latestCreatedMeeting.externalEventUrl)}
                          className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open Event
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => void openExternalUrl(latestCreatedMeeting.externalMeetUrl)}
                          className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                        >
                          <Video className="h-3.5 w-3.5" />
                          Join Meet
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ) : null}

                <Card className="brand-card-mixed border-white/[0.06] bg-[#111111]">
                  <CardContent className="space-y-3 p-6">
                    <p className="text-sm font-semibold text-white">Need more control?</p>
                    <p className="text-sm leading-6 text-zinc-500">
                      Switch to Advanced mode if you want custom titles, attendees, date selection, or full scheduling controls.
                    </p>
                  </CardContent>
                </Card>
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
            <h1 className="text-3xl font-bold tracking-tight text-white">Google</h1>
            <p className="mt-1.5 bg-gradient-to-r from-sky-400 to-emerald-300 bg-clip-text text-sm text-transparent">
              Create Google Meet events, choose your target calendar, and keep upcoming meetings
              visible inside the desktop app.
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

        {!googleConnected ? (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="flex min-h-[70vh] items-center justify-center"
          >
            <Card className="brand-card-blue w-full max-w-2xl border-white/[0.06] bg-[#1C1C1C]">
              <CardContent className="flex flex-col items-center px-8 py-12 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-zinc-800">
                  <Calendar className="h-6 w-6 text-zinc-200" />
                </div>
                <h2 className="mt-5 text-2xl font-semibold text-white">Google is not connected</h2>
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-zinc-500">
                  Connect Google Calendar from the Integrations hub before creating Meet links or
                  scheduling calendar events from NextStop AI.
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
                      <h2 className="text-lg font-semibold text-white">Create Google Meet</h2>
                      <p className="mt-1 text-xs text-zinc-500">
                        Schedule a calendar event and generate a Google Meet link directly from the
                        Google workspace.
                      </p>
                    </div>
                    <Badge className="border-emerald-500/20 bg-emerald-500/10 text-emerald-300">
                      Connected
                    </Badge>
                  </div>

                  <div className="brand-subcard rounded-xl border border-emerald-500/15 bg-emerald-500/10 px-4 py-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" />
                      Google Calendar connection is active
                    </div>
                    <p className="mt-1 text-xs text-emerald-100/75">
                      Create meetings here and they will appear in your selected Google calendar.
                    </p>
                  </div>

                  {googleNeedsReconnect && (
                    <div className="brand-subcard rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3">
                      <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
                        <Calendar className="h-4 w-4" />
                        Reconnect Google before this session expires
                      </div>
                      <p className="mt-1 text-xs text-amber-100/80">
                        {googleWarningMessage ||
                          'The current Google access token works, but the app could not store a refresh token for long-term access.'}
                      </p>
                    </div>
                  )}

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
                      <SelectTrigger className="h-10 border-white/[0.06] bg-[#090909] text-sm text-zinc-300">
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
                      className="h-10 border-white/[0.06] bg-[#090909] text-sm text-zinc-200"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Description</Label>
                    <Input
                      value={meetingDescription}
                      onChange={(event) => setMeetingDescription(event.target.value)}
                      placeholder="Weekly product review and blockers"
                      className="h-10 border-white/[0.06] bg-[#090909] text-sm text-zinc-200"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-zinc-500">Date</Label>
                      <div className="relative">
                        <Input
                          ref={meetingDateInputRef}
                          type="date"
                          value={meetingDate}
                          min={minimumMeetingDate}
                          onChange={(event) => handleMeetingDateChange(event.target.value)}
                          className={dateTimeInputClassName}
                        />
                        <button
                          type="button"
                          onClick={() => openNativePicker(meetingDateInputRef.current)}
                          className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-white/90 transition hover:bg-white/5 hover:text-white"
                          aria-label="Open date picker"
                        >
                          <Calendar className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs text-zinc-500">Start Time</Label>
                      <div className="relative">
                        <Input
                          ref={meetingStartTimeInputRef}
                          type="time"
                          value={meetingStartTime}
                          min={minimumStartTime}
                          onChange={(event) => handleMeetingStartTimeChange(event.target.value)}
                          className={dateTimeInputClassName}
                        />
                        <button
                          type="button"
                          onClick={() => openNativePicker(meetingStartTimeInputRef.current)}
                          className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-white/90 transition hover:bg-white/5 hover:text-white"
                          aria-label="Open start time picker"
                        >
                          <Clock3 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs text-zinc-500">End Time</Label>
                      <div className="relative">
                        <Input
                          ref={meetingEndTimeInputRef}
                          type="time"
                          value={meetingEndTime}
                          min={minimumEndTime}
                          onChange={(event) => handleMeetingEndTimeChange(event.target.value)}
                          className={dateTimeInputClassName}
                        />
                        <button
                          type="button"
                          onClick={() => openNativePicker(meetingEndTimeInputRef.current)}
                          className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-white/90 transition hover:bg-white/5 hover:text-white"
                          aria-label="Open end time picker"
                        >
                          <Clock3 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-zinc-500">Attendees</Label>
                    <Input
                      value={meetingAttendees}
                      onChange={(event) => setMeetingAttendees(event.target.value)}
                      placeholder="krishna@example.com, manager@example.com"
                      className="h-10 border-white/[0.06] bg-[#090909] text-sm text-zinc-200"
                    />
                    <p className="text-[11px] text-zinc-600">Separate email addresses with commas.</p>
                  </div>

                  <Button
                    onClick={createGoogleMeet}
                    disabled={isCreatingGoogleMeet}
                    className="w-full cursor-pointer gap-2 bg-white font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
                  >
                    {isCreatingGoogleMeet ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <Video className="h-4 w-4" />
                    )}
                    {isCreatingGoogleMeet ? 'Creating Google Meet...' : 'Create Google Meet'}
                  </Button>
                </CardContent>
              </Card>

              <div className="space-y-6">
                {latestCreatedMeeting && (
                  <Card className="brand-card-blue border-sky-500/20 bg-sky-500/10">
                    <CardContent className="p-6">
                      <div className="flex items-center gap-2 text-sm font-semibold text-sky-200">
                        <Video className="h-4 w-4" />
                        Google Meet created
                      </div>
                      <p className="mt-2 text-sm text-white">{latestCreatedMeeting.title}</p>
                      <p className="mt-1 text-xs text-sky-100/80">
                        {formatMeetingWindow(
                          latestCreatedMeeting.startTime,
                          latestCreatedMeeting.endTime,
                        )}
                      </p>
                      <div className="mt-4 flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          onClick={() => void openExternalUrl(latestCreatedMeeting.externalEventUrl)}
                          className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open Calendar Event
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => void openExternalUrl(latestCreatedMeeting.externalMeetUrl)}
                          className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                        >
                          <Video className="h-3.5 w-3.5" />
                          Join Meet
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )}

                <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
                  <CardContent className="p-6">
                    <div className="mb-4">
                      <h2 className="text-lg font-semibold text-white">Scheduled Google Meetings</h2>
                      <p className="mt-1 text-xs text-zinc-500">
                        Meetings created from NextStop AI are stored locally and available here.
                      </p>
                    </div>

                    <Separator className="mb-4 bg-white/[0.04]" />

                    {scheduledMeetings.length > 0 ? (
                      <div className="space-y-3">
                        {scheduledMeetings.map((meeting) => (
                          (() => {
                            const displayStatus = getMeetingDisplayStatus(meeting);
                            return (
                          <div
                            key={meeting.id}
                            className="brand-subcard rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div>
                                <p className="text-sm font-semibold text-white">{meeting.title}</p>
                                <p className="mt-1 text-xs text-zinc-500">
                                  {formatMeetingWindow(meeting.startTime, meeting.endTime)}
                                </p>
                              </div>
                              <Badge className={displayStatus.className}>
                                {displayStatus.label}
                              </Badge>
                            </div>

                            <div className="mt-3 flex flex-wrap gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void openExternalUrl(meeting.externalMeetUrl)}
                                className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                              >
                                <Video className="h-3.5 w-3.5" />
                                Join Meet
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void openExternalUrl(meeting.externalEventUrl)}
                                className="cursor-pointer gap-2 border-white/[0.06] text-zinc-200 hover:bg-white/[0.04] hover:text-white"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                Open Event
                              </Button>
                            </div>
                          </div>
                            );
                          })()
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-zinc-500">
                        No Google meetings have been created from the desktop app yet.
                      </p>
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          </motion.div>
        )}
      </div>
    </ScrollArea>
  );
};
