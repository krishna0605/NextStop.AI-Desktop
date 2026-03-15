import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { type CaptureDiagnosticsReport } from '../lib/captureDiagnostics';

export function CaptureLabView() {
  const [diagnostics, setDiagnostics] = useState<CaptureDiagnosticsReport | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const loadDiagnostics = async () => {
    setIsLoading(true);
    try {
      const report = await invoke<CaptureDiagnosticsReport>('get_capture_diagnostics');
      setDiagnostics(report);
    } catch (error) {
      const message = typeof error === 'string' ? error : 'Failed to load capture diagnostics.';
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadDiagnostics();
  }, []);

  const copyDiagnostics = async () => {
    if (!diagnostics) {
      return;
    }

    try {
      await navigator.clipboard.writeText(JSON.stringify(diagnostics, null, 2));
      toast.success('Capture diagnostics copied');
    } catch {
      toast.error('Failed to copy capture diagnostics');
    }
  };

  return (
    <div className="min-h-screen overflow-y-auto bg-[#050608] px-6 py-8 text-white">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <div className="rounded-[28px] border border-white/[0.08] bg-[radial-gradient(circle_at_top_left,rgba(248,222,79,0.14),transparent_28%),radial-gradient(circle_at_bottom_right,rgba(65,90,178,0.16),transparent_30%),#0b0d12] p-7 shadow-[0_24px_80px_rgba(0,0,0,0.45)]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-3xl">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
                Capture Lab
              </p>
              <h1 className="mt-3 text-4xl font-semibold tracking-[-0.03em] text-white">
                Minimal screenshot reproduction window
              </h1>
              <p className="mt-3 text-base leading-7 text-zinc-300">
                Keep this window focused and press <span className="font-semibold text-white">Print Screen</span>.
                This page strips away the full workspace UI and shows only a bright test surface plus the
                live capture diagnostics we collect from Windows and WebView2.
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              <Button
                onClick={() => void loadDiagnostics()}
                disabled={isLoading}
                className="h-12 cursor-pointer rounded-2xl bg-white px-5 text-sm font-semibold text-black hover:bg-zinc-200"
              >
                {isLoading ? 'Refreshing...' : 'Refresh Diagnostics'}
              </Button>
              <Button
                onClick={() => void copyDiagnostics()}
                disabled={!diagnostics}
                variant="outline"
                className="h-12 cursor-pointer rounded-2xl border-white/[0.08] bg-white/[0.02] px-5 text-sm text-zinc-200 hover:bg-white/[0.06]"
              >
                Copy Report
              </Button>
            </div>
          </div>

          <div className="mt-6 grid gap-4 lg:grid-cols-4">
            <div className="rounded-[22px] border border-white/[0.08] bg-[#131722] p-5">
              <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Surface A</p>
              <div className="mt-3 h-28 rounded-[20px] bg-[linear-gradient(135deg,#f8de4f,#f17635,#415ab2)]" />
            </div>
            <div className="rounded-[22px] border border-white/[0.08] bg-[#11151d] p-5">
              <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Surface B</p>
              <div className="mt-3 flex h-28 items-center justify-center rounded-[20px] bg-[radial-gradient(circle_at_center,#93c5fd,transparent_35%),#10131c] text-2xl font-semibold text-white">
                NEXTSTOP
              </div>
            </div>
            <div className="rounded-[22px] border border-white/[0.08] bg-[#10141b] p-5">
              <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Surface C</p>
              <div className="mt-3 grid h-28 grid-cols-4 gap-2">
                {['#f8de4f', '#f17635', '#415ab2', '#34d399'].map((color) => (
                  <div key={color} className="rounded-[16px]" style={{ background: color }} />
                ))}
              </div>
            </div>
            <div className="rounded-[22px] border border-white/[0.08] bg-[#11131a] p-5">
              <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Expected Result</p>
              <div className="mt-3 rounded-[20px] border border-dashed border-white/[0.1] bg-black/20 p-4 text-sm leading-6 text-zinc-300">
                A normal screenshot should capture these bright blocks, the heading above, and the
                diagnostics cards below without needing Game Bar.
              </div>
            </div>
          </div>
        </div>

        <div className="grid gap-6 xl:grid-cols-[0.88fr_1.12fr]">
          <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold text-white">
                Capture Summary
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Badge className="border-sky-500/20 bg-sky-500/10 text-sky-200">
                  Affinity {diagnostics?.summary.mainWindowAffinity ?? 'unknown'}
                </Badge>
                <Badge
                  className={
                    diagnostics?.summary.d3dChildDetected
                      ? 'border-amber-500/20 bg-amber-500/10 text-amber-200'
                      : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
                  }
                >
                  D3D child {diagnostics?.summary.d3dChildDetected ? 'detected' : 'not detected'}
                </Badge>
                <Badge
                  className={
                    diagnostics?.summary.gpuProcessPresent
                      ? 'border-amber-500/20 bg-amber-500/10 text-amber-200'
                      : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
                  }
                >
                  GPU process {diagnostics?.summary.gpuProcessPresent ? 'present' : 'absent'}
                </Badge>
              </div>

              <div className="rounded-2xl border border-white/[0.06] bg-black/20 p-4">
                <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">Likely Root Cause</p>
                <p className="mt-3 text-sm leading-7 text-zinc-300">
                  {diagnostics?.summary.likelyRootCause ||
                    'Waiting for capture diagnostics to load.'}
                </p>
              </div>

              <div className="space-y-2 text-sm text-zinc-300">
                {(diagnostics?.observations || []).map((observation) => (
                  <p key={observation} className="rounded-xl border border-white/[0.05] bg-black/20 px-4 py-3 leading-6">
                    {observation}
                  </p>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="brand-card-blue border-white/[0.06] bg-[#1C1C1C]">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold text-white">
                Raw Diagnostics
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="rounded-2xl border border-white/[0.06] bg-[#05070b] p-4">
                <pre className="max-h-[520px] overflow-auto whitespace-pre-wrap break-all text-xs leading-6 text-zinc-300">
                  {diagnostics
                    ? JSON.stringify(diagnostics, null, 2)
                    : isLoading
                      ? 'Loading capture diagnostics...'
                      : 'No diagnostics loaded yet.'}
                </pre>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
