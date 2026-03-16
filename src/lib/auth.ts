export type PlanTier = 'free' | 'premium' | 'business';

export type AccountStatus = 'active' | 'inactive' | 'trialing' | 'past_due';

export interface AccountProfile {
  id: string;
  email: string;
  displayName: string | null;
  planTier: PlanTier;
  accountStatus: AccountStatus;
  emailVerified: boolean;
}

export interface AuthStatus {
  authenticated: boolean;
  user: null | {
    id: string;
    email: string;
    displayName: string | null;
  };
  planTier: string;
  accountStatus: string;
  emailVerified: boolean;
  source: 'live' | 'cached';
}

export type AuthSessionHealthState =
  | 'healthy'
  | 'cached_offline'
  | 'refresh_failed_reauth_required'
  | 'signed_out';

export interface AuthSessionHealth {
  state: AuthSessionHealthState;
  lastSyncAt?: string | null;
  emailVerified: boolean;
  source: 'live' | 'cached' | 'signed_out';
  reauthRequired: boolean;
  email?: string | null;
}

export type AuthViewState = 'checking' | 'signed_out' | 'authenticated';

export interface SignupResult {
  verificationRequired: boolean;
  email: string;
  message: string;
}

export function toAccountProfile(status: AuthStatus | null): AccountProfile | null {
  if (!status?.authenticated || !status.user) {
    return null;
  }

  return {
    id: status.user.id,
    email: status.user.email,
    displayName: status.user.displayName ?? null,
    planTier: (status.planTier || 'free') as PlanTier,
    accountStatus: (status.accountStatus || 'active') as AccountStatus,
    emailVerified: status.emailVerified,
  };
}

export function profileInitial(profile: AccountProfile | null): string {
  const seed = profile?.displayName || profile?.email || 'A';
  return seed.charAt(0).toUpperCase();
}
