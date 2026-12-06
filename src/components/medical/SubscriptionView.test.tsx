// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AccountRoleContext } from '@/lib/accountCapabilities';
import { SubscriptionView } from './SubscriptionView';

const { checkout, status } = vi.hoisted(() => ({ checkout: vi.fn(), status: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { billing: { status, checkout } } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const catalogue = [
  { key: 'pro_monthly', interval: 'month', amount: 79 },
  { key: 'pro_yearly', interval: 'year', amount: 790 },
  { key: 'admin_monthly', interval: 'month', amount: 56 },
  { key: 'admin_yearly', interval: 'year', amount: 560 },
].map(plan => ({ ...plan, currency: 'CAD', features: [] }));

describe('individual subscription card', () => {
  it.each(['doctor', 'admin_staff'] as const)('offers only the two eligible checkout choices for %s', async role => {
    status.mockResolvedValue({ data: { plans: catalogue, subscription: { status: 'inactive' }, usage: {}, checkoutAvailable: true } });
    checkout.mockResolvedValue({ error: { message: 'Synthetic checkout stopped' } });
    render(<MemoryRouter><AccountRoleContext.Provider value={role}><SubscriptionView /></AccountRoleContext.Provider></MemoryRouter>);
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
