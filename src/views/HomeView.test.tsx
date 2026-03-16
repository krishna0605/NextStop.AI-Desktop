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
});
