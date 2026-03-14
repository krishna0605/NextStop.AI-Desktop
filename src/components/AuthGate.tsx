import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Chrome, LoaderCircle, LockKeyhole, Mail, ShieldCheck, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import type { SignupResult } from '@/lib/auth';

interface AuthGateProps {
  loading: boolean;
  onSignIn: (email: string, password: string) => Promise<void>;
  onSignUp: (name: string, email: string, password: string) => Promise<SignupResult>;
  onGoogleSignIn: () => Promise<void>;
}

type AuthMode = 'sign_in' | 'sign_up';

export function AuthGate({ loading, onSignIn, onSignUp, onGoogleSignIn }: AuthGateProps) {
  const [mode, setMode] = useState<AuthMode>('sign_in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [signupResult, setSignupResult] = useState<SignupResult | null>(null);

  const isSignupMode = mode === 'sign_up';
  const submitLabel = useMemo(() => {
    if (loading) {
      return isSignupMode ? 'Creating account...' : 'Signing in...';
    }

    return isSignupMode ? 'Create Account' : 'Sign In';
  }, [isSignupMode, loading]);

  const resetSignupState = () => {
    setSignupResult(null);
  };

  const validate = () => {
    if (!email.trim() || !password.trim()) {
      toast.error('Email and password are required.');
      return false;
    }

    if (isSignupMode) {
      if (!name.trim()) {
        toast.error('Full name is required.');
        return false;
      }

      if (password.length < 8) {
        toast.error('Use at least 8 characters for your password.');
        return false;
      }

      if (password !== confirmPassword) {
        toast.error('Password and confirm password must match.');
        return false;
      }
    }

    return true;
  };

  const handleSubmit = async () => {
    if (!validate()) {
      return;
    }

    if (isSignupMode) {
      const result = await onSignUp(name.trim(), email.trim(), password);
      setSignupResult(result);
      return;
    }

    await onSignIn(email.trim(), password);
  };

  return (
    <div className="relative flex h-screen overflow-hidden bg-[radial-gradient(circle_at_top_left,rgba(56,189,248,0.16),transparent_28%),radial-gradient(circle_at_bottom_right,rgba(16,185,129,0.16),transparent_26%),#050505] text-white">
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:64px_64px] opacity-40" />

      <div className="relative mx-auto grid h-full w-full max-w-[1440px] grid-cols-1 gap-8 px-4 py-6 lg:grid-cols-[1.05fr_0.95fr] lg:px-10 lg:py-10">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col justify-between rounded-[32px] border border-white/[0.08] bg-white/[0.03] p-8 backdrop-blur-xl lg:p-10"
        >
          <div>
            <img
              src="/branding/nextstop-wordmark.svg"
              alt="NextStop AI"
              className="h-12 w-auto object-contain"
            />

            <div className="mt-6 inline-flex items-center gap-3 rounded-full border border-sky-500/20 bg-sky-500/10 px-4 py-2 text-xs font-semibold uppercase tracking-[0.24em] text-sky-200">
              <ShieldCheck className="h-4 w-4" />
              Secure Desktop Access
            </div>

            <h1 className="mt-8 max-w-xl font-['Space_Grotesk'] text-5xl font-bold leading-[1.05] tracking-tight text-white">
              Sign in to unlock your meeting workspace.
            </h1>

            <p className="mt-5 max-w-xl text-base leading-7 text-zinc-400">
              Record meetings locally, keep your desktop workflow private, and sync account access
              securely with your cloud profile.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-3xl border border-white/[0.08] bg-black/30 p-4">
              <LockKeyhole className="h-5 w-5 text-sky-300" />
              <p className="mt-4 text-sm font-semibold text-white">Local-first capture</p>
              <p className="mt-2 text-xs leading-5 text-zinc-500">
                Your recordings and meeting artifacts stay anchored to the desktop app.
              </p>
            </div>
            <div className="rounded-3xl border border-white/[0.08] bg-black/30 p-4">
              <Mail className="h-5 w-5 text-emerald-300" />
              <p className="mt-4 text-sm font-semibold text-white">Verified accounts</p>
              <p className="mt-2 text-xs leading-5 text-zinc-500">
                Email confirmation ensures the account owner is the person entering the app.
              </p>
            </div>
            <div className="rounded-3xl border border-white/[0.08] bg-black/30 p-4">
              <UserRound className="h-5 w-5 text-amber-300" />
              <p className="mt-4 text-sm font-semibold text-white">Plan-aware access</p>
              <p className="mt-2 text-xs leading-5 text-zinc-500">
                Free, premium, and business access levels are resolved after login.
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="flex min-h-0 items-center justify-center"
        >
          <Card className="w-full max-w-xl rounded-[32px] border-white/[0.08] bg-[#0f0f10]/90 shadow-[0_20px_80px_rgba(0,0,0,0.45)]">
            <CardContent className="p-6 sm:p-8">
              {signupResult ? (
                <div className="space-y-6 text-center">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-emerald-500/20 bg-emerald-500/10">
                    <Mail className="h-7 w-7 text-emerald-300" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-semibold text-white">Verify your email</h2>
                    <p className="mt-2 text-sm leading-6 text-zinc-400">{signupResult.message}</p>
                    <p className="mt-1 text-sm font-medium text-white">{signupResult.email}</p>
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setMode('sign_in');
                      resetSignupState();
                    }}
                    className="w-full cursor-pointer border-white/[0.08] text-zinc-300 hover:bg-white/[0.04] hover:text-white"
                  >
                    Back To Sign In
                  </Button>
                </div>
              ) : (
                <>
                  <div className="mb-6 flex rounded-2xl border border-white/[0.06] bg-black/20 p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('sign_in');
                        resetSignupState();
                      }}
                      className={`flex-1 rounded-[14px] px-4 py-3 text-sm font-semibold transition ${
                        mode === 'sign_in'
                          ? 'bg-white text-black'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('sign_up');
                        resetSignupState();
                      }}
                      className={`flex-1 rounded-[14px] px-4 py-3 text-sm font-semibold transition ${
                        mode === 'sign_up'
                          ? 'bg-white text-black'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Create Account
                    </button>
                  </div>

                  <Button
                    onClick={() => void onGoogleSignIn()}
                    disabled={loading}
                    className="h-12 w-full cursor-pointer gap-2 bg-white font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
                  >
                    {loading ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <Chrome className="h-4 w-4" />
                    )}
                    Continue with Google
                  </Button>

                  <div className="my-6 flex items-center gap-3">
                    <Separator className="flex-1 bg-white/[0.06]" />
                    <span className="text-[11px] font-semibold uppercase tracking-[0.24em] text-zinc-500">
                      or continue with email
                    </span>
                    <Separator className="flex-1 bg-white/[0.06]" />
                  </div>

                  <div className="space-y-4">
                    {isSignupMode && (
                      <div className="space-y-2">
                        <Label className="text-sm font-medium text-zinc-400">Full Name</Label>
                        <Input
                          value={name}
                          onChange={(event) => setName(event.target.value)}
                          placeholder="Krishna Patel"
                          className="h-11 border-white/[0.06] bg-black/30 text-zinc-200"
                        />
                      </div>
                    )}

                    <div className="space-y-2">
                      <Label className="text-sm font-medium text-zinc-400">Email</Label>
                      <Input
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        placeholder="you@example.com"
                        className="h-11 border-white/[0.06] bg-black/30 text-zinc-200"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label className="text-sm font-medium text-zinc-400">Password</Label>
                      <Input
                        type="password"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder="Enter your password"
                        className="h-11 border-white/[0.06] bg-black/30 text-zinc-200"
                      />
                    </div>

                    {isSignupMode && (
                      <div className="space-y-2">
                        <Label className="text-sm font-medium text-zinc-400">Confirm Password</Label>
                        <Input
                          type="password"
                          value={confirmPassword}
                          onChange={(event) => setConfirmPassword(event.target.value)}
                          placeholder="Confirm your password"
                          className="h-11 border-white/[0.06] bg-black/30 text-zinc-200"
                        />
                      </div>
                    )}
                  </div>

                  <Button
                    onClick={() => void handleSubmit()}
                    disabled={loading}
                    className="mt-6 h-12 w-full cursor-pointer bg-white font-semibold text-black hover:bg-zinc-200 disabled:opacity-60"
                  >
                    {loading && <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />}
                    {submitLabel}
                  </Button>

                  <div className="mt-5 flex items-center justify-between gap-4 text-xs text-zinc-500">
                    <button
                      type="button"
                      onClick={() => toast.info('Password reset will be wired in the next auth pass.')}
                      className="cursor-pointer font-medium text-zinc-400 transition hover:text-white"
                    >
                      Forgot password?
                    </button>
                    {isSignupMode && (
                      <span>Supabase will send a verification email before first sign-in.</span>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </div>
  );
}
