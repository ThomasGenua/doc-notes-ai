// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import Features from './Features';
import FAQ from './FAQ';
import HowItWorks from './HowItWorks';

vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));
vi.mock('@/components/LanguageToggle', () => ({ LanguageToggle: () => null }));
vi.mock('@/components/ThemeToggle', () => ({ ThemeToggle: () => null }));
afterEach(cleanup);
const show = (element: React.ReactNode) => render(<HelmetProvider><MemoryRouter>{element}</MemoryRouter></HelmetProvider>);
describe('public claims match the shipped product', () => {
  it('identifies the available research and drug directory without promising interactions or live filing', () => {
    show(<Features />);
    expect(screen.getByText('PubMed search with source links')).toBeTruthy();
    expect(screen.getByText('Open Research in the app navigation')).toBeTruthy();
    expect(screen.getByText('Not a two-drug interaction checker')).toBeTruthy();
    expect(document.body.textContent).toContain('complete French interface are not available');
    expect(document.body.textContent).not.toContain('Canada, the UK');
  });
  it('describes five days as a verification target, not a trial or an automatic suspension', () => {
    show(<FAQ />);
    fireEvent.click(screen.getByRole('button', { name: 'How does professional verification work?' }));
    expect(screen.getByText(/five-day administrative target/).textContent).toContain('not a free trial');
    fireEvent.click(screen.getByRole('button', { name: 'What if verification is not complete?' }));
    expect(screen.getByText(/does not automatically stop access/)).toBeTruthy();
  });
  it('makes the manual export boundary explicit', () => {
    show(<HowItWorks />);
    expect(screen.getByText(/GPTDoc does not send it to the EMR or confirm receipt/)).toBeTruthy();
  });
});
