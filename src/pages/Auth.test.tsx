// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { LanguageProvider } from '@/hooks/useLanguage';
import { UI_LANGUAGE_KEY } from '@/lib/uiLanguage';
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
vi.mock('@/hooks/useTrialOffer', () => ({ useTrialOffer: () => 10 }));

import Auth from './Auth';

const show = (path = '/auth') =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[path]}>
        <Auth />
      </MemoryRouter>
    </HelmetProvider>,
  );

/** The address as the router has it, so a test can see what the page left in the bar. */
function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

const showIn = (language: 'en' | 'fr', path = '/auth') => {
  window.localStorage.setItem(UI_LANGUAGE_KEY, language);
  return render(
    <HelmetProvider>
      <LanguageProvider>
        <MemoryRouter initialEntries={[path]}>
          <Auth />
          <Address />
        </MemoryRouter>
      </LanguageProvider>
    </HelmetProvider>,
  );
};

// Radix measures its popovers; jsdom has nothing to measure with.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  h.providers.mockResolvedValue({ data: { google: false }, error: null });
});
afterEach(cleanup);

describe('the sign-in page', () => {
  it('explains the free-note allowance and separate licence review before signup', async () => {
    show('/auth?mode=signup');
    const summary = await screen.findByRole('complementary', { name: 'Access and verification' });
    expect(summary.textContent).toContain('Your first 10 saved notes are free, with no card');
    expect(summary.textContent).toContain('does not automatically pause access after five days');
    expect(screen.getByRole('link', { name: 'See pricing and limits' }).getAttribute('href')).toBe('/pricing');
  });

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

describe('signing up from an office staff invitation', () => {
  // The front desk sends its signed-out visitors here with next=front-desk,
  // usually straight from the clinic's invitation link.
  it('is office staff sign-up, asks for the invited address and offers no clinician plan', async () => {
    show('/auth?mode=signup&next=front-desk');
    expect(await screen.findByRole('heading', { name: 'GPTDoc — Office staff sign-up' })).toBeTruthy();
    expect(screen.getByText('Use the email address your clinic’s invitation was sent to.')).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: 'Access and verification' })).toBeNull();
    expect(screen.queryByText(/Clinician/)).toBeNull();
  });

  it('is office staff sign-in when signing in, in French too', async () => {
    show('/auth?next=front-desk');
    expect(await screen.findByRole('heading', { name: 'GPTDoc — Office staff sign-in' })).toBeTruthy();
    expect(screen.getByText('Sign in to run your clinic’s front desk.')).toBeTruthy();
    cleanup();
    showIn('fr', '/auth?next=front-desk');
    expect(await screen.findByRole('heading', { name: 'GPTDoc — Connexion du personnel de bureau' })).toBeTruthy();
  });

  it('leaves the clinician’s sign-up as it was', async () => {
    show('/auth?mode=signup');
    expect(await screen.findByRole('heading', { name: 'GPTDoc — Clinician Sign-Up' })).toBeTruthy();
  });
});

describe('sign-up, for a clinician who reads French', () => {
  // The form was French and everything it said back was English: "Terms
  // Required", "Account Created", the verification screen, the terms sentence.
  it('names the form for what it does and answers a missing agreement in French', async () => {
    showIn('fr', '/auth?mode=signup');
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('GPTDoc — Inscription clinicien');
    fireEvent.change(screen.getByLabelText('Nom complet'), { target: { value: 'Alice Okonkwo' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Créer un compte' }).closest('form')!);
    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Acceptation requise',
          description: 'Veuillez accepter les conditions d’utilisation et la politique de confidentialité.',
        }),
      ),
    );
  });

  it('links the two documents inside a sentence written in French', async () => {
    showIn('fr', '/auth?mode=signup');
    const terms = await screen.findByRole('link', { name: 'conditions d’utilisation' });
    const policy = screen.getByRole('link', { name: 'politique de confidentialité' });
    expect(terms.getAttribute('href')).toBe('/terms');
    expect(policy.getAttribute('href')).toBe('/privacy');
    expect(terms.closest('label')!.textContent).toBe('J’accepte les conditions d’utilisation et la politique de confidentialité');
  });

  it('says which password rule is broken, in French', async () => {
    showIn('fr', '/auth?mode=signup');
    fireEvent.change(await screen.findByLabelText('Nom complet'), { target: { value: 'Alice Okonkwo' } });
    fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: 'lowercase1' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.submit(screen.getByRole('button', { name: 'Créer un compte' }).closest('form')!);
    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Mot de passe trop faible',
          description: 'Le mot de passe doit contenir une lettre majuscule.',
        }),
      ),
    );
  });
});

describe('the password checklist', () => {
  it('lists only the rules a password is held to', async () => {
    show('/auth?mode=signup');
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'Abcdefg1' } });
    expect(screen.getByText('At least 8 characters')).toBeTruthy();
    expect(screen.getByText('Contains number')).toBeTruthy();
    // A symbol is not required, so it is not a line with a cross beside it.
    expect(screen.queryByText(/special character/i)).toBeNull();
  });
});

describe('the verification link', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('spends the token once and takes it out of the address bar', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    showIn('en', '/auth?mode=verify&token=one-time-token');
    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Email Verified', description: 'You can now sign in.' })),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ token: 'one-time-token' });
    // Left in the address, a reload spent it again and reported that
    // verification had failed, to someone whose address had just been verified.
    expect(screen.getByTestId('address').textContent).toBe('/auth');
  });

  it('reports a spent or expired link in French', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'Token expired' }), { status: 400 }));
    showIn('fr', '/auth?mode=verify&token=old');
    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Échec de la vérification', variant: 'destructive' })),
    );
    expect(screen.getByTestId('address').textContent).toBe('/auth');
  });
});
