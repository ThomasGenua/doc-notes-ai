// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LanguageProvider } from '@/hooks/useLanguage';
import { UI_LANGUAGE_KEY } from '@/lib/uiLanguage';

/**
 * The screen a new clinician waits on after signing up. It was English
 * whatever the interface language, the first screen after a French form.
 */

const h = vi.hoisted(() => ({ resend: vi.fn(), toast: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { resend: h.resend } } }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: h.toast }) }));

const { EmailVerificationPending } = await import('./EmailVerificationPending');

function show(language: 'en' | 'fr') {
  window.localStorage.setItem(UI_LANGUAGE_KEY, language);
  return render(
    <LanguageProvider>
      <EmailVerificationPending email="alice@clinic.ca" onBack={vi.fn()} />
    </LanguageProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});
afterEach(cleanup);

describe('waiting for verification', () => {
  it('is in French for a French interface, with the address left as typed', async () => {
    show('fr');
    expect(screen.getByRole('heading', { name: 'Vérifiez votre courriel' })).toBeTruthy();
    expect(screen.getByText('Nous avons envoyé un courriel de vérification à')).toBeTruthy();
    expect(screen.getByText('alice@clinic.ca').getAttribute('translate')).toBe('no');
    expect(screen.getByRole('button', { name: 'Retour à la connexion' })).toBeTruthy();

    h.resend.mockResolvedValue({ error: null });
    fireEvent.click(screen.getByRole('button', { name: 'Renvoyer le courriel de vérification' }));
    await waitFor(() =>
      expect(h.toast).toHaveBeenCalledWith({
        title: 'Courriel envoyé',
        description: 'Un nouveau courriel de vérification a été envoyé.',
      }),
    );
    expect(h.resend).toHaveBeenCalledWith({ type: 'signup', email: 'alice@clinic.ca' });
  });

  it('is unchanged in English', () => {
    show('en');
    expect(screen.getByRole('heading', { name: 'Verify Your Email' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Resend Verification Email' })).toBeTruthy();
  });
});
