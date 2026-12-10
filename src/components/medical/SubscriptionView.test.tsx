// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '@/hooks/useLanguage';
import { AccountRoleContext } from '@/lib/accountCapabilities';
import { SubscriptionView } from './SubscriptionView';

const { checkout, status, portal } = vi.hoisted(() => ({ checkout: vi.fn(), status: vi.fn(), portal: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { billing: { status, checkout, portal } } }));
afterEach(() => { cleanup(); window.localStorage.clear(); vi.clearAllMocks(); });

const catalogue = [
  { key: 'pro_monthly', interval: 'month', amount: 79 },
  { key: 'pro_yearly', interval: 'year', amount: 790 },
  { key: 'admin_monthly', interval: 'month', amount: 56 },
  { key: 'admin_yearly', interval: 'year', amount: 560 },
].map(plan => ({ ...plan, currency: 'CAD', features: [] }));

function mount(role: 'doctor' | 'admin_staff', language = 'en') {
  window.localStorage.setItem('gptdoc-lang', language);
  return render(<LanguageProvider><MemoryRouter><AccountRoleContext.Provider value={role}><SubscriptionView /></AccountRoleContext.Provider></MemoryRouter></LanguageProvider>);
}

describe('individual subscription card', () => {
  it.each(['en', 'fr'])('displays the eligible charge date and both staff rates in %s', async lang => {
    status.mockResolvedValue({ data: { plans: catalogue, subscription: { status: 'inactive' }, trialDays: 7, usage: {}, checkoutAvailable: true } });
    mount('admin_staff', lang);
    const fr = lang === 'fr';
    const buttons = await screen.findAllByRole('button', { name: fr ? 'Commencer l’essai gratuit de 7 jours' : 'Start 7-day free trial' });
    expect(buttons).toHaveLength(2);
    expect(screen.getByText(fr ? /Carte requise/ : /Card required/)).toBeTruthy();
    const date = new Date(Date.now() + 7 * 86_400_000).toLocaleDateString(fr ? 'fr-CA' : 'en-CA', { dateStyle: 'long' });
    const charges = screen.getAllByText(fr ? /Si vous commencez aujourd’hui/ : /If you start today/);
    expect(charges.every(el => el.textContent.includes(date))).toBe(true);
    expect(charges[1].textContent).toContain(fr ? '560 $ CAD/an' : 'CAD $560/year');
  });

  it.each([false, true])('shows the trial end and portal actions, scheduled cancellation %s', async canceling => {
    status.mockResolvedValue({ data: { plans: catalogue, trialDays: 0, portalAvailable: true, usage: {},
      subscription: { status: 'trialing', plan_key: 'pro_yearly', trial_end: '2030-06-15T12:00:00Z', cancel_at_period_end: canceling } } });
    portal.mockResolvedValue({ error: { message: 'Synthetic portal stopped' } });
    mount('doctor');
    const summary = await screen.findByText(canceling ? /Free trial — access ends/ : /Free trial — ends/);
    expect(summary.textContent).toContain(new Date('2030-06-15T12:00:00Z').toLocaleDateString('en-CA', { dateStyle: 'long' }));
    if (!canceling) expect(summary.textContent).toContain('CAD $790/year');
    else expect(summary.textContent).not.toMatch(/then CAD/);
    expect(screen.queryByRole('button', { name: /start|subscribe/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Manage billing' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel subscription' }));
    expect(portal).toHaveBeenCalledOnce();
  });
  it.each(['doctor', 'admin_staff'] as const)('offers only the two eligible checkout choices for %s', async role => {
    status.mockResolvedValue({ data: { plans: catalogue, subscription: { status: 'canceled' }, trialDays: 0, usage: {}, checkoutAvailable: true } });
    checkout.mockResolvedValue({ error: { message: 'Synthetic checkout stopped' } });
    mount(role);
    await screen.findByRole('button', { name: 'Subscribe monthly' }, { timeout: 5000 });
    const prefix = role === 'doctor' ? 'pro_' : 'admin_';
    for (const plan of catalogue) {
      const price = screen.queryByText("$" + plan.amount);
      if (!plan.key.startsWith(prefix)) expect(price).toBeNull();
      else {
        expect(await screen.findByText("$" + plan.amount)).toBeTruthy();
        const button = screen.getByRole<HTMLButtonElement>('button', { name: plan.interval === 'month' ? 'Subscribe monthly' : 'Subscribe annually' });
        await waitFor(() => expect(button.disabled).toBe(false), { timeout: 5000 });
        fireEvent.click(button);
        expect(checkout).toHaveBeenLastCalledWith(plan.key);
      }
    }
    expect(checkout).toHaveBeenCalledTimes(2);
  });
});
