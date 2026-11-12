// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountAccessSummary } from './AccountAccessSummary';

const state = vi.hoisted(() => ({ language: 'en', limit: null as number | null }));
vi.mock('@/hooks/useUiTranslation', () => ({ useUiLanguage: () => state.language }));
vi.mock('@/hooks/useTrialOffer', () => ({ useTrialOffer: () => state.limit }));
afterEach(() => { cleanup(); state.language = 'en'; state.limit = null; });

describe('shared signup and pricing access summary', () => {
  it.each([
    [null, 'not yet been confirmed'],
    [0, 'No free-note allowance'],
    [10, 'Your first 10 saved notes are free'],
  ] as const)('explains allowance %s without a five-day access promise', (limit, expected) => {
    state.limit = limit;
    render(<MemoryRouter><AccountAccessSummary /></MemoryRouter>);
    const text = screen.getByRole('complementary', { name: 'Access and verification' }).textContent;
    expect(text).toContain(expected);
    expect(text).toContain('Pending verification does not automatically pause access after five days');
    expect(screen.getByRole('link', { name: 'See pricing and limits' }).getAttribute('href')).toBe('/pricing');
  });
  it('translates the summary and omits the self-link on pricing', () => {
    state.language = 'fr'; state.limit = 10;
    render(<MemoryRouter><AccountAccessSummary pricingLink={false} /></MemoryRouter>);
    expect(screen.getByRole('complementary', { name: 'Accès et vérification' }).textContent).toContain('10 premières notes enregistrées');
    expect(screen.queryByRole('link')).toBeNull();
  });
});
