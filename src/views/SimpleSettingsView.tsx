import React from 'react';
import { motion } from 'framer-motion';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { type AccountProfile } from '@/lib/auth';
import { type UiMode } from '@/lib/uiMode';
import { Chrome, FileText, Mic, Shield, SlidersHorizontal, Sparkles } from 'lucide-react';

interface SimpleSettingsViewProps {
  uiMode: UiMode;
  onModeChange: (mode: UiMode) => void;
  accountProfile: AccountProfile | null;
  aiReady: boolean;
  googleConnected: boolean;
  notionConnected: boolean;
  audioInputDevice?: string | null;
  onRefreshPipeline: () => void;
}

export const SimpleSettingsView: React.FC<SimpleSettingsViewProps> = ({
  uiMode,
  onModeChange,
  accountProfile,
  aiReady,
  googleConnected,
  notionConnected,
  audioInputDevice,
  onRefreshPipeline,
}) => {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1080px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <h1 className="text-3xl font-bold tracking-tight text-white">Settings</h1>
          <p className="mt-2 text-sm text-zinc-500">
            Simple mode keeps only the essentials here. You can switch to Advanced anytime for
            deeper controls.
          </p>
        </motion.div>

        <div className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
          <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
            <CardContent className="space-y-5 p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold text-white">App Mode</p>
                  <p className="mt-1 text-xs text-zinc-500">
                    Choose the guided experience or the full control surface.
                  </p>
                </div>
                <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">{uiMode}</Badge>
              </div>
              <div className="flex flex-wrap gap-3">
                {(['simple', 'advanced'] as UiMode[]).map((mode) => (
                  <Button
                    key={mode}
                    variant={uiMode === mode ? 'default' : 'outline'}
                    onClick={() => onModeChange(mode)}
                    className={
                      uiMode === mode
                        ? 'h-11 cursor-pointer rounded-2xl bg-white px-5 text-black hover:bg-zinc-200'
                        : 'h-11 cursor-pointer rounded-2xl border-white/[0.08] text-zinc-200 hover:bg-white/[0.04]'
                    }
                  >
                    <SlidersHorizontal className="mr-2 h-4 w-4" />
                    {mode === 'simple' ? 'Simple Mode' : 'Advanced Mode'}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
            <CardContent className="space-y-4 p-6">
              <div>
                <p className="text-sm font-semibold text-white">Account</p>
                <p className="mt-1 text-xs text-zinc-500">
                  {accountProfile?.displayName || accountProfile?.email || 'No account loaded'}
                </p>
              </div>
              <div className="rounded-2xl border border-white/[0.06] bg-black/20 px-4 py-3 text-sm text-zinc-300">
                {accountProfile
                  ? `${accountProfile.planTier} plan | ${accountProfile.emailVerified ? 'Email verified' : 'Email not verified'}`
                  : 'Account information unavailable'}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {[
            {
              label: 'AI Status',
              value: aiReady ? 'Ready' : 'Needs attention',
              icon: Sparkles,
              ready: aiReady,
            },
            {
              label: 'Google',
              value: googleConnected ? 'Connected' : 'Not connected',
              icon: Chrome,
              ready: googleConnected,
            },
            {
              label: 'Notion',
              value: notionConnected ? 'Connected' : 'Not connected',
              icon: FileText,
              ready: notionConnected,
            },
            {
              label: 'Recording Device',
              value: audioInputDevice || 'Not configured',
              icon: Mic,
              ready: Boolean(audioInputDevice),
            },
          ].map((item) => {
            const Icon = item.icon;

            return (
              <Card key={item.label} className="brand-card-mixed border-white/[0.06] bg-[#111111]">
                <CardContent className="space-y-4 p-5">
                  <div className="flex items-center justify-between">
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/[0.06] bg-black/20">
                      <Icon className="h-4 w-4 text-zinc-300" />
                    </div>
                    <Badge
                      className={
                        item.ready
                          ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
                          : 'border-amber-500/20 bg-amber-500/10 text-amber-200'
                      }
                    >
                      {item.ready ? 'Ready' : 'Setup'}
                    </Badge>
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-white">{item.label}</p>
                    <p className="mt-1 text-xs leading-5 text-zinc-500">{item.value}</p>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>

        <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
          <CardContent className="space-y-4 p-6">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-zinc-400" />
              <p className="text-sm font-semibold text-white">Privacy and Help</p>
            </div>
            <p className="text-sm leading-7 text-zinc-400">
              Your recordings and meeting artifacts stay anchored to the desktop app. Advanced AI
              routing, diagnostics, and deeper storage controls remain available from Advanced mode.
            </p>
            <Button
              variant="outline"
              onClick={onRefreshPipeline}
              className="h-11 cursor-pointer rounded-2xl border-white/[0.08] text-zinc-200 hover:bg-white/[0.04]"
            >
              Refresh AI Status
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
