// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, within, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { ThemeProvider } from 'next-themes';
import { LanguageProvider } from '@/hooks/useLanguage';
import Landing from '@/pages/Landing';
import FAQ from '@/pages/FAQ';
import indexHtml from '../../index.html?raw';

const offer = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ api: { billing: { offer } } }));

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

beforeEach(() => { window.localStorage.clear(); offer.mockResolvedValue({ data: { trialDays: 7 } }); });
afterEach(cleanup);

function renderPage(page = <Landing />) {
  return render(
    <HelmetProvider>
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
        <LanguageProvider>
          <MemoryRouter>
            {page}
          </MemoryRouter>
        </LanguageProvider>
      </ThemeProvider>
    </HelmetProvider>,
  );
}

describe('landing page claims', () => {
  it.each(['en', 'fr'])('groups the four CAD prices by account type in %s', async language => {
    window.localStorage.setItem('gptdoc-lang', language);
    renderPage();
    const fr = language === 'fr';
    expect(await screen.findByText(fr ? /Essai gratuit de 7 jours sur tous les forfaits\. Carte requise/ : /7-day free trial on every plan\. Card required; cancel before day 7/)).toBeTruthy();
    for (const [name, key, monthly, yearly] of [
      [fr ? 'Médecins' : 'Doctors', 'doctor', 79, 790],
      [fr ? 'Personnel administratif' : 'Admin staff', 'admin_staff', 56, 560],
    ] as const) {
      const card = within(screen.getByRole('group', { name }));
      for (const amount of [monthly, yearly]) {
        expect(card.getByText(fr ? amount + ' $ CAD' : "CAD $" + amount)).toBeTruthy();
      }
      expect(card.getByRole('link', { name: fr ? /Commencer l’essai gratuit de 7 jours/ : /Start 7-day free trial/ }).getAttribute('href')).toBe('/auth?mode=signup&type=' + key);
      expect(card.getByText(key === 'doctor' ? /158/ : /deux mois|two months/i)).toBeTruthy();
    }
  });

  it.each(['en', 'fr'])('explains first-subscription trial terms in the %s FAQ', async language => {
    window.localStorage.setItem('gptdoc-lang', language);
    renderPage(<FAQ />);
    const fr = language === 'fr';
    fireEvent.click(screen.getByRole('button', { name: fr ? 'Quels sont les forfaits?' : 'What plans are available?' }));
    const answer = await screen.findByText(fr ? /un seul essai gratuit de 7 jours/ : /one 7-day free trial/);
    expect(answer.textContent).toMatch(fr ? /carte est requise/i : /card is required/i);
    expect(answer.textContent).toMatch(fr ? /automatiquement.+annulez avant/ : /automatically charges.+cancel beforehand/);
  });

  it('publishes only the four recurring CAD prices as structured offers', () => {
    const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
    const app = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))
      .map(script => JSON.parse(script.textContent)).find(schema => schema['@type'] === 'SoftwareApplication');
    expect(app.offers.map(offer => [offer.price, offer.priceCurrency])).toEqual([
      ['79', 'CAD'], ['790', 'CAD'], ['56', 'CAD'], ['560', 'CAD'],
    ]);
  });

  it('keeps the paid prices and signup links when trials are disabled', async () => {
    offer.mockResolvedValue({ data: { trialDays: 0 } });
    renderPage();
    expect(await screen.findByText('CAD $79')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Doctors' })).getByRole('link').textContent).toMatch(/Create account/);
    expect(screen.queryByText(/free trial/i)).toBeNull();
  });

  it('presents the multi-country doctor product and real registration path', () => {
    renderPage();
    expect(screen.getAllByText(/Canada, the UK, and the US/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Create account/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/request pilot access/i)).toBeNull();
    expect(screen.queryByText(/try the demo/i)).toBeNull();
    expect(document.documentElement.innerHTML).not.toMatch(/gptdoc\.app/i);
  });
});
