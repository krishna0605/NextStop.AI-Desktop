export type PlanTier = 'free' | 'premium' | 'business';

export type AccountStatus = 'active' | 'inactive' | 'trialing' | 'past_due';

export type BillingState =
  | 'free'
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'canceled_active_until_end'
  | 'expired';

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

export interface BillingStatus {
  email?: string | null;
  planTier: PlanTier;
  billingStatus: BillingState;
  billingSource: 'website_managed';
  renewalAt?: string | null;
  manageUrl?: string | null;
  upgradeUrl?: string | null;
  lastEntitlementSyncAt?: string | null;
  source: 'live' | 'cached' | 'signed_out';
  stale: boolean;
  syncError?: string | null;
}

export interface FeatureEntitlement {
  allowed: boolean;
  state: 'allowed' | 'locked' | 'quota_limited' | 'sync_error';
  userMessage: string;
}

export interface EntitlementSnapshot {
  planTier: PlanTier;
  billingStatus: BillingState;
  billingSource: 'website_managed';
  lastSyncAt?: string | null;
  manageUrl?: string | null;
  upgradeUrl?: string | null;
  source: 'live' | 'cached' | 'signed_out';
  stale: boolean;
  syncError?: string | null;
  aiAnalysis: FeatureEntitlement;
  notionExport: FeatureEntitlement;
  emailExport: FeatureEntitlement;
  pdfExport: FeatureEntitlement;
  meetingMemory: FeatureEntitlement;
  advancedIntegrations: FeatureEntitlement;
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
