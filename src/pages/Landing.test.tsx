// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { ThemeProvider } from 'next-themes';
import { LanguageProvider } from '@/hooks/useLanguage';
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

function renderLanding() {
  return render(
    <HelmetProvider>
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
        <LanguageProvider>
          <MemoryRouter>
            <Landing />
          </MemoryRouter>
        </LanguageProvider>
      </ThemeProvider>
    </HelmetProvider>,
  );
}

describe('landing page claims', () => {
  it.each(['en', 'fr'])('groups the four CAD prices by account type in %s', language => {
    window.localStorage.setItem('gptdoc-lang', language);
    renderLanding();
    const fr = language === 'fr';
    for (const [name, key, monthly, yearly] of [
      [fr ? 'Médecins' : 'Doctors', 'doctor', 79, 790],
      [fr ? 'Personnel administratif' : 'Admin staff', 'admin_staff', 56, 560],
    ] as const) {
      const card = within(screen.getByRole('group', { name }));
      for (const amount of [monthly, yearly]) {
        expect(card.getByText(fr ? amount + ' $ CAD' : "CAD $" + amount)).toBeTruthy();
      }
      expect(card.getByRole('link').getAttribute('href')).toBe('/auth?mode=signup&type=' + key);
      expect(card.getByText(key === 'doctor' ? /158/ : /deux mois|two months/i)).toBeTruthy();
    }
  });

  it('presents the multi-country doctor product and real registration path', () => {
    renderLanding();
    expect(screen.getAllByText(/Canada, the UK, and the US/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Create account/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/request pilot access/i)).toBeNull();
    expect(screen.queryByText(/try the demo/i)).toBeNull();
    expect(document.documentElement.innerHTML).not.toMatch(/gptdoc\.app/i);
  });
});
