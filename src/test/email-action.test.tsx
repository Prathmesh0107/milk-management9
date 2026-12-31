import { StrictMode } from 'react';
import { afterEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '../lib/i18n';
import { readLink } from '../lib/emailLink';
import EmailAction from '../pages/EmailAction';
import Login from '../pages/Login';

const session = { user: { email: 'owner@example.test' }, access_token: 'sample', refresh_token: 'refresh' };
const link = { kind: 'recovery' as const, access_token: 'sample', refresh_token: 'refresh' };
const sdk = vi.hoisted(() => ({
  normal: vi.fn(),
  isolated: vi.fn(),
  getSession: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
  reset: vi.fn(),
}));
vi.mock('../lib/supabase', () => ({
  supabase: { auth: { setSession: sdk.normal, resetPasswordForEmail: sdk.reset } },
  emailClient: () => ({
    auth: {
      setSession: sdk.isolated,
      getSession: sdk.getSession,
      updateUser: sdk.updateUser,
      signOut: sdk.signOut,
    },
  }),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('keeps ordinary app routes and rejects incomplete and expired email callbacks', () => {
  const read = (tail: string) => readLink(new URL('https://milk.example/' + tail));
  expect(read('#/deliveries')).toBeNull();
  expect(read('#/reports/customer?y=2026&m=12')).toBeNull();
  for (const hash of [
    '#type=recovery',
    '#error=access_denied',
    '?error_code=otp_expired',
    '#access_token=a&type=signup',
  ]) {
    expect(read(hash)).toEqual({ kind: 'invalid' });
  }
  expect(read('#type=recovery&access_token=sample&refresh_token=refresh')).toEqual(link);
  expect(read('#type=signup&access_token=sample&refresh_token=refresh')?.kind).toBe('signup');
});

it('never substitutes the active app account for a failed recovery', async () => {
  sdk.isolated.mockResolvedValue({ error: { message: 'expired' }, data: { session: null } });
  render(<EmailAction link={link} />);
  await screen.findByText('Link unavailable');
  expect(sdk.normal).not.toHaveBeenCalled();
  expect(sdk.updateUser).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('New password')).toBeNull();
});
it('validates matching passwords and signs out only the isolated recovery client', async () => {
  sdk.isolated.mockResolvedValue({ data: { user: session.user, session } });
  sdk.getSession.mockResolvedValue({ data: { session } });
  sdk.updateUser.mockResolvedValue({ error: null });
  sdk.signOut.mockResolvedValue({ error: null });
  render(
    <StrictMode>
      <EmailAction link={link} />
    </StrictMode>,
  );
  await screen.findByText(session.user.email);
  expect(sdk.isolated).toHaveBeenCalledTimes(1);
  const fill = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  fill('New password', 'samplePass1');
  fill('Confirm new password', 'samplePass2');
  fireEvent.click(screen.getByText('Save new password'));
  expect(screen.getByText('Passwords do not match.')).toBeTruthy();
  expect(sdk.updateUser).not.toHaveBeenCalled();
  fill('Confirm new password', 'samplePass1');
  fireEvent.click(screen.getByText('Save new password'));
  await screen.findByText('Password updated');
  expect(sdk.updateUser).toHaveBeenCalledWith({ password: 'samplePass1' });
  expect(sdk.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(sdk.normal).not.toHaveBeenCalled();
});
it('requests recovery at the site root without a hash or an account lookup', async () => {
  sdk.reset.mockResolvedValue({ error: null });
  render(<Login />);
  fireEvent.click(screen.getByText('Forgot password?'));
  fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: session.user.email } });
  fireEvent.click(screen.getByText('Send reset link'));
  await screen.findByText(/If this email is registered/);
  expect(sdk.reset).toHaveBeenCalledWith(session.user.email, { redirectTo: window.location.origin + '/' });
});
