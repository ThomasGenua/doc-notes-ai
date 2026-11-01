// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { ThemeProvider } from 'next-themes';
import { LanguageProvider } from '@/hooks/useLanguage';
import { DemoModeProvider } from '@/hooks/useDemoMode';
import { UI_LANGUAGE_KEY } from '@/lib/uiLanguage';
import Landing from '@/pages/Landing';

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
});

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

function renderLanding(language: 'en' | 'fr' = 'en') {
  window.localStorage.setItem(UI_LANGUAGE_KEY, language);
  return render(
    <HelmetProvider>
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
        <LanguageProvider>
          <DemoModeProvider>
            <MemoryRouter>
              <Landing />
            </MemoryRouter>
          </DemoModeProvider>
        </LanguageProvider>
      </ThemeProvider>
    </HelmetProvider>,
  );
}

describe('landing page claims', () => {
  it('distinguishes paid clinical access from professional verification', () => {
    renderLanding();
    expect(screen.getAllByText(/CAD \$50\/month or \$500\/year/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/active subscription is required/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^No paid plans$/)).toBeNull();
    expect(screen.getByText(/No live EMR integration is available/)).toBeTruthy();
  });
  it('offers an Ontario-first documentation companion, not a certified EHR', () => {
    renderLanding();
    expect(screen.getAllByText(/Ontario-first ambient/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/documentation companion/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/HIPAA BAA/i)).toBeNull();
    expect(screen.queryByText(/24\/7 dedicated support/i)).toBeNull();
    expect(screen.queryByText(/AI Diagnostics/i)).toBeNull();
    expect(screen.queryByText(/Start Free Trial/i)).toBeNull();
    expect(document.documentElement.innerHTML).not.toMatch(/lovable\.app/i);
  });

  it('says in the headline what the product does', () => {
    renderLanding();
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.textContent).toMatch(/Record the visit\./);
    expect(h1.textContent).toMatch(/Review and approve the note\./);
  });

  it('keeps the limits in the first screen, not only further down', () => {
    renderLanding();
    // The subtitle sits under the headline: clinical AI off, not an EMR, not certified.
    const subtitle = screen.getByText(/It drafts the note from the visit/);
    expect(subtitle.textContent).toMatch(/Clinical AI is off/);
    expect(subtitle.textContent).toMatch(/Not a replacement EMR and not operationally certified/);
  });
});

describe('landing page links', () => {
  it('sends every "Create your account" button to the sign-up form, and Sign In to sign-in', () => {
    renderLanding();
    // Signup is open (there is no invitation or approval step), so the button says what it does
    // and opens the form that does it. It used to say "Request pilot access" and open a sign-in form.
    const create = screen.getAllByRole('link', { name: /Create your account/ });
    expect(create.length).toBeGreaterThanOrEqual(4);
    for (const link of create) expect(link.getAttribute('href')).toBe('/auth?mode=signup');
    for (const link of screen.getAllByRole('link', { name: 'Sign In' })) expect(link.getAttribute('href')).toBe('/auth');
    expect(screen.queryByText(/Request pilot access/i)).toBeNull();
  });

  it('has no link that goes nowhere', () => {
    renderLanding();
    for (const link of Array.from(document.querySelectorAll('a'))) {
      const href = link.getAttribute('href');
      expect(href, `"${link.textContent}" has no destination`).toBeTruthy();
      expect(href, `"${link.textContent}" goes nowhere`).not.toBe('#');
    }
  });

  it('gives visitors a way to reach someone, through the contact the privacy policy publishes', () => {
    renderLanding();
    const contact = screen.getByRole('link', { name: 'Contact us' });
    expect(contact.getAttribute('href')).toBe('/privacy#contact');
    expect(screen.queryByRole('link', { name: 'About' })).toBeNull();
  });

  it('lets a keyboard visitor skip the navigation', () => {
    renderLanding();
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip.getAttribute('href')).toBe('#main');
    expect(document.getElementById('main')?.tagName).toBe('MAIN');
  });

  it('describes the menu button and its state', () => {
    renderLanding();
    const menu = screen.getByRole('button', { name: 'Main menu' });
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(menu);
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(menu.getAttribute('aria-controls') ?? '')).not.toBeNull();
  });

  it('does not read the logo out next to its own name', () => {
    renderLanding();
    for (const image of Array.from(document.querySelectorAll('img'))) {
      expect(image.getAttribute('alt')).not.toMatch(/logo/i);
    }
  });
});

describe('landing page answers', () => {
  it('says where the recording goes and that the patient must consent, including that it may leave Canada', async () => {
    renderLanding();
    const question = screen.getByRole('button', { name: /Where does the recording go/ });
    fireEvent.click(question);
    const answer = await screen.findByText(/will not transcribe or draft until you confirm that the patient consented/);
    expect(answer.textContent).toMatch(/outside Canada/);
    expect(answer.textContent).toMatch(/Canadian-resident or self-hosted/);
    expect(answer.textContent).toMatch(/audit log before the data is sent/);
  });

  it('does not use the phrases that read as protesting too much', () => {
    renderLanding();
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/One honest offer|Questions we can actually answer|What this software actually is/);
    // Nor developer vocabulary in front of a clinician.
    expect(text).not.toMatch(/RLS|view gate/);
  });
});

describe('landing page in French', () => {
  it('has a French account button, headline and FAQ answer, and no English left in them', async () => {
    renderLanding('fr');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/Enregistrez la visite\./);
    const create = screen.getAllByRole('link', { name: /Créer votre compte/ });
    expect(create.length).toBeGreaterThanOrEqual(4);
    for (const link of create) expect(link.getAttribute('href')).toBe('/auth?mode=signup');
    expect(screen.queryByText(/Request pilot access|Demander l.accès pilote/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Où va l.enregistrement/ }));
    expect((await screen.findByText(/hors du Canada/)).textContent).toMatch(/consignée dans le journal d.audit avant l.envoi/);
    expect(screen.getByRole('link', { name: 'Nous joindre' }).getAttribute('href')).toBe('/privacy#contact');
    expect(screen.getByRole('link', { name: 'Passer au contenu' })).toBeTruthy();
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
  });
});
