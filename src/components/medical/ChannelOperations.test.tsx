// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChannelOperations } from './ChannelOperations';
import type { PartnerOperations } from '@/lib/api/database.types';

const data: PartnerOperations = {
  leads: [{ lead: 'L-DEMO', stage: 'meeting', version: 3, nextContact: '2030-01-12', overdue: false }],
  periods: [
    {
      month: '2025-02',
      currency: 'CAD',
      invoices: 2,
      subscriptions: 1,
      renewals: 1,
      unclassified: 0,
      gross: '10000',
      commission: '1200',
    },
  ],
  settlements: [
    {
      month: '2025-02',
      currency: 'CAD',
      version: 2,
      invoices: 1,
      commission: '800',
      deductions: '30',
      received: '770',
      reference: 'S-PAST',
    },
  ],
};
afterEach(cleanup);
it('saves a lead revision without retaining a next contact on a closed lead', () => {
  const save = vi.fn();
  render(<ChannelOperations data={data} save={save} busy={false} />);
  fireEvent.click(screen.getByText(/Partner leads/));
  fireEvent.click(screen.getByText('L-DEMO'));
  fireEvent.change(screen.getByLabelText('L-DEMO'), { target: { value: 'won' } });
  expect(screen.queryByLabelText('Next contact')).toBeNull();
  fireEvent.click(screen.getByText('Update lead'));
  expect(save).toHaveBeenCalledWith({
    kind: 'lead',
    lead: 'L-DEMO',
    stage: 'won',
    nextContact: null,
    version: 3,
  });
});
it('flags a changed statement and requires confirmation again after a change to the amount', () => {
  const save = vi.fn();
  render(<ChannelOperations data={data} save={save} busy={false} />);
  fireEvent.click(screen.getByText('Reconcile commissions'));
  expect(screen.getByText(/Figures changed since review/)).toBeTruthy();
  const fill = (key: string, value: string) =>
    fireEvent.change(screen.getByLabelText(key), { target: { value } });
  fill('Settlement reference', 'S-ABCD');
  fill('Deductions in cents', '200');
  fill('Payment in cents', '1100');
  const check = screen.getByLabelText('I verified these amounts against the statement.');
  const button = screen.getByText('Save review') as HTMLButtonElement;
  fireEvent.click(check);
  expect(button.disabled).toBe(false);
  fill('Payment in cents', '1000');
  expect(button.disabled).toBe(true);
  fireEvent.click(check);
  fireEvent.click(button);
  expect(save).toHaveBeenCalledWith({
    kind: 'settlement',
    month: '2025-02',
    currency: 'CAD',
    version: 2,
    commission: 1200,
    invoices: 2,
    reference: 'S-ABCD',
    deductions: 200,
    received: 1000,
  });
});
