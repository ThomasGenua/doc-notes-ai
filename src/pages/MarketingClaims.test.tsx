// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import Features from './Features';
import FAQ from './FAQ';
import HowItWorks from './HowItWorks';
import Pricing from './Pricing';

vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));
vi.mock('@/components/LanguageToggle', () => ({ LanguageToggle: () => null }));
vi.mock('@/components/ThemeToggle', () => ({ ThemeToggle: () => null }));
const offer = vi.hoisted(() => ({ prices: {} as Record<string, unknown> }));
vi.mock('@/hooks/useTrialOffer', () => ({ useTrialOffer: () => 10, usePublicOffer: () => ({ trialNoteLimit: 10, prices: offer.prices }) }));
afterEach(cleanup);
const show = (element: React.ReactNode) => render(<HelmetProvider><MemoryRouter>{element}</MemoryRouter></HelmetProvider>);
describe('public claims match the shipped product', () => {
  it('identifies the available research and drug directory without promising interactions or live filing', () => {
    show(<Features />);
    expect(screen.getByText('PubMed search with source links')).toBeTruthy();
    expect(screen.getByText('Open Research in the app navigation')).toBeTruthy();
    expect(screen.getByText('Not a two-drug interaction checker')).toBeTruthy();
    expect(document.body.textContent).toContain('The visit workflow interface');
    expect(document.body.textContent).toContain('French starter-note bodies are included but stay switched off until a named clinician has reviewed them');
    expect(document.body.textContent).not.toContain('A complete French interface is not yet available');
    expect(document.body.textContent).toContain('experimental drug directory, where enabled');
    expect(document.body.textContent).toContain('Diagnosis and treatment recommendations are not included');
    expect(document.body.textContent).not.toContain('Clinical AI is off');
    expect(document.body.textContent).not.toContain('Canada, the UK');
  });
  it('describes five days as a verification target, not a trial or an automatic suspension', () => {
    show(<FAQ />);
    fireEvent.click(screen.getByRole('button', { name: 'How does professional verification work?' }));
    expect(screen.getByText(/review your licence within five days/).textContent).toContain('separate from free notes and billing');
    expect(screen.getByText(/does not automatically pause access/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'What if verification is not complete?' }));
    expect(screen.getByText(/does not create a five-day lockout/)).toBeTruthy();
    expect(document.body.textContent).toContain('Your first 10 saved notes are free, with no card');
  });
  it('explains manual export and the approved connector option', () => {
    show(<HowItWorks />);
    expect(screen.getByText(/Clinics with an approved FHIR connection can file a signed copy and verify the EMR receipt/)).toBeTruthy();
    expect(screen.getByText(/Signing does not file it in your EMR/)).toBeTruthy();
  });
  it('explains the price, free-note allowance, documentation scope and support limits together', () => {
    offer.prices = { pro_monthly: { amount: 50, currency: 'cad', interval: 'month' }, clinic_monthly: { amount: 99, currency: 'cad', interval: 'month' } };
    show(<Pricing />);
    expect(screen.getByText('CAD $50/month')).toBeTruthy();
    expect(screen.getByText('CAD $99 per clinician/month')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Office staff' })).toBeNull();
    expect(screen.getByText(/Your first 10 saved notes are free, with no card/)).toBeTruthy();
    expect(screen.getByText(/AI usage has a separate trial limit/)).toBeTruthy();
    expect(screen.getByText(/Pending verification does not automatically pause access/)).toBeTruthy();
    expect(screen.getByText(/No priority-response time or 24\/7 support is promised/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Contact support' }).getAttribute('href')).toBe('/contact');
  });
  it('never substitutes a historical price when checkout cannot be verified', () => {
    offer.prices = {};
    show(<Pricing />);
    expect(screen.getByText(/Current price unavailable/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\$\d/);
  });
});
