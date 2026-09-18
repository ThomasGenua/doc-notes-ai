// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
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
  it('presents the multi-country doctor product and real registration path', () => {
    renderLanding();
    expect(screen.getAllByText(/Canada, the UK, and the US/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Create account/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/request pilot access/i)).toBeNull();
    expect(screen.queryByText(/try the demo/i)).toBeNull();
    expect(document.documentElement.innerHTML).not.toMatch(/gptdoc\.app/i);
  });
});
