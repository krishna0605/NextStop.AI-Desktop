import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { AuthGate } from './components/AuthGate';
import { NavSidebar } from './components/NavSidebar';
import { AudioSetupWizard } from './components/AudioSetupWizard';
import { AudioVisualizer } from './components/AudioVisualizer';
import { TranscriptPane } from './components/TranscriptPane';
import { InsightsPanel } from './components/InsightsPanel';
import { HomeView } from './views/HomeView';
import { ReviewView } from './views/ReviewView';
import { IntegrationsView } from './views/IntegrationsView';
import { GoogleView } from './views/GoogleView';
import { NotionView } from './views/NotionView';
import { Toaster } from './components/ui/sonner';
import { Card, CardContent, CardHeader, CardTitle } from './components/ui/card';
import { Button } from './components/ui/button';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';
import { Badge } from './components/ui/badge';
import { Switch } from './components/ui/switch';
import { ScrollArea } from './components/ui/scroll-area';
import { Separator } from './components/ui/separator';
import { Alert, AlertDescription } from './components/ui/alert';
import { TextGenerateEffect } from './components/ui/text-generate-effect';
import { type AuthStatus, type AuthViewState, toAccountProfile } from './lib/auth';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lightbulb,
  Mic,
  Play,
  Shield,
  Square,
  User as UserIcon,
  UserCircle,
} from 'lucide-react';

interface LiveTranscriptPayload {
  id: string;
  meeting_id: string;
  speaker_id: string;
  participant_id?: string | null;
  speaker_label?: string | null;
  content: string;
  is_final: boolean;
}

interface LiveParticipant {
  id: string;
  label: string;
}

interface ParticipantRenamePayload {
  meetingId: string;
  participantId: string;
  label?: string | null;
}

const PARTICIPANT_BADGES = [
  'border-blue-500/20 bg-blue-500/15 text-blue-200',
  'border-emerald-500/20 bg-emerald-500/15 text-emerald-200',
  'border-rose-500/20 bg-rose-500/15 text-rose-200',
  'border-amber-500/20 bg-amber-500/15 text-amber-200',
  'border-violet-500/20 bg-violet-500/15 text-violet-200',
  'border-sky-500/20 bg-sky-500/15 text-sky-200',
];

