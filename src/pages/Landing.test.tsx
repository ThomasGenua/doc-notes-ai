// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { ThemeProvider } from 'next-themes';
import { LanguageProvider } from '@/hooks/useLanguage';
import { DemoModeProvider } from '@/hooks/useDemoMode';
import { UI_LANGUAGE_KEY } from '@/lib/uiLanguage';
import Landing from '@/pages/Landing';
import { PRACTICE_CORRECTED, PRACTICE_DRAFT, PRACTICE_KEY } from '@/lib/practiceEncounter';
const offer = vi.hoisted(() => ({ limit: 10 as number | null, clinic: {} as Record<string, unknown> }));
vi.mock('@/hooks/useTrialOffer', () => ({ useTrialOffer: () => offer.limit, usePublicOffer: () => ({
  trialNoteLimit: offer.limit, prices: { pro_monthly: { amount: 62.50, currency: 'cad', interval: 'month' }, ...offer.clinic },
}) }));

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

beforeEach(() => { window.localStorage.clear(); offer.limit = 10; offer.clinic = {}; });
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
  it('introduces documentation and lets visitors select their featured region', () => {
    renderLanding();
    expect(screen.getByRole('combobox', { name: 'Featured region' })).toBeTruthy();
    expect(screen.getAllByText(/documentation companion/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/HIPAA BAA/i)).toBeNull();
    expect(screen.queryByText(/24\/7 dedicated support/i)).toBeNull();
    expect(screen.queryByText(/AI Diagnostics/i)).toBeNull();
    expect(screen.queryByText(/Start Free Trial/i)).toBeNull();
    expect(document.documentElement.innerHTML).not.toMatch(/lovable\.app/i);
  });

  it('leads with the benefit and explains the actual workflow immediately below', () => {
    renderLanding();
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.textContent).toBe('Finish the note while the visit is still fresh.');
    expect(screen.getByText(/An AI scribe for independent clinicians/)).toBeTruthy();
  });

  it('keeps the limits in the first screen, not only further down', () => {
    renderLanding();
    const subtitle = screen.getByText(/An AI scribe for independent clinicians/);
    expect(subtitle.textContent).toContain('Record with consent');
    expect(subtitle.textContent).toContain('review the draft against the transcript, sign it, then copy it into your EMR');
    expect(screen.getByRole('complementary', { name: 'Access and verification' }).textContent).toContain('Your first 10 saved notes are free');
    const hero = screen.getByRole('region', { name: /Finish the note/ });
    expect(within(hero).getByText(/processed outside Canada by default/)).toBeTruthy();
    expect(within(hero).getByText(/No signup or microphone needed/).textContent).toContain('no live AI');
    expect(within(hero).getByRole('link', { name: 'CAD $62.50/month' }).getAttribute('href')).toBe('/pricing');
    expect(within(hero).getByText('three months').tagName).toBe('S');
    expect(within(hero).getByText('three weeks').getAttribute('lang')).toBe('en');
  });

  it.each([null, 0, 10])('keeps the real-account offer separate from the sample visit when the allowance is %s', limit => {
    offer.limit = limit;
    renderLanding();
    const summary = screen.getByRole('complementary', { name: 'Access and verification' });
    expect(summary.textContent).toContain(limit === null ? 'Any free-note offer has not yet been confirmed' : limit === 0 ? 'No free-note allowance is currently offered' : 'Your first 10 saved notes are free');
    expect(summary.textContent).toContain('separate from free notes and billing');
    expect(screen.getByText(/No signup or microphone needed/)).toBeTruthy();
  });
});

describe('landing page links', () => {
  it.each(['en', 'fr'] as const)('compares the exact sample wording in %s without changing practice progress', language => {
    renderLanding(language);
    const card = within(screen.getByRole('figure'));
    const [original, correction] = card.getAllByRole('radio') as HTMLInputElement[];
    const sentence = card.getByRole('status');
    const prior = sessionStorage.getItem(PRACTICE_KEY);
    expect(correction.checked).toBe(true);
    expect(sentence.lang).toBe('en');
    expect(PRACTICE_CORRECTED).toContain(sentence.textContent);
    fireEvent.click(original);
    expect(original.checked).toBe(true);
    expect(sentence.textContent).toContain('three months');
    expect(PRACTICE_DRAFT).toContain(sentence.textContent);
    fireEvent.click(correction);
    expect(sentence.textContent).toContain('three weeks');
    expect(sessionStorage.getItem(PRACTICE_KEY)).toBe(prior);
    const visit = card.getByRole('link');
    expect(visit.getAttribute('href')).toBe('/practice');
    expect(visit.getAttribute('aria-describedby')).toBe('sample-visit-limits');
  });

  it('links from each overview to its full guide', () => {
    renderLanding();
    expect(screen.getByRole('link', { name: 'Explore features and limits' }).getAttribute('href')).toBe('/features');
    expect(screen.getByRole('link', { name: 'Read the step-by-step guide' }).getAttribute('href')).toBe('/how-it-works');
    expect(screen.getByRole('link', { name: 'Read the account and verification FAQ' }).getAttribute('href')).toBe('/faq');
  });

  it('sends every "Create your account" button to the sign-up form, and Sign In to sign-in', () => {
    renderLanding();
    // Signup is open (there is no invitation or approval step), so the button says what it does
    // and opens the form that does it. It used to say "Request pilot access" and open a sign-in form.
    const create = screen.getAllByRole('link', { name: /Create your account/ });
    expect(create.length).toBeGreaterThanOrEqual(2);
    for (const link of create) expect(link.getAttribute('href')).toBe('/auth?mode=signup');
    for (const link of screen.getAllByRole('link', { name: 'Sign In' })) expect(link.getAttribute('href')).toBe('/auth');
    expect(screen.queryByText(/Request pilot access/i)).toBeNull();
  });

  it('makes the isolated sample visit the first hero action and keeps the workspace demo available', () => {
    renderLanding();
    const hero = screen.getByRole('region', { name: /Finish the note/ });
    const links = within(hero).getAllByRole('link');
    expect(links[0].textContent).toContain('Try a sample visit');
    expect(links[0].getAttribute('href')).toBe('/practice');
    expect(links[0].getAttribute('aria-describedby')).toBe('sample-visit-limits');
    expect(screen.getByText(/Signing and export are simulated/).textContent).toContain('sample clinical text stays in English');
    fireEvent.click(screen.getByRole('button', { name: 'Try the demo' }));
    expect(localStorage.getItem('demo_mode')).toBe('true');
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
    expect(contact.getAttribute('href')).toBe('/contact');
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
    expect(text).not.toMatch(/RLS|view gate|repository|Clinical AI is off|That is the product/);
  });
});

