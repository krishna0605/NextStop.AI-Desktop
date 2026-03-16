import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthGate } from './AuthGate';

describe('AuthGate', () => {
  const baseProps = {
    loading: false,
    onSignIn: vi.fn().mockResolvedValue(undefined),
    onSignUp: vi.fn().mockResolvedValue({
      verificationRequired: true,
      email: 'user@example.com',
      message: 'Check your email to verify your account before signing in.',
    }),
    onGoogleSignIn: vi.fn().mockResolvedValue(undefined),
    onRequestPasswordReset: vi.fn().mockResolvedValue({
      email: 'user@example.com',
      message: 'Check your email for a password reset link.',
    }),
    onResendVerification: vi.fn().mockResolvedValue({
      email: 'user@example.com',
      message: 'Verification email sent.',
    }),
  };

  beforeEach(() => {
    Object.values(baseProps).forEach((value) => {
      if (typeof value === 'function' && 'mockReset' in value) {
        value.mockReset();
      }
    });

    baseProps.onSignIn.mockResolvedValue(undefined);
    baseProps.onSignUp.mockResolvedValue({
      verificationRequired: true,
      email: 'user@example.com',
      message: 'Check your email to verify your account before signing in.',
    });
    baseProps.onGoogleSignIn.mockResolvedValue(undefined);
    baseProps.onRequestPasswordReset.mockResolvedValue({
      email: 'user@example.com',
      message: 'Check your email for a password reset link.',
    });
    baseProps.onResendVerification.mockResolvedValue({
      email: 'user@example.com',
      message: 'Verification email sent.',
    });
  });

  it('submits password reset requests from the reset mode', async () => {
    render(<AuthGate {...baseProps} />);

    await userEvent.click(screen.getByRole('button', { name: 'Reset Password' }));
    await userEvent.type(screen.getByPlaceholderText('you@example.com'), 'user@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send Reset Link' }));

    await waitFor(() => {
      expect(baseProps.onRequestPasswordReset).toHaveBeenCalledWith('user@example.com');
    });

    expect(await screen.findByText('Reset link sent')).toBeInTheDocument();
  });

  it('supports resending verification from the verification-pending state', async () => {
    render(<AuthGate {...baseProps} />);

    await userEvent.click(screen.getAllByRole('button', { name: 'Create Account' })[0]);
    await userEvent.type(screen.getByPlaceholderText('Krishna Patel'), 'Krishna Patel');
    await userEvent.type(screen.getByPlaceholderText('you@example.com'), 'user@example.com');
    await userEvent.type(screen.getByPlaceholderText('Create a password'), 'password123');
    await userEvent.type(screen.getByPlaceholderText('Confirm your password'), 'password123');
    await userEvent.click(screen.getAllByRole('button', { name: 'Create Account' })[1]);

    expect(await screen.findByText('Verify your email')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Resend Verification' }));

    await waitFor(() => {
      expect(baseProps.onResendVerification).toHaveBeenCalledWith('user@example.com');
    });
  });

  it('shows the password reset completion state from an external recovery hint', async () => {
    render(
      <AuthGate
        {...baseProps}
        recoveryHint={{
          key: 1,
          mode: 'sign_in',
          email: 'user@example.com',
          message: 'Password updated successfully. Sign in with your new password.',
          tone: 'success',
          resetCompleted: true,
        }}
      />,
    );

    expect(await screen.findByText('Password updated')).toBeInTheDocument();
    expect(screen.getByText('user@example.com')).toBeInTheDocument();
  });
});
