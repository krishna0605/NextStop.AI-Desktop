import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { invokeMock, listenMock } from '@/test/mocks/tauri';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewView } from './ReviewView';
import { reviewDetailFixture, reviewTranscriptOnlyFixture } from '@/test/fixtures/meetingFixtures';
import { type EntitlementSnapshot } from '@/lib/auth';

vi.mock('../components/AudioScrubber', () => ({
  AudioScrubber: () => <div data-testid="audio-scrubber">Audio Scrubber</div>,
}));

vi.mock('../components/SyncTranscript', () => ({
  SyncTranscript: () => <div data-testid="sync-transcript">Transcript Panel</div>,
}));

vi.mock('../components/SummaryEditor', () => ({
  SummaryEditor: () => <div data-testid="summary-editor">Summary Editor</div>,
}));

vi.mock('../components/TaskGrid', () => ({
  TaskGrid: () => <div data-testid="task-grid">Task Grid</div>,
}));

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));

vi.mock('sonner', () => ({
  toast,
}));

describe('ReviewView', () => {
  type ReviewFixture = typeof reviewDetailFixture | typeof reviewTranscriptOnlyFixture;

  beforeEach(() => {
    invokeMock.mockReset();
    listenMock.mockReset();
    listenMock.mockResolvedValue(vi.fn());
    toast.success.mockReset();
    toast.error.mockReset();
    toast.info.mockReset();
  });

  function mockReviewInvokes(detail: ReviewFixture = reviewDetailFixture) {
    invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      switch (command) {
        case 'get_meeting_detail':
          return detail;
        case 'get_meeting_audio_path':
          return null;
        case 'get_integration_status':
          return [
            { provider: 'notion', connected: true },
            { provider: 'google_calendar', connected: false },
          ];
        case 'get_ai_job_status':
          return {
            id: 'job-row-1',
            meetingId: 'meeting-ready',
            jobId: 'job-1',
            status: detail.aiState?.overallStatus === 'processing' ? 'processing' : 'completed',
            stage: detail.aiState?.overallStatus === 'processing' ? 'synthesizing' : 'complete',
            submittedAt: '2026-03-15T11:00:30.000Z',
            updatedAt: '2026-03-15T11:02:00.000Z',
            cacheHit: false,
            overallStatus: detail.aiState?.overallStatus ?? 'completed',
            requestedTarget: 'all',
            aiState: detail.aiState,
          };
        case 'get_audio_devices':
          return [
            { name: 'Built-in Mic', is_default: true },
            { name: 'USB Mic', is_default: false },
          ];
        case 'get_audio_input_device':
          return 'Built-in Mic';
        case 'set_audio_input_device':
          return null;
        case 'rename_meeting_participant':
          return null;
        case 'update_meeting_tags':
          return detail;
        case 'export_meeting_markdown':
          return '# Weekly Product Sync';
        case 'generate_email_draft':
          return {
            subject: 'Weekly Product Sync Follow-Up',
            body: 'Summary body',
            suggestedRecipients: ['team@example.com'],
            source: 'ai',
          };
        case 'open_mailto':
        case 'open_external_url':
          return null;
        case 'get_notion_config':
          return {
            parentPageId: 'page-1',
            parentPageTitle: 'NextStopAI Workspace',
          };
        case 'list_notion_destinations':
          return [
            { id: 'page-1', title: 'NextStopAI Workspace', kind: 'page' },
          ];
        case 'preview_notion_export':
          return {
            meetingTitle: detail.meeting.title,
            pageTitle: `${detail.meeting.title} - Mar 15`,
            markdown: '# Preview',
            markdownPath: detail.files?.markdownPath,
            destinationSummary: 'Parent page ready',
            structuredSummary: 'Summary, highlights, tasks, and transcript are ready.',
            stats: {
              metadata_count: 4,
              highlight_count: detail.highlights?.length ?? 0,
              decision_count: detail.decisions?.length ?? 0,
              action_item_count: detail.actionItems?.length ?? 0,
            },
            sectionPresence: {
              metadata: true,
              tags: true,
              highlights: true,
              decisions: true,
              actionItems: true,
              risks: true,
              followUpContext: true,
              transcript: true,
            },
            warnings: [],
            readyToSync: true,
            tags: detail.meeting.tags,
          };
        default:
          throw new Error(`Unexpected invoke: ${command} ${JSON.stringify(args ?? {})}`);
      }
    });
  }

  const premiumEntitlements: EntitlementSnapshot = {
    planTier: 'premium',
    billingStatus: 'active',
    billingSource: 'website_managed',
    lastSyncAt: '2026-03-16T11:20:00.000Z',
    manageUrl: 'https://nextstop.ai/account',
    upgradeUrl: 'https://nextstop.ai/billing',
    source: 'live',
    stale: false,
    syncError: null,
    aiAnalysis: { allowed: true, state: 'allowed', userMessage: 'AI review is enabled.' },
    notionExport: { allowed: true, state: 'allowed', userMessage: 'Notion export is enabled.' },
    emailExport: { allowed: true, state: 'allowed', userMessage: 'Email export is enabled.' },
    pdfExport: { allowed: true, state: 'allowed', userMessage: 'PDF export is enabled.' },
    meetingMemory: { allowed: true, state: 'allowed', userMessage: 'Meeting memory is enabled.' },
    advancedIntegrations: { allowed: true, state: 'allowed', userMessage: 'Advanced integrations are enabled.' },
  };

  it('renders the simplified review flow and supports participant/device actions', async () => {
    mockReviewInvokes();

    render(
      <ReviewView
        meetingId="meeting-ready"
        onBack={() => undefined}
        uiMode="simple"
        entitlementSnapshot={premiumEntitlements}
      />,
    );

    expect(await screen.findByText('Meeting Review')).toBeInTheDocument();
    expect(screen.getByTestId('review-export-bar')).toBeInTheDocument();
    expect(screen.getByTestId('linked-meetings-section')).toHaveTextContent('Previous Weekly Product Sync');
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'PDF' })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'USB Mic' },
    });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('set_audio_input_device', { name: 'USB Mic' });
    });

    await userEvent.click(screen.getAllByRole('button', { name: /rename/i })[0]);
    const renameInput = screen.getByPlaceholderText('Person 1');
    await userEvent.clear(renameInput);
    await userEvent.type(renameInput, 'Alex');
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('rename_meeting_participant', {
        meetingId: 'meeting-ready',
        participantId: 'participant-1',
        displayName: 'Alex',
      });
    });

    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('export_meeting_markdown', { meetingId: 'meeting-ready' });
    });
  });

  it('stays usable for transcript-only review data while AI is still processing', async () => {
    mockReviewInvokes(reviewTranscriptOnlyFixture);

    render(
      <ReviewView
        meetingId="meeting-ready"
        onBack={() => undefined}
        uiMode="simple"
        entitlementSnapshot={premiumEntitlements}
      />,
    );

    expect(await screen.findByText('Meeting Review')).toBeInTheDocument();
    expect(screen.getByText(/AI is still preparing this meeting/i)).toBeInTheDocument();
    expect(screen.getByText('Complete')).toBeInTheDocument();

    await userEvent.click(screen.getByText('More details'));
    expect(await screen.findByTestId('review-transcript-section')).toBeInTheDocument();
    expect(screen.getByTestId('sync-transcript')).toBeInTheDocument();
  });

  it('shows a website-upgrade gate when AI review and premium exports are locked', async () => {
    mockReviewInvokes(reviewTranscriptOnlyFixture);
    const onOpenBillingWebsite = vi.fn();
    const onRefreshEntitlements = vi.fn();

    render(
      <ReviewView
        meetingId="meeting-ready"
        onBack={() => undefined}
        uiMode="simple"
        entitlementSnapshot={{
          ...premiumEntitlements,
          planTier: 'free',
          billingStatus: 'free',
          aiAnalysis: {
            allowed: false,
            state: 'locked',
            userMessage: 'Upgrade on the website to unlock full AI review.',
          },
          notionExport: {
            allowed: false,
            state: 'locked',
            userMessage: 'Upgrade on the website to unlock premium exports.',
          },
          emailExport: {
            allowed: false,
            state: 'locked',
            userMessage: 'Upgrade on the website to unlock premium exports.',
          },
          pdfExport: {
            allowed: false,
            state: 'locked',
            userMessage: 'Upgrade on the website to unlock premium exports.',
          },
          meetingMemory: {
            allowed: false,
            state: 'locked',
            userMessage: 'Upgrade on the website to unlock memory.',
          },
        }}
        onOpenBillingWebsite={onOpenBillingWebsite}
        onRefreshEntitlements={onRefreshEntitlements}
      />,
    );

    expect(await screen.findByTestId('review-premium-gate')).toBeInTheDocument();
    expect(screen.getByTestId('export-premium-gate')).toBeInTheDocument();

    await userEvent.click(screen.getAllByRole('button', { name: 'Upgrade On Website' })[0]);
    expect(onOpenBillingWebsite).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getAllByRole('button', { name: 'Refresh Entitlements' })[0]);
    expect(onRefreshEntitlements).toHaveBeenCalledTimes(1);
  });
});