describe('landing page for a clinic', () => {
  const seats = {
    clinic_monthly: { amount: 79, currency: 'cad', interval: 'month' },
    clinic_staff_monthly: { amount: 49, currency: 'cad', interval: 'month' },
  };

  it('shows what a seat costs for a clinician and for office staff, and where to add it up', () => {
    offer.clinic = seats;
    renderLanding();
    expect(screen.getByRole('heading', { name: 'For your clinic' })).toBeTruthy();
    expect(screen.getByText('CAD $79 per clinician/month')).toBeTruthy();
    expect(screen.getByText('CAD $49 per staff member/month')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See what your clinic would pay' }).getAttribute('href')).toBe('/pricing');
    expect(screen.getByRole('link', { name: 'Estimate clinic costs' }).getAttribute('href')).toBe('#clinic-cost');
    const estimate = within(document.getElementById('clinic-cost')!).getByRole('status', { name: 'Estimate before tax' });
    expect(estimate.textContent).toBe('CAD $207/month');
    fireEvent.change(screen.getByLabelText('Clinicians'), { target: { value: '4' } });
    expect(estimate.textContent).toBe('CAD $365/month');
    fireEvent.change(screen.getByLabelText('Featured region'), { target: { value: 'US' } });
    expect(screen.queryByRole('link', { name: 'Estimate clinic costs' })).toBeNull();
    expect(document.getElementById('clinic-cost')).toBeNull();
  });

  it('offers no clinic plan that checkout has not confirmed a price for', () => {
    renderLanding();
    expect(screen.queryByRole('heading', { name: 'For your clinic' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Estimate clinic costs' })).toBeNull();
  });

  it('answers a clinic that asks about colleagues and its front desk', async () => {
    renderLanding();
    fireEvent.click(screen.getByRole('button', { name: 'Can our front desk use it?' }));
    expect((await screen.findByText(/It opens a front desk/)).textContent).toContain('Office staff never see notes');
    fireEvent.click(screen.getByRole('button', { name: 'Can I use it with several providers in one clinic?' }));
    // A clinic sets itself up; it used to say that we did it on request.
    expect((await screen.findByText(/colleagues cannot open it/)).textContent).toContain('Name your clinic when you set up your account');
  });

  it('says the same in French', () => {
    offer.clinic = seats;
    renderLanding('fr');
    expect(screen.getByRole('heading', { name: 'Pour votre clinique' })).toBeTruthy();
    expect(screen.getByText('49 $ CAD par membre du personnel/mois')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Notre réception peut-elle l.utiliser/ })).toBeTruthy();
  });
});

describe('landing page in French', () => {
  it('has a French account button, headline and FAQ answer, and no English left in them', async () => {
    renderLanding('fr');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/Terminez votre note/);
    const create = screen.getAllByRole('link', { name: /Créer votre compte/ });
    expect(create.length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByRole('link', { name: 'Essayer une visite fictive' }).every(link => link.getAttribute('href') === '/practice')).toBe(true);
    expect(screen.getByText(/traités hors du Canada par défaut/)).toBeTruthy();
    for (const link of create) expect(link.getAttribute('href')).toBe('/auth?mode=signup');
    expect(screen.queryByText(/Request pilot access|Demander l.accès pilote/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Où va l.enregistrement/ }));
    expect((await screen.findByText(/Pour transcrire et rédiger, l'audio/)).textContent).toMatch(/consignée dans le journal d.audit avant l.envoi/);
    expect(screen.getByRole('link', { name: 'Nous joindre' }).getAttribute('href')).toBe('/contact');
    expect(screen.getByRole('link', { name: 'Passer au contenu' })).toBeTruthy();
    await waitFor(() => expect(document.documentElement.lang).toBe('fr'));
  });
});
