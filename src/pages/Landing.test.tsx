// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { ThemeProvider } from 'next-themes';
import { LanguageProvider } from '@/hooks/useLanguage';
import { DemoModeProvider } from '@/hooks/useDemoMode';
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

function renderLanding() {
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
});
