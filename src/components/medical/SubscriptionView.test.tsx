// @vitest-environment jsdom
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { LanguageProvider } from '@/hooks/useLanguage';
import type { BillingStatus } from '@/lib/api/client';
import { planStatusStore } from '@/lib/planStatusStore';
import { uiMessage } from '@/lib/uiMessages';

const { status, checkout, portal, confirm, toast } = vi.hoisted(() => ({
  status: vi.fn(), checkout: vi.fn(), portal: vi.fn(), confirm: vi.fn(),
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
// The Office staff card asks which practices this account is a clinician in: none, here.
const { clinicianAccess } = vi.hoisted(() => ({
  clinicianAccess: vi.fn(async () => ({ data: { practices: [], staffSeatsOnSale: false }, error: null })),
}));
vi.mock('@/lib/api/client', () => ({ api: { billing: { status, checkout, portal, confirm }, frontDesk: { clinicianAccess } } }));
vi.mock('sonner', () => ({ toast }));
import { SubscriptionView } from './SubscriptionView';

const FEATURES = ['Unlimited AI clinical notes', 'Priority support', 'A feature added on the server later'];
function billing(over: Partial<BillingStatus> = {}): BillingStatus {
  return {
    // Migration 0115 sets pro_monthly to 7900 cents and deactivates pro_yearly.
    plans: [
      { key: 'pro_monthly', name: 'Professional', amount: 79, currency: 'cad', interval: 'month', monthlyNoteLimit: null, monthlyAudioMinutes: null, features: FEATURES },
    ],
    subscription: { plan_key: null, status: 'inactive', current_period_start: null, current_period_end: null, cancel_at_period_end: false },
    usage: { notesUsed: 0, audioSecondsUsed: 0 },
    checkoutAvailable: true,
    portalAvailable: false,
    access: { level: 'full', reason: 'trial', paymentDueBy: null },
    trial: { noteLimit: 10, notesUsed: 4, notesLeft: 6, endedAt: null, finishUntil: null },
    ...over,
  };
}
const answer = (value: BillingStatus) => status.mockResolvedValue({ data: value, error: null });

let address = '';
function Address() { const location = useLocation(); address = location.pathname + location.search; return null; }
const show = (at = '/app') => rtlRender(
  <LanguageProvider><MemoryRouter initialEntries={[at]}><SubscriptionView /><Address /></MemoryRouter></LanguageProvider>,
);

const assign = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  planStatusStore.clear();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign } });
});
afterEach(cleanup);

