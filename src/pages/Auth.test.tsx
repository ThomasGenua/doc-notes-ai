// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';

/**
 * The sign-in page's answers to what the server tells it.
 *
 * It matched an unverified account on the text 'Email not confirmed', which
 * the server never sends, so such a clinician never reached "Resend
 * verification email". It showed a Google button on servers that could not
 * complete a Google sign-in, ignored the ?error= a failed one came back with,
 * and offered a "Remember me" box that did nothing.
 */

const h = vi.hoisted(() => ({
  signIn: vi.fn(),
  toast: vi.fn(),
  providers: vi.fn(),
  auth: { user: null, loading: false } as Record<string, unknown>,
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ ...h.auth, signIn: h.signIn, signUp: vi.fn(), verifyTwoFactor: vi.fn() }),
}));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => ({ enterDemoMode: vi.fn() }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock('@/components/DemoExplainer', () => ({ DemoExplainer: () => null }));
vi.mock('@/components/LanguageToggle', () => ({ LanguageToggle: () => null }));
vi.mock('@/components/auth/EmailVerificationPending', () => ({
  EmailVerificationPending: () => <p>Verification pending screen</p>,
}));
vi.mock('@/integrations/supabase/client', () => ({
  usingApiServer: true,
  supabase: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) } },
}));
vi.mock('@/lib/api/client', () => ({ fetchAuthProviders: h.providers }));

import Auth from './Auth';

const show = (path = '/auth') =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[path]}>
        <Auth />
      </MemoryRouter>
    </HelmetProvider>,
  );

// Radix measures its popovers; jsdom has nothing to measure with.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

beforeEach(() => {
  vi.clearAllMocks();
  h.providers.mockResolvedValue({ data: { google: false }, error: null });
});
afterEach(cleanup);

describe('the sign-in page', () => {
  it('sends an unverified account to the verification screen, by the server code', async () => {
    h.signIn.mockResolvedValue({
      error: Object.assign(new Error('Please verify your email before signing in'), { code: 'email_unconfirmed' }),
    });
    show();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'dr@example.ca' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Pass-1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    expect(await screen.findByText('Verification pending screen')).toBeTruthy();
  });

  it('offers Google only when the server can complete it', async () => {
    show();
    await waitFor(() => expect(h.providers).toHaveBeenCalled());
    expect(screen.queryByText('Continue with Google')).toBeNull();

    cleanup();
    h.providers.mockResolvedValue({ data: { google: true }, error: null });
    show();
    expect(await screen.findByText('Continue with Google')).toBeTruthy();
  });

  it('explains a Google sign-in that came back with an error', async () => {
    show('/auth?error=email_unverified');
    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Google Sign-In Failed',
          description: 'Google has not verified the email address on that account, so it cannot be used to sign in here.',
        }),
      ),
    );
  });

  it('has no "Remember me" box, which never did anything', () => {
    show();
    expect(screen.queryByText(/Remember me/)).toBeNull();
  });

  it('starts sign-up in Canada', async () => {
    show('/auth?mode=signup');
    expect(await screen.findByText('Canada')).toBeTruthy();
    expect(screen.queryByText('United States')).toBeNull();
  });
});
