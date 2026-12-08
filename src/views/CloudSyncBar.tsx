import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface CloudSyncStatus {
  signedIn: boolean;
  running: boolean;
  lastPullAt: string | null;
  lastPullError: string | null;
  pendingUploads: number;
  failedUploads: number;
  lastUploadError: string | null;
}

function describeLastSync(iso: string | null) {
  if (!iso) return 'Not synced yet';
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return 'Synced just now';
  if (minutes < 60) return `Synced ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return `Synced ${hours} hr${hours === 1 ? '' : 's'} ago`;
}

/** Shows two-way sync state with the web Library and offers "Sync now". */
export function CloudSyncBar({ onGoogleSignIn }: { onGoogleSignIn?: () => void }) {
  const [status, setStatus] = useState<CloudSyncStatus | null>(null);
  const [syncing, setSyncing] = useState(false);

  const syncNow = async () => {
    setSyncing(true);
    try {
      setStatus(await invoke<CloudSyncStatus>('sync_cloud_meetings_now'));
    } catch (error) {
      setStatus(current => current && { ...current, lastPullError: String(error) });
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    let active = true;
    invoke<CloudSyncStatus>('get_cloud_sync_status')
      .then(next => { if (active) setStatus(next); })
      .catch(() => undefined);
    const statusListener = listen<CloudSyncStatus>('cloud_sync_status', event => {
      if (active) setStatus(event.payload);
    });
    // A fresh sign-in should bring that account's meetings down right away.
    const authListener = listen('auth_connected', () => { if (active) void syncNow(); });
    return () => {
      active = false;
      void statusListener.then(unlisten => unlisten());
      void authListener.then(unlisten => unlisten());
    };
  }, []);

  if (!status) return null;
  const busy = syncing || status.running;
  const waiting = status.pendingUploads + status.failedUploads;
  const error = status.lastPullError || (status.failedUploads > 0 ? status.lastUploadError : null);
  const needsSignIn = !!error && /sign in/i.test(error);

  return (
    <div
      data-testid="cloud-sync-bar"
      className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-zinc-400">
        <span className="font-medium text-zinc-200">Web Library sync</span>
        <span>{busy ? 'Syncing…' : describeLastSync(status.lastPullAt)}</span>
        {waiting > 0 && (
          <span className="text-amber-200">
            {waiting} {waiting === 1 ? 'change' : 'changes'} waiting to upload
          </span>
        )}
        {error && <span role="alert" className="text-amber-300">{error}</span>}
      </div>
      <div className="flex items-center gap-2">
        {needsSignIn && onGoogleSignIn && (
          <Button variant="outline" size="sm" onClick={onGoogleSignIn}>Continue with Google</Button>
        )}
        <Button variant="outline" size="sm" onClick={() => void syncNow()} disabled={busy}>
          <RefreshCw className={`mr-2 h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
          Sync now
        </Button>
      </div>
    </div>
  );
}
