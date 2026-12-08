import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { invokeMock, listenMock } from '@/test/mocks/tauri';
import { HomeView } from './HomeView';
import { meetingListFixture } from '@/test/fixtures/meetingFixtures';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe('HomeView', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    listenMock.mockReset();
    listenMock.mockResolvedValue(vi.fn());
  });

  it('renders recordings with AI status states and opens review from a tile', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_all_meetings') {
        return meetingListFixture;
      }
      if (command === 'delete_meeting_permanently') {
        return null;
      }
      throw new Error(`Unexpected invoke: ${command}`);
    });

    const onNavigateToReview = vi.fn();

    render(
      <HomeView
        variant="recordings"
        onNavigateToReview={onNavigateToReview}
        onStartSession={() => undefined}
        googleConnected
        notionConnected
        aiReady
      />,
    );

    expect(await screen.findByText('Weekly Product Sync')).toBeInTheDocument();
    expect(screen.getByTestId('meeting-ai-status-meeting-ready')).toHaveTextContent('Ready');
    expect(screen.getByTestId('meeting-ai-status-meeting-processing')).toHaveTextContent('Summarizing');
    expect(screen.getByTestId('meeting-ai-status-meeting-failed')).toHaveTextContent('Failed');

    await userEvent.click(screen.getByRole('button', { name: /weekly product sync/i }));
    expect(onNavigateToReview).toHaveBeenCalledWith('meeting-ready');

    await waitFor(() => {
      expect(listenMock).toHaveBeenCalledWith('meetings_changed', expect.any(Function));
    });
  });

  const profile = {
    id: 'account-a', displayName: null, email: 'a@example.org',
    planTier: 'free' as const, accountStatus: 'active' as const, emailVerified: true,
  };
  const idleStatus = {
    signedIn: true, running: false, lastPullAt: new Date().toISOString(), lastPullError: null,
    pendingUploads: 0, failedUploads: 0, lastUploadError: null,
  };

  it('lists synced web meetings with local ones and marks where they came from', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_all_meetings') {
        return [{ ...meetingListFixture[0], id: 'web-1', title: 'Onboarding Pilot Readout', origin: 'cloud', remoteMeetingId: 'web-1' }, meetingListFixture[1]];
      }
      if (command === 'get_cloud_sync_status') return idleStatus;
      throw new Error(`Unexpected invoke: ${command}`);
    });
    const openReview = vi.fn();
    render(<HomeView variant="recordings" onNavigateToReview={openReview} accountProfile={profile} />);

    expect(await screen.findByTestId('meeting-origin-web-1')).toHaveTextContent('From web');
    expect(screen.queryByTestId(`meeting-origin-${meetingListFixture[1].id}`)).not.toBeInTheDocument();
    expect(await screen.findByText('Synced just now')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Onboarding Pilot Readout/i }));
    expect(openReview).toHaveBeenCalledWith('web-1');
  });

  it('shows queued uploads and errors, and syncs on demand', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_all_meetings') return meetingListFixture;
      if (command === 'get_cloud_sync_status') {
        return { ...idleStatus, pendingUploads: 2, failedUploads: 1, lastUploadError: 'Backend unreachable' };
      }
      if (command === 'sync_cloud_meetings_now') return idleStatus;
      throw new Error(`Unexpected invoke: ${command}`);
    });
    render(<HomeView variant="recordings" onNavigateToReview={vi.fn()} accountProfile={profile} />);

    expect(await screen.findByText('3 changes waiting to upload')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Backend unreachable');
    await userEvent.click(screen.getByRole('button', { name: /Sync now/i }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('sync_cloud_meetings_now'));
    await waitFor(() => expect(screen.queryByText(/waiting to upload/)).not.toBeInTheDocument());
  });

  it('hides the sync bar when nobody is signed in', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_all_meetings') return meetingListFixture;
      throw new Error(`Unexpected invoke: ${command}`);
    });
    render(<HomeView variant="recordings" onNavigateToReview={vi.fn()} />);
    expect(await screen.findByText('Weekly Product Sync')).toBeInTheDocument();
    expect(screen.queryByTestId('cloud-sync-bar')).not.toBeInTheDocument();
  });
});