function App() {
  const [authViewState, setAuthViewState] = useState<AuthViewState>('checking');
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [currentView, setCurrentView] = useState('home');
  const [reviewMeetingId, setReviewMeetingId] = useState<string | null>(null);

  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [meetingTitle, setMeetingTitle] = useState<string | null>(null);
  const [_setupComplete, setSetupComplete] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [apiKeyReady, setApiKeyReady] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [elapsedTime, setElapsedTime] = useState(0);
  const [liveParticipants, setLiveParticipants] = useState<LiveParticipant[]>([]);
  const accountProfile = toAccountProfile(authStatus);

  useEffect(() => {
    let isActive = true;

    const bootstrap = async () => {
      try {
        const status = await invoke<AuthStatus>('get_auth_status');
        if (!isActive) {
          return;
        }

        setAuthStatus(status);
        setAuthViewState(status.authenticated ? 'authenticated' : 'signed_out');
      } catch (error) {
        if (!isActive) {
          return;
        }

        console.error('[Auth] Failed to bootstrap auth state:', error);
        setAuthStatus(null);
        setAuthViewState('signed_out');
      }
    };

    void bootstrap();

    const authConnectedPromise = listen<AuthStatus>('auth_connected', (event) => {
      const payload = event.payload;
      if (!payload) {
        return;
      }

      setAuthLoading(false);
      setAuthStatus(payload);
      setAuthViewState(payload.authenticated ? 'authenticated' : 'signed_out');
      toast.success('Signed in successfully');
    });

    const authSignedOutPromise = listen('auth_signed_out', () => {
      setAuthLoading(false);
      setAuthStatus(null);
      setAuthViewState('signed_out');
      setCurrentView('home');
      setReviewMeetingId(null);
      setMeetingId(null);
      setMeetingTitle(null);
      setLiveParticipants([]);
      setIsRecording(false);
    });

    const authErrorPromise = listen<{ message?: string }>('auth_error', (event) => {
      setAuthLoading(false);
      toast.error(event.payload?.message || 'Authentication failed.');
    });

    return () => {
      isActive = false;
      void authConnectedPromise.then((unlisten) => unlisten());
      void authSignedOutPromise.then((unlisten) => unlisten());
      void authErrorPromise.then((unlisten) => unlisten());
    };
  }, []);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (isRecording) {
      interval = setInterval(() => setElapsedTime((time) => time + 1), 1000);
    } else {
      setElapsedTime(0);
    }

    return () => clearInterval(interval);
  }, [isRecording]);

  const formatElapsed = (seconds: number) => {
    const h = String(Math.floor(seconds / 3600)).padStart(2, '0');
    const m = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
    const s = String(seconds % 60).padStart(2, '0');
    return `${h}:${m}:${s}`;
  };

  useEffect(() => {
    if (authViewState !== 'authenticated') {
      return;
    }

    invoke<string | null>('get_api_key', { provider: 'deepgram' }).then((key) => {
      if (key) {
        setApiKey(key);
        setApiKeyReady(true);
      }
    });
  }, [authViewState]);

  useEffect(() => {
    if (!meetingId) {
      setLiveParticipants([]);
      return;
    }

    let isActive = true;

    const unlistenPromise = listen<LiveTranscriptPayload>('live_transcript_update', (event) => {
      const payload = event.payload;
      if (!isActive || !payload || payload.meeting_id !== meetingId) {
        return;
      }

      const nextParticipantId = payload.participant_id || payload.speaker_id;
      const nextLabel = payload.speaker_label || payload.speaker_id;

      setLiveParticipants((prev) => {
        if (prev.some((participant) => participant.id === nextParticipantId)) {
          return prev.map((participant) =>
            participant.id === nextParticipantId
              ? { ...participant, label: nextLabel }
              : participant,
          );
        }

        return [...prev, { id: nextParticipantId, label: nextLabel }];
      });
    });

    const renameUnlistenPromise = listen<ParticipantRenamePayload>(
      'participants_changed',
      (event) => {
        const payload = event.payload;
        if (
          !isActive ||
          !payload ||
          payload.meetingId !== meetingId ||
          !payload.label
        ) {
          return;
        }

        setLiveParticipants((prev) =>
          prev.map((participant) =>
            participant.id === payload.participantId
              ? { ...participant, label: payload.label ?? participant.label }
              : participant,
          ),
        );
      },
    );

    return () => {
      isActive = false;
      void unlistenPromise.then((unlisten) => unlisten());
      void renameUnlistenPromise.then((unlisten) => unlisten());
    };
  }, [meetingId]);

  const saveApiKey = async () => {
    if (!apiKey) {
      return;
    }

    try {
      await invoke('set_api_key', { provider: 'deepgram', key: apiKey });
      setApiKeyReady(true);
      toast.success('Deepgram API key saved');
    } catch (error) {
      toast.error(`Error saving API key: ${error}`);
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    try {
      setAuthLoading(true);
      const status = await invoke<AuthStatus>('sign_in_with_password', { email, password });
      setAuthStatus(status);
      setAuthViewState('authenticated');
    } catch (error) {
      toast.error(`${error}`);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleEmailSignUp = async (name: string, email: string, password: string) => {
    try {
      setAuthLoading(true);
      return await invoke<{
        verificationRequired: boolean;
        email: string;
        message: string;
      }>('sign_up_with_password', { name, email, password });
    } catch (error) {
      toast.error(`${error}`);
      throw error;
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGoogleAuth = async () => {
    try {
      setAuthLoading(true);
      await invoke('start_google_sign_in');
      toast.info('Continue the Google sign-in flow in your browser.');
    } catch (error) {
      setAuthLoading(false);
      toast.error(`${error}`);
    }
  };

  const handleSignOut = async () => {
    try {
      await invoke('sign_out');
      toast.info('Signed out');
    } catch (error) {
      toast.error(`${error}`);
    }
  };

  const startMeeting = async () => {
    if (!apiKeyReady) {
      toast.warning('Configure your Deepgram API key in Settings first.');
      return;
    }

    try {
      const id = crypto.randomUUID();
      const title = `Meeting - ${new Date().toLocaleTimeString()}`;

      await invoke('create_meeting', { id, title });
      await invoke('start_audio_capture_to_disk', { meetingId: id });

      setMeetingId(id);
      setMeetingTitle(title);
      setLiveParticipants([]);
      setIsRecording(true);
      toast.success('Meeting session started');
    } catch (error) {
      setMeetingId(null);
      setMeetingTitle(null);
      setLiveParticipants([]);
      setIsRecording(false);
      toast.error(`Error: ${error}`);
    }
  };

  const stopMeeting = async () => {
    try {
      await invoke('stop_audio_capture_to_disk');
      setIsRecording(false);

      if (meetingId) {
        try {
          await invoke('end_meeting', { meetingId });
        } catch (_) {}

        setReviewMeetingId(meetingId);
        setCurrentView('review');
        setMeetingId(null);
        setMeetingTitle(null);
        setLiveParticipants([]);
        toast.info('Meeting ended. Opening review...');
      }
    } catch (error) {
      toast.error(`Error: ${error}`);
    }
  };

  const highlightLast30s = async () => {
    if (!meetingId) {
      return;
    }

    try {
      await invoke('add_manual_highlight', {
        meetingId,
        content: `Manual highlight at ${new Date().toLocaleTimeString()}`,
      });
      toast.success('Highlight added');
    } catch (error) {
      toast.error(`Error: ${error}`);
    }
  };

  const openGoogleMeetFlow = () => {
    setCurrentView('google');
    toast.info('Use the Google workspace to create a Meet and schedule it in your calendar.');
  };

  const handleNavigate = (view: string) => {
    if (view === 'review' && reviewMeetingId) {
      setCurrentView('review');
      return;
    }

    setCurrentView(view);
    if (view !== 'review') {
      setReviewMeetingId(null);
    }
  };

  const handleNavigateToReview = (nextMeetingId: string) => {
    setReviewMeetingId(nextMeetingId);
    setCurrentView('review');
  };

  const sessionLabel = meetingTitle || (meetingId ? 'Active Meeting' : 'No Active Meeting');

  const renderContent = () => {
    if (currentView === 'review' && reviewMeetingId) {
      return (
        <ReviewView
          meetingId={reviewMeetingId}
          onBack={() => {
            setCurrentView('home');
            setReviewMeetingId(null);
          }}
        />
      );
    }

    if (currentView === 'home') {
      return <HomeView onNavigateToReview={handleNavigateToReview} />;
    }

    if (currentView === 'integrations') {
      return (
        <IntegrationsView
          onOpenGoogle={() => setCurrentView('google')}
          onOpenNotion={() => setCurrentView('notion')}
        />
      );
    }

    if (currentView === 'google') {
      return <GoogleView onNavigateToIntegrations={() => setCurrentView('integrations')} />;
    }

    if (currentView === 'notion') {
      return <NotionView onNavigateToIntegrations={() => setCurrentView('integrations')} />;
    }

    if (currentView === 'settings') {
      return (
        <ScrollArea className="h-full">
          <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-6 sm:px-6 lg:px-8 relative">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4 }}
            >
              <h1 className="text-3xl font-bold tracking-tight text-white">Settings</h1>
              <p className="mt-1.5 text-sm text-zinc-500">
                Manage your account preferences, API integrations, and audio configurations.
              </p>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
            >
              <Card className="bg-[#1C1C1C] border-white/[0.06]">
                <CardHeader className="pb-4">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <KeyRound className="h-4 w-4 text-zinc-400" /> API Configuration
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="deepgram-key" className="text-sm font-medium text-zinc-400">
                      Deepgram API Key
                    </Label>
                    <div className="relative">
                      <Input
                        id="deepgram-key"
                        type={showApiKey ? 'text' : 'password'}
                        value={apiKey}
                        onChange={(event) => setApiKey(event.target.value)}
                        placeholder="Enter Deepgram API Key"
                        className="h-11 rounded-lg bg-[#111111] border-white/[0.06] pr-12 text-sm text-zinc-300 placeholder:text-zinc-700"
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setShowApiKey(!showApiKey)}
                        className="absolute right-1 top-1/2 h-9 w-9 -translate-y-1/2 cursor-pointer text-zinc-500 hover:text-white"
                      >
                        {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                    </div>
                    <p className="text-xs text-zinc-600">
                      {apiKeyReady
                        ? 'Configured for real-time transcription.'
                        : 'Your API key is used for real-time transcription services.'}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.15 }}
            >
              <Card className="bg-[#1C1C1C] border-white/[0.06]">
                <CardHeader className="pb-4">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Mic className="h-4 w-4 text-zinc-400" /> Audio Setup Wizard
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                    <AudioSetupWizard onComplete={() => setSetupComplete(true)} />
                    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-white/[0.06] bg-[#111111] p-6">
                      <Activity className="h-10 w-10 text-zinc-700" />
                      <p className="text-xs italic text-zinc-600">
                        Waveform will appear here during test
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
              className="grid grid-cols-1 gap-6 xl:grid-cols-2"
            >
              <Card className="bg-[#1C1C1C] border-white/[0.06]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <UserIcon className="h-4 w-4 text-zinc-400" /> User Profile
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col items-center gap-4 pt-2">
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-zinc-700">
                    <UserIcon className="h-8 w-8 text-zinc-400" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-semibold text-white">
                      {accountProfile?.displayName || 'NextStop User'}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {accountProfile?.email || 'No account connected'}
                    </p>
                    <div className="mt-3 flex flex-wrap justify-center gap-2">
                      <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                        {(accountProfile?.planTier || 'free').toUpperCase()}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="border-white/[0.08] bg-white/[0.03] text-zinc-400"
                      >
                        {(accountProfile?.accountStatus || 'active').replace('_', ' ')}
                      </Badge>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => void handleSignOut()}
                    className="w-full cursor-pointer border-white/[0.06] text-zinc-400 hover:bg-white/[0.04] hover:text-white"
                  >
                    Sign Out
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => void handleSignOut()}
                    className="w-full cursor-pointer text-zinc-500 hover:text-white"
                  >
                    Switch Account
                  </Button>
                </CardContent>
              </Card>

              <Card className="bg-[#1C1C1C] border-white/[0.06]">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold text-white">
                    <Shield className="h-4 w-4 text-zinc-400" /> Privacy Center
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-0">
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-sm font-medium text-white">Data Collection</p>
                      <p className="text-xs text-zinc-600">Store transcripts for 30 days</p>
                    </div>
                    <Switch defaultChecked className="cursor-pointer" />
                  </div>
                  <Separator className="bg-white/[0.04]" />
                  <div className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-sm font-medium text-white">Anonymous Analytics</p>
                      <p className="text-xs text-zinc-600">Help improve the platform</p>
                    </div>
                    <Switch className="cursor-pointer" />
                  </div>
                  <p className="pt-2 text-[10px] text-zinc-700">
                    Last security audit: Jan 12, 2024
                  </p>
                </CardContent>
              </Card>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.3 }}
              className="flex justify-end gap-3 pt-2"
            >
              <Button variant="ghost" className="cursor-pointer text-zinc-500 hover:text-zinc-300">
                Discard Changes
              </Button>
              <Button
                onClick={saveApiKey}
                className="cursor-pointer bg-white px-6 font-semibold text-black hover:bg-zinc-200"
              >
                Save All Preferences
              </Button>
            </motion.div>
          </div>
        </ScrollArea>
      );
    }

    return (
      <div className="relative flex h-full flex-col">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/[0.04] bg-[#0D0D0D] px-4 py-3 sm:px-6">
          <div className="flex items-center gap-4">
            {isRecording && (
              <Badge className="gap-2 rounded-md border-red-500/20 bg-red-500/15 px-3 py-1.5 text-[11px] font-bold text-red-400">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
                  <span className="inline-flex h-2 w-2 rounded-full bg-red-500" />
                </span>
                LIVE
              </Badge>
            )}
            <span className="text-sm text-zinc-400">Session: {sessionLabel}</span>
          </div>

          <div className="flex items-center gap-4">
            {isRecording && (
              <span className="font-mono text-sm text-white">{formatElapsed(elapsedTime)}</span>
            )}
            <Badge
              variant="outline"
              className="border-white/[0.08] bg-white/[0.02] text-zinc-300"
            >
              Local Storage
            </Badge>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="relative flex flex-1 flex-col overflow-y-auto px-4 pb-8 pt-6 sm:px-6 lg:px-8">
            <div className="mb-4">
              <TextGenerateEffect
                words="Meeting Session"
                className="text-4xl font-bold tracking-tight text-white"
              />
              <p className="mt-1 max-w-2xl text-sm text-zinc-500">
                Start the session here. Once it begins, all transcript, highlights, and insights
                are saved into this local meeting record.
              </p>
            </div>

            <div className="mb-6 flex flex-wrap items-center gap-3">
              {!isRecording ? (
                <Button
                  onClick={startMeeting}
                  disabled={!apiKeyReady}
                  variant="outline"
                  className="h-9 cursor-pointer gap-2 rounded-lg border-white/10 text-sm text-white hover:bg-white/[0.06]"
                >
                  <Play className="h-3.5 w-3.5" />
                  Start Meeting
                </Button>
              ) : (
                <Button
                  onClick={stopMeeting}
                  variant="outline"
                  className="h-9 cursor-pointer gap-2 rounded-lg border-white/10 text-sm text-white hover:bg-white/[0.06]"
                >
                  <Square className="h-3.5 w-3.5" />
                  End Meeting
                </Button>
              )}

              <Button
                onClick={openGoogleMeetFlow}
                variant="outline"
                className="h-9 cursor-pointer gap-2 rounded-lg border-white/10 text-sm text-zinc-300 hover:bg-white/[0.06]"
              >
                <Mic className="h-3.5 w-3.5" />
                Start Google Meet
              </Button>

              <Button
                onClick={highlightLast30s}
                disabled={!isRecording}
                variant="outline"
                className="h-9 cursor-pointer gap-2 rounded-lg border-white/10 text-sm text-zinc-400 hover:bg-white/[0.06] disabled:opacity-30"
              >
                <Lightbulb className="h-3.5 w-3.5" />
                Smart Highlight
              </Button>
            </div>

            <div className="mb-6 rounded-2xl border border-white/[0.06] bg-[#111111] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-zinc-500">
                    Participants
                  </p>
                  <p className="mt-1 text-sm text-zinc-300">
                    {liveParticipants.length > 0
                      ? `${liveParticipants.length} people detected in this session`
                      : 'Participants will appear here once voices are detected'}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {liveParticipants.map((participant, index) => (
                    <span
                      key={participant.id}
                      className={`rounded-full border px-3 py-1 text-xs font-medium ${
                        PARTICIPANT_BADGES[index % PARTICIPANT_BADGES.length]
                      }`}
                    >
                      {participant.label}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {!apiKeyReady && (
              <Alert className="mb-4 border-amber-500/20 bg-amber-500/10">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                <AlertDescription className="text-sm text-amber-400">
                  Configure your Deepgram API key in Settings before starting a meeting.
                </AlertDescription>
              </Alert>
            )}

            {isRecording && (
              <div className="mb-4 shrink-0">
                <AudioVisualizer />
              </div>
            )}

            <div className="min-h-0 flex-1">
              <TranscriptPane meetingId={meetingId} />
            </div>
          </div>

          {isRecording && meetingId && (
            <div className="hidden w-[320px] shrink-0 overflow-y-auto border-l border-white/[0.04] bg-[#0F0F0F] p-5 xl:block">
              <p className="mb-4 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Live Insights
              </p>

              <div className="mb-6 space-y-4">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <p className="text-xs text-zinc-400">
                    <span className="font-semibold text-white">Summary:</span> Session takeaways
                    appear here as the meeting progresses.
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
                  <p className="text-xs text-zinc-400">
                    <span className="font-semibold text-white">Highlight:</span> Important moments
                    and risks are flagged here.
                  </p>
                </div>
                <div className="flex items-start gap-2.5">
                  <UserCircle className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
                  <p className="text-xs text-zinc-400">
                    <span className="font-semibold text-white">Action:</span> Action items saved
                    to this local session appear here.
                  </p>
                </div>
              </div>

              <Separator className="mb-4 bg-white/[0.04]" />

              <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Session Status
              </p>
              <div className="mb-6 flex flex-wrap gap-1.5">
                <Badge
                  variant="outline"
                  className="rounded-md border-white/[0.08] bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400"
                >
                  Meeting Row Created
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-md border-white/[0.08] bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400"
                >
                  Saving Transcript Locally
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-md border-white/[0.08] bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400"
                >
                  Insights Attached to Session
                </Badge>
              </div>

              <div className="mt-6">
                <InsightsPanel meetingId={meetingId} />
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const isTauriDesktop =
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);

  if (authViewState === 'checking') {
    return (
      <div className="flex h-screen items-center justify-center bg-black text-white">
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-white" />
          <p className="text-sm text-zinc-400">Checking your account session...</p>
        </div>
        <Toaster position="bottom-right" theme="dark" richColors />
      </div>
    );
  }

  if (authViewState === 'signed_out') {
    return (
      <>
        <AuthGate
          loading={authLoading}
          onSignIn={handleEmailSignIn}
          onSignUp={handleEmailSignUp}
          onGoogleSignIn={handleGoogleAuth}
        />
        <Toaster position="bottom-right" theme="dark" richColors />
      </>
    );
  }

  return (
    <div className="relative flex h-screen overflow-hidden bg-black font-sans text-white antialiased selection:bg-white/20">
      <NavSidebar currentView={currentView} onNavigate={handleNavigate} isRecording={isRecording} />

      <div className="flex min-w-0 flex-1 flex-col bg-black">
        {isTauriDesktop && (
          <div
            data-tauri-drag-region
            className="flex h-8 shrink-0 items-center justify-between bg-transparent px-4 select-none"
          >
            <div data-tauri-drag-region className="h-full flex-1" />
          </div>
        )}

        <main className="relative z-10 h-full min-w-0 flex-1 overflow-hidden">
          {renderContent()}
        </main>
      </div>

      <Toaster position="bottom-right" theme="dark" richColors />
    </div>
  );
}

export default App;
