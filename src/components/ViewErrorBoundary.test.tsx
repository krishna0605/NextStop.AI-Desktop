import type { ReactElement } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ViewErrorBoundary } from './ViewErrorBoundary';

function BrokenView(): ReactElement {
  throw new Error('Objects are not valid as a React child');
}

describe('ViewErrorBoundary', () => {
  it('shows a recoverable fallback when a child view throws', async () => {
    const onRecover = vi.fn();

    const originalError = console.error;
    console.error = vi.fn();

    render(
      <ViewErrorBoundary
        title="Meeting review could not be opened"
        description="The meeting review hit a render problem."
        onRecover={onRecover}
        recoverLabel="Back To Recordings"
      >
        <BrokenView />
      </ViewErrorBoundary>,
    );

    expect(screen.getByText('Meeting review could not be opened')).toBeInTheDocument();
    expect(screen.getByText(/Objects are not valid as a React child/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Back To Recordings' }));
    expect(onRecover).toHaveBeenCalled();

    console.error = originalError;
  });
});
