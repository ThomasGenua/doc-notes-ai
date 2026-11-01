// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { LanguageProvider } from '@/hooks/useLanguage';
import Contact from './Contact';
import Pricing from './Pricing';
import FAQ from './FAQ';
import NotFound from './NotFound';

afterEach(cleanup);
function page(child: React.ReactNode) {
  return render(<HelmetProvider><LanguageProvider><MemoryRouter>{child}</MemoryRouter></LanguageProvider></HelmetProvider>);
}
describe('public pages', () => {
  it('offers a working contact email and pricing navigation', () => {
    page(<Contact />);
    expect(screen.getByRole('link', { name: 'privacy@gptdoc.ai' }).getAttribute('href')).toBe('mailto:privacy@gptdoc.ai');
    expect(screen.getByRole('link', { name: 'Pricing' }).getAttribute('href')).toBe('/pricing');
  });
  it('shows the two CAD prices without a free-access promise', () => {
    page(<Pricing />);
    expect(screen.getByText('CAD $50 / month')).toBeTruthy();
    expect(screen.getByText('CAD $500 / year')).toBeTruthy();
    expect(screen.getByText(/not a free trial/)).toBeTruthy();
  });
  it('keeps FAQ answers in the DOM before opening a question', () => {
    const { container } = page(<FAQ />);
    const questions = container.querySelectorAll('details');
    expect(questions.length).toBeGreaterThan(0);
    for (const question of questions) {
      expect(question.hasAttribute('open')).toBe(false);
      expect(question.querySelector('p')?.textContent?.length).toBeGreaterThan(20);
    }
  });
  it('marks unknown pages noindex', async () => {
    page(<NotFound />);
    await waitFor(() => expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toContain('noindex'));
  });
});