describe('the Subscription screen', () => {
  it('shows a trial as a trial: notes used, no card needed, and the plan it leads to', async () => {
    answer(billing());
    show();
    expect(await screen.findByText('Free notes used: 4 of 10')).toBeTruthy();
    expect(screen.getAllByText('Free trial').length).toBe(2);
    expect(screen.getByText('No card is needed. Subscribe at any time to keep documenting after your free notes.')).toBeTruthy();
    expect(screen.getByText('CAD 79')).toBeTruthy();
    expect(screen.getByText('per month')).toBeTruthy();
    // Annual is no longer offered, so there is no year toggle to switch to.
    expect(screen.queryByRole('button', { name: /Yearly/ })).toBeNull();
    // What the server lists is shown, including a line this screen has no translation for.
    expect(screen.getByText('A feature added on the server later')).toBeTruthy();
    // The same answer is what the shell's notice and the scribe read.
    expect(planStatusStore.get().status?.trial?.notesLeft).toBe(6);
  });

  it('opens checkout for the plan on screen', async () => {
    answer(billing());
    checkout.mockResolvedValue({ data: { url: 'https://checkout.stripe.test/pay/cs_1' }, error: null });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Subscribe' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.test/pay/cs_1'));
    expect(checkout).toHaveBeenCalledWith('pro_monthly');
  });

  it('says so, without a dead button, when payment is not set up on the site', async () => {
    answer(billing({ checkoutAvailable: false }));
    show();
    expect(((await screen.findByRole('button', { name: 'Subscribe' })) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Online payment is not set up on this site yet. Contact support to subscribe.')).toBeTruthy();
  });

  it('has the server apply a payment on return from checkout, and clears the address', async () => {
    confirm.mockResolvedValue({ data: { confirmed: true }, error: null });
    answer(billing({
      subscription: { plan_key: 'pro_yearly', status: 'active', current_period_start: '2099-03-04T17:00:00.000Z', current_period_end: '2100-03-04T17:00:00.000Z', cancel_at_period_end: false },
      access: { level: 'full', reason: 'subscription', paymentDueBy: null }, trial: null, portalAvailable: true,
    }));
    show('/app?billing=success&session_id=cs_test_abc');
    expect(await screen.findByText('GPTDoc Professional')).toBeTruthy();
    expect(confirm).toHaveBeenCalledWith('cs_test_abc');
    expect(toast.success).toHaveBeenCalledWith('Payment confirmed. Your plan is active.');
    expect(screen.getByText('Renews March 4, 2100.')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
    await waitFor(() => expect(address).toBe('/app'));
    // Already subscribed: the plan is changed in the portal, not bought again.
    expect(screen.queryByRole('button', { name: 'Subscribe' })).toBeNull();
    portal.mockResolvedValue({ data: { url: 'https://billing.stripe.test/p/cus_1' }, error: null });
    fireEvent.click(screen.getByRole('button', { name: 'Manage plan' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://billing.stripe.test/p/cus_1'));
  });

  it('says so when a payment made a second subscription, and does not call it good news', async () => {
    confirm.mockResolvedValue({ data: { confirmed: true, duplicate: true }, error: null });
    answer(billing());
    show('/app?billing=success&session_id=cs_test_abc');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('there are now two and both will be charged');
    expect(screen.getByRole('link', { name: 'Contact support to have one cancelled.' }).getAttribute('href')).toBe('/contact');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('offers to name a clinic only to an account that is in none, where there is something to buy for one', async () => {
    const plan = { amount: 79, currency: 'cad', interval: 'month' as const, features: [] };
    const clinic = { plan, checkoutAvailable: true, coveredBy: null, practices: [], inClinic: false };
    answer(billing({ clinic }));
    show();
    expect(await screen.findByRole('button', { name: 'Create clinic' })).toBeTruthy();
    for (const other of [{ ...clinic, inClinic: true }, { ...clinic, inClinic: undefined }, { ...clinic, plan: null }]) {
      cleanup();
      answer(billing({ clinic: other }));
      show();
      await screen.findByText('Free notes used: 4 of 10');
      expect(screen.queryByRole('button', { name: 'Create clinic' })).toBeNull();
    }
  });

  it('does not claim a payment it could not confirm', async () => {
    confirm.mockResolvedValue({ data: { confirmed: false }, error: null });
    answer(billing());
    show('/app?billing=success&session_id=cs_test_abc');
    await screen.findByText('Free notes used: 4 of 10');
    expect(toast.success).toHaveBeenCalledWith('Checkout completed. Your plan will update as soon as Stripe confirms it.');
    expect(toast.success).not.toHaveBeenCalledWith('Payment confirmed. Your plan is active.');
  });

  it('says a cancelled checkout created nothing, and opens plainly from the step after setup', async () => {
    answer(billing());
    show('/app?billing=cancelled');
    await screen.findByText('Free notes used: 4 of 10');
    expect(toast.info).toHaveBeenCalledWith('Checkout was cancelled. No subscription was created.');
    expect(confirm).not.toHaveBeenCalled();
    cleanup();
    vi.clearAllMocks();
    answer(billing());
    show('/app?billing=plans');
    await screen.findByText('Free notes used: 4 of 10');
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(address).toBe('/app'));
  });

  it('tells a subscriber whose payment failed how long they have, and one whose plan ended what they keep', async () => {
    answer(billing({
      subscription: { plan_key: 'pro_monthly', status: 'past_due', current_period_start: null, current_period_end: null, cancel_at_period_end: false },
      access: { level: 'full', reason: 'subscription', paymentDueBy: '2099-03-04T17:00:00.000Z' }, trial: null, portalAvailable: true,
    }));
    show();
    expect(await screen.findByText('Your last payment did not go through. Update your billing details by March 4, 2099 to keep documenting.')).toBeTruthy();
    expect(screen.getByText('Payment due')).toBeTruthy();
    cleanup();

    answer(billing({
      subscription: { plan_key: 'pro_monthly', status: 'canceled', current_period_start: null, current_period_end: null, cancel_at_period_end: false },
      access: { level: 'read_only', reason: 'lapsed', paymentDueBy: null }, trial: null, portalAvailable: true,
    }));
    show();
    expect(await screen.findByText('Your subscription is not active. Your records stay available to read. Update billing to keep documenting.')).toBeTruthy();
    expect(screen.getByText('No active plan')).toBeTruthy();
    expect(screen.getByText('Ended')).toBeTruthy();
    // A subscription that ended can be bought again.
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeTruthy();
  });

  it('can be retried when it does not load', async () => {
    status.mockResolvedValueOnce({ data: null, error: { message: 'down' } });
    show();
    expect((await screen.findByRole('alert')).textContent).toContain("We couldn't load your subscription. Try again in a moment.");
    answer(billing());
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Free notes used: 4 of 10');
  });

  it('shows no estimated price or purchase button when the checkout quote is unavailable', async () => {
    answer(billing({ plans: [], checkoutAvailable: false }));
    show();
    expect(await screen.findByText(/Current subscription prices are unavailable/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Subscribe' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('is in the clinician\'s language, plan features and prices included', async () => {
    localStorage.setItem('gptdoc-lang', 'fr');
    answer(billing());
    show();
    expect(await screen.findByText(uiMessage('fr', 'Free notes used: {used} of {limit}', { used: 4, limit: 10 }))).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Abonnement' })).toBeTruthy();
    expect(screen.getByText('Notes cliniques IA illimitées')).toBeTruthy();
    expect(screen.getByText(/^79\s*CAD$/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'S’abonner' })).toBeTruthy();
  });
});
