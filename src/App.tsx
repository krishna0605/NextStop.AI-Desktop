import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { NavSidebar } from './components/NavSidebar';
import { AudioSetupWizard } from './components/AudioSetupWizard';
import { AudioVisualizer } from './components/AudioVisualizer';
import { TranscriptPane } from './components/TranscriptPane';
import { InsightsPanel } from './components/InsightsPanel';
import { HomeView } from './views/HomeView';
import { ReviewView } from './views/ReviewView';
import { IntegrationsView } from './views/IntegrationsView';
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
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './components/ui/tooltip';

import { TextGenerateEffect } from './components/ui/text-generate-effect';
import {
  Play, Square, Lightbulb, AlertTriangle, KeyRound,
  Mic, Video, MonitorUp, MoreHorizontal, Pause, Eye, EyeOff,
  CheckCircle2, AlertCircle, UserCircle, Activity, Shield, User as UserIcon
} from 'lucide-react';

function App() {
  const [currentView, setCurrentView] = useState('home');
  const [reviewMeetingId, setReviewMeetingId] = useState<string | null>(null);

  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [_setupComplete, setSetupComplete] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [apiKeyReady, setApiKeyReady] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [elapsedTime, setElapsedTime] = useState(0);

  // Timer for live recording
  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (isRecording) {
      interval = setInterval(() => setElapsedTime(t => t + 1), 1000);
    } else {
      setElapsedTime(0);
    }
    return () => clearInterval(interval);
  }, [isRecording]);

  const formatElapsed = (s: number) => {
    const h = String(Math.floor(s / 3600)).padStart(2, '0');
    const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const sec = String(s % 60).padStart(2, '0');
    return `${h}:${m}:${sec}`;
  };

  useEffect(() => {
    invoke<string | null>('get_api_key', { provider: 'deepgram' }).then(key => {
      if (key) { setApiKey(key); setApiKeyReady(true); }
    });
  }, []);

  const saveApiKey = async () => {
    if (!apiKey) return;
    try {
      await invoke('set_api_key', { provider: 'deepgram', key: apiKey });
      setApiKeyReady(true);
      toast.success('Deepgram API Key saved!');
    }
    catch (e) { toast.error(`Error saving API key: ${e}`); }
  };

  const testCreateMeeting = async () => {
    try {
      const id = crypto.randomUUID();
      await invoke('create_meeting', { id, title: 'Meeting - ' + new Date().toLocaleTimeString() });
      setMeetingId(id);
      toast.success('Meeting created');
    } catch (e) { toast.error(`Error: ${e}`); }
  };

  const startRecording = async () => {
    if (!meetingId) { toast.warning('Create a meeting first.'); return; }
    try {
      await invoke('start_audio_capture_to_disk', { meetingId });
      setIsRecording(true);
      toast.success('Recording started');
    }
    catch (e) { toast.error(`Error: ${e}`); }
  };

  const stopRecording = async () => {
    try {
      await invoke('stop_audio_capture_to_disk');
      setIsRecording(false);
      if (meetingId) {
        try { await invoke('end_meeting', { meetingId }); } catch (_) {}
        toast.info('Recording stopped — opening review...');
        setReviewMeetingId(meetingId);
        setCurrentView('review');
        setMeetingId(null);
      }
    } catch (e) { toast.error(`Error: ${e}`); }
  };

  const highlightLast30s = async () => {
    if (!meetingId) return;
    try {
      await invoke('add_manual_highlight', { meetingId, content: `Manual highlight at ${new Date().toLocaleTimeString()}` });
      toast.success('Highlight added');
    }
    catch (e) { toast.error(`Error: ${e}`); }
  };

  const handleNavigate = (view: string) => {
    if (view === 'review' && reviewMeetingId) setCurrentView('review');
    else { setCurrentView(view); if (view !== 'review') setReviewMeetingId(null); }
  };

  const handleNavigateToReview = (meetId: string) => { setReviewMeetingId(meetId); setCurrentView('review'); };

  const renderContent = () => {
    if (currentView === 'review' && reviewMeetingId) {
      return <ReviewView meetingId={reviewMeetingId} onBack={() => { setCurrentView('home'); setReviewMeetingId(null); }} />;
    }
    if (currentView === 'home') return <HomeView onNavigateToReview={handleNavigateToReview} />;
    if (currentView === 'integrations') return <IntegrationsView />;

    // ═══════════════════════════════════════════
    //  SETTINGS VIEW
    // ═══════════════════════════════════════════
    if (currentView === 'settings') {
      return (
        <ScrollArea className="h-full">
          <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8 space-y-6 relative">

            {/* Header */}
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
              <h1 className="text-3xl font-bold tracking-tight text-white">Settings</h1>
              <p className="text-zinc-500 text-sm mt-1.5">Manage your account preferences, API integrations, and audio configurations.</p>
            </motion.div>

            {/* API Configuration */}
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
              <Card className="bg-[#1C1C1C] border-white/[0.06]">
                <CardHeader className="pb-4">
                  <CardTitle className="text-base font-semibold text-white flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-zinc-400" /> API Configuration
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="deepgram-key" className="text-sm font-medium text-zinc-400">Deepgram API Key</Label>
                    <div className="relative">
                      <Input
                        id="deepgram-key"
                        type={showApiKey ? 'text' : 'password'}
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        placeholder="Enter Deepgram API Key"
                        className="h-11 bg-[#111111] border-white/[0.06] text-sm text-zinc-300 placeholder:text-zinc-700 pr-12 rounded-lg"
                      />
                      <Button
                        variant="ghost" size="icon"
                        onClick={() => setShowApiKey(!showApiKey)}
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 text-zinc-500 hover:text-white cursor-pointer"
                      >
                        {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </Button>
                    </div>
                    <p className="text-xs text-zinc-600">
                      {apiKeyReady
                        ? <span className="text-emerald-400">✓ Your API key is configured for real-time transcription.</span>
                        : 'Your API key is used for real-time transcription services.'}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </motion.div>

            {/* Audio Setup Wizard */}
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }}>
              <Card className="bg-[#1C1C1C] border-white/[0.06]">
                <CardHeader className="pb-4">
                  <CardTitle className="text-base font-semibold text-white flex items-center gap-2">
                    <Mic className="w-4 h-4 text-zinc-400" /> Audio Setup Wizard
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                    <AudioSetupWizard onComplete={() => setSetupComplete(true)} />
                    {/* Waveform preview */}
                    <div className="rounded-xl border border-white/[0.06] bg-[#111111] flex flex-col items-center justify-center gap-3 p-6">
                      <Activity className="w-10 h-10 text-zinc-700" />
                      <p className="text-xs text-zinc-600 italic">Waveform will appear here during test</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>

            {/* User Profile & Privacy */}
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}
              className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              {/* User Profile */}
              <Card className="bg-[#1C1C1C] border-white/[0.06]">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base font-semibold text-white flex items-center gap-2">
                    <UserIcon className="w-4 h-4 text-zinc-400" /> User Profile
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col items-center gap-4 pt-2">
                  <div className="w-16 h-16 rounded-full bg-zinc-700 flex items-center justify-center">
                    <UserIcon className="w-8 h-8 text-zinc-400" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-semibold text-white">Alex Rivera</p>
                    <p className="text-xs text-zinc-500">alex@nextstop.ai</p>
                  </div>
                  <Button variant="outline" className="w-full border-white/[0.06] text-zinc-400 hover:text-white hover:bg-white/[0.04] cursor-pointer">
                    Edit Profile Details
                  </Button>
                </CardContent>
              </Card>

              {/* Privacy Center */}
              <Card className="bg-[#1C1C1C] border-white/[0.06]">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base font-semibold text-white flex items-center gap-2">
                    <Shield className="w-4 h-4 text-zinc-400" /> Privacy Center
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
                  <p className="text-[10px] text-zinc-700 pt-2">Last security audit: Jan 12, 2024</p>
                </CardContent>
              </Card>
            </motion.div>

            {/* Footer */}
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }}
              className="flex justify-end gap-3 pt-2">
              <Button variant="ghost" className="text-zinc-500 hover:text-zinc-300 cursor-pointer">
                Discard Changes
              </Button>
              <Button onClick={saveApiKey} className="bg-white text-black hover:bg-zinc-200 font-semibold cursor-pointer px-6">
                Save All Preferences
              </Button>
            </motion.div>
          </div>
        </ScrollArea>
      );
    }

    // ═══════════════════════════════════════════
    //  LIVE MEETING VIEW
    // ═══════════════════════════════════════════
    return (
      <TooltipProvider delay={300}>
        <div className="flex flex-col h-full relative">
          {/* Top Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 border-b border-white/[0.04] bg-[#0D0D0D] shrink-0">
            <div className="flex items-center gap-4">
              {isRecording && (
                <Badge className="bg-red-500/15 text-red-400 border-red-500/20 text-[11px] font-bold gap-2 px-3 py-1.5 rounded-md">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                    <span className="inline-flex rounded-full h-2 w-2 bg-red-500" />
                  </span>
                  LIVE RECORDING
                </Badge>
              )}
              <span className="text-sm text-zinc-400">
                Session: {meetingId ? 'Active Meeting' : 'No Session'}
              </span>
            </div>
            <div className="flex items-center gap-4">
              {isRecording && (
                <span className="text-sm font-mono text-white">{formatElapsed(elapsedTime)}</span>
              )}
              <div className="flex -space-x-2">
                {[0, 1].map(i => (
                  <div key={i} className="w-7 h-7 rounded-full bg-zinc-700 border-2 border-[#0D0D0D] flex items-center justify-center">
                    <span className="text-[9px] text-zinc-400">{String.fromCharCode(65 + i)}</span>
                  </div>
                ))}
                <div className="w-7 h-7 rounded-full bg-zinc-800 border-2 border-[#0D0D0D] flex items-center justify-center">
                  <span className="text-[9px] text-zinc-400">+4</span>
                </div>
              </div>
            </div>
          </div>

          {/* Main content area */}
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Left: Transcript area (75%) */}
            <div className="flex-1 flex flex-col px-4 pt-6 pb-20 sm:px-6 lg:px-8 overflow-y-auto relative">


              {/* Page heading */}
              <div className="mb-4">
                <TextGenerateEffect
                  words="Live Meeting"
                  className="text-4xl font-bold text-white tracking-tight"
                />
                <p className="text-sm text-zinc-500 mt-1">Real-time transcription and intelligence active.</p>
              </div>

              {/* Controls */}
              <div className="flex flex-wrap items-center gap-3 mb-6">
                {!isRecording ? (
                  <Button
                    onClick={meetingId ? startRecording : testCreateMeeting}
                    disabled={meetingId ? !apiKeyReady : false}
                    variant="outline"
                    className="h-9 rounded-lg border-white/10 text-white hover:bg-white/[0.06] cursor-pointer gap-2 text-sm"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {meetingId ? 'Start Recording' : 'New Meeting'}
                  </Button>
                ) : (
                  <Button
                    onClick={stopRecording}
                    variant="outline"
                    className="h-9 rounded-lg border-white/10 text-white hover:bg-white/[0.06] cursor-pointer gap-2 text-sm"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pause
                  </Button>
                )}
                <Button
                  onClick={highlightLast30s}
                  disabled={!isRecording}
                  variant="outline"
                  className="h-9 rounded-lg border-white/10 text-zinc-400 hover:bg-white/[0.06] cursor-pointer gap-2 text-sm disabled:opacity-30"
                >
                  <Lightbulb className="w-3.5 h-3.5" />
                  Smart Highlight
                </Button>
              </div>

              {/* API warning */}
              {!apiKeyReady && (
                <Alert className="bg-amber-500/10 border-amber-500/20 mb-4">
                  <AlertTriangle className="h-4 w-4 text-amber-400" />
                  <AlertDescription className="text-amber-400 text-sm">
                    Configure your Deepgram API key in Settings before recording.
                  </AlertDescription>
                </Alert>
              )}

              {/* Visualizer */}
              {isRecording && (
                <div className="shrink-0 mb-4"><AudioVisualizer /></div>
              )}

              {/* Transcript */}
              <div className="flex-1 min-h-0">
                <TranscriptPane />
              </div>
            </div>

            {/* Right: Real-time Summary Panel (25%) */}
            {isRecording && meetingId && (
              <div className="hidden xl:block w-[320px] shrink-0 border-l border-white/[0.04] bg-[#0F0F0F] p-5 overflow-y-auto">
                <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold mb-4">
                  Real-Time Summary
                </p>

                <div className="space-y-4 mb-6">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                    <p className="text-xs text-zinc-400"><span className="font-semibold text-white">Decided:</span> Key decisions appear here during recording.</p>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-zinc-500 mt-0.5 shrink-0" />
                    <p className="text-xs text-zinc-400"><span className="font-semibold text-white">Concern:</span> Concerns and risks will be flagged here.</p>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <UserCircle className="w-4 h-4 text-zinc-500 mt-0.5 shrink-0" />
                    <p className="text-xs text-zinc-400"><span className="font-semibold text-white">Action:</span> Action items assigned during the meeting.</p>
                  </div>
                </div>

                <Separator className="bg-white/[0.04] mb-4" />

                <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold mb-3">
                  Key Keywords
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {['Retention', 'Refactor', 'Q3 Roadmap'].map(tag => (
                    <Badge key={tag} variant="outline" className="text-[10px] text-zinc-400 border-white/[0.08] bg-zinc-900 rounded-md px-2 py-0.5">
                      {tag}
                    </Badge>
                  ))}
                </div>

                {/* Insights panel */}
                <div className="mt-6">
                  <InsightsPanel meetingId={meetingId} />
                </div>
              </div>
            )}
          </div>

          {/* Floating Bottom Dock */}
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-50">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3, type: 'spring', stiffness: 200, damping: 20 }}
              className="flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-zinc-900/90 backdrop-blur-lg border border-white/[0.06]"
            >
              {[
                { icon: <Mic className="w-5 h-5" />, title: 'Microphone', active: false },
                { icon: <Video className="w-5 h-5" />, title: 'Camera', active: false },
                { icon: <div className="w-8 h-8 rounded-lg bg-red-500 flex items-center justify-center"><Square className="w-3 h-3 text-white fill-white" /></div>, title: 'Record', active: isRecording },
                { icon: <MonitorUp className="w-5 h-5" />, title: 'Share Screen', active: false },
                { icon: <MoreHorizontal className="w-5 h-5" />, title: 'More', active: false },
              ].map((item) => (
                <Tooltip key={item.title}>
                  <TooltipTrigger>
                    <button
                      className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                        item.title === 'Record' ? '' : 'hover:bg-white/[0.08] text-zinc-400 hover:text-white'
                      }`}
                      onClick={() => {
                        if (item.title === 'Record') isRecording ? stopRecording() : startRecording();
                        if (item.title === 'Microphone') toast.info('Microphone toggled');
                      }}
                    >
                      {item.icon}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{item.title}</TooltipContent>
                </Tooltip>
              ))}
            </motion.div>
          </div>
        </div>
      </TooltipProvider>
    );
  };

  const isTauriDesktop = typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);

  return (
    <div className="h-screen flex overflow-hidden bg-black text-white font-sans antialiased selection:bg-white/20 relative">
      <NavSidebar currentView={currentView} onNavigate={handleNavigate} isRecording={isRecording} />

      <div className="flex min-w-0 flex-1 flex-col bg-black">
        {isTauriDesktop && (
          <div data-tauri-drag-region className="h-8 shrink-0 bg-transparent flex items-center justify-between px-4 select-none">
            <div data-tauri-drag-region className="flex-1 h-full" />
            <div className="flex gap-2 drag-none">
              <button 
                onClick={async () => {
                  const { getCurrentWindow } = await import('@tauri-apps/api/window');
                  getCurrentWindow().minimize();
                }}
                className="w-3 h-3 rounded-full bg-zinc-600 hover:bg-yellow-500 cursor-pointer" 
              />
              <button 
                onClick={async () => {
                  const { getCurrentWindow } = await import('@tauri-apps/api/window');
                  getCurrentWindow().toggleMaximize();
                }}
                className="w-3 h-3 rounded-full bg-zinc-600 hover:bg-green-500 cursor-pointer" 
              />
              <button 
                onClick={async () => {
                  const { getCurrentWindow } = await import('@tauri-apps/api/window');
                  getCurrentWindow().close();
                }}
                className="w-3 h-3 rounded-full bg-zinc-600 hover:bg-red-500 cursor-pointer" 
              />
            </div>
          </div>
        )}
        <main className="flex-1 min-w-0 h-full overflow-hidden relative z-10">
          {renderContent()}
        </main>
      </div>

      <Toaster position="bottom-right" theme="dark" richColors />
    </div>
  );
}

export default App;
