// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import Features from './Features';
import Contact from './Contact';
import FAQ from './FAQ';
import HowItWorks from './HowItWorks';
import Pricing from './Pricing';

vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en' }) }));
vi.mock('@/components/LanguageToggle', () => ({ LanguageToggle: () => null }));
vi.mock('@/components/ThemeToggle', () => ({ ThemeToggle: () => null }));
const offer = vi.hoisted(() => ({ prices: {} as Record<string, unknown> }));
vi.mock('@/hooks/useTrialOffer', () => ({ useTrialOffer: () => 10, usePublicOffer: () => ({ trialNoteLimit: 10, prices: offer.prices }) }));
afterEach(cleanup);
const monthly = (amount: number) => ({ amount, currency: 'cad', interval: 'month' });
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
    // Nor a clinic plan, or a sum, that checkout has no price for.
    expect(screen.queryByRole('heading', { name: 'Clinic' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'What your clinic would pay' })).toBeNull();
  });
  it('adds up what a clinic would pay for its clinicians and office staff', () => {
    offer.prices = { pro_monthly: monthly(79), clinic_monthly: monthly(79), clinic_staff_monthly: monthly(49) };
    show(<Pricing />);
    expect(screen.getByRole('heading', { name: 'Office staff' })).toBeTruthy();
    expect(screen.getByText('CAD $49 per staff member/month')).toBeTruthy();
    expect(screen.getByText('CAD $207/month')).toBeTruthy();
    // Cleared and typed again: the box keeps what is typed, so 5 is five and not fifteen.
    const clinicians = screen.getByLabelText<HTMLInputElement>('Clinicians');
    expect(screen.getByText(/covered in joining order while seats are available/)).toBeTruthy();
    for (const value of ['501', '-1', '1.5', '']) {
      fireEvent.change(clinicians, { target: { value } });
      expect(clinicians.value).toBe(value);
      expect(screen.getByRole('status', { name: 'Estimate before tax' }).textContent).not.toMatch(/CAD/);
    }
    fireEvent.change(clinicians, { target: { value: '' } });
    expect(clinicians.value).toBe('');
    fireEvent.change(clinicians, { target: { value: '5' } });
    expect(clinicians.value).toBe('5');
    expect(screen.getByText('CAD $444/month')).toBeTruthy();
    const staff = screen.getByLabelText<HTMLInputElement>('Office staff');
    fireEvent.change(staff, { target: { value: '' } });
    fireEvent.blur(staff);
    expect(staff.value).toBe('0');
    expect(screen.getByText('CAD $395/month')).toBeTruthy();
  });
  it('estimates office staff seats even when the clinic plan is unavailable', () => {
    offer.prices = { clinic_staff_monthly: monthly(34.25) };
    show(<Pricing />);
    expect(screen.queryByLabelText('Clinicians')).toBeNull();
    expect(screen.getByText('Office staff seats only.')).toBeTruthy();
    const staff = screen.getByLabelText('Office staff');
    fireEvent.change(staff, { target: { value: '3' } });
    const estimate = screen.getByRole('status', { name: 'Estimate before tax' });
    expect(estimate.getAttribute('for')).toBe(staff.id);
    expect(estimate.textContent).toBe('CAD $102.75/month');
    fireEvent.change(staff, { target: { value: '0' } });
    expect(estimate.textContent).not.toContain('CAD');
  });
  it('answers whether a clinic and its front desk can use it, with the price only when it is confirmed', () => {
    offer.prices = { pro_monthly: monthly(79), clinic_monthly: monthly(79), clinic_staff_monthly: monthly(49) };
    show(<FAQ />);
    fireEvent.click(screen.getByRole('button', { name: 'Can our front desk use it?' }));
    const answer = screen.getByText(/It opens a front desk/).textContent;
    expect(answer).toContain('Office staff never see notes, recordings, prescriptions or results');
    expect(answer).toContain('CAD $49 per staff member/month');
    fireEvent.click(screen.getByRole('button', { name: 'Can several clinicians use it in one clinic?' }));
    expect(screen.getByText(/colleagues cannot open it/).textContent).toContain('CAD $79 per clinician/month');
    cleanup();
    offer.prices = {};
    show(<FAQ />);
    expect(screen.getByText(/It opens a front desk/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\$\d/);
  });
  it.each([
    ['Pricing', '/pricing', <Pricing key="pricing" />],
    ['FAQ', '/faq', <FAQ key="faq" />],
    ['Contact', '/contact', <Contact key="contact" />],
  ])('describes %s to a search result and a shared link', async (_name, path, page) => {
    offer.prices = {};
    show(page);
    await waitFor(() => expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toMatch(new RegExp(`${path}$`)));
    const content = (selector: string) => document.querySelector(selector)?.getAttribute('content') ?? '';
    expect(document.title).toMatch(/ — GPTDoc$/);
    expect(content('meta[name="description"]').length).toBeGreaterThan(40);
    expect(content('meta[property="og:title"]')).toBe(document.title);
    expect(content('meta[property="og:image"]')).toMatch(/\/og-image\.png$/);
  });
});
