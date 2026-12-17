// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OhipPaymentForm } from './OhipPaymentForm';
import type { OntarioPayment } from '@/lib/api/database.types';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/connectedWorkflows', () => ({ useWorkflowClient: () => ({ run, busy: false, error: '' }) }));
vi.mock('@/hooks/useUiTranslation', () => ({ useUiTranslation: () => (message: string) => message }));
const previous: OntarioPayment['advice'][number] = {
  day: '2026-04-15',
  reference: 'Initial',
  lines: [
    { feeCode: 'A007A', paidCents: 6000, reason: '', status: 'paid' },
    { feeCode: 'K030A', paidCents: 0, reason: 'EX', status: 'rejected' },
  ],
};
const items = [
  { feeCode: 'A007A', feeCents: 6000, services: 2 },
  { feeCode: 'K030A', feeCents: 2000, services: 1 },
];
const change = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const done = vi.fn();
beforeEach(() => {
  done.mockReset();
  run.mockReset().mockResolvedValue({ saved: true });
});
afterEach(cleanup);

function setup() {
  render(
    <OhipPaymentForm
      items={items}
      previous={previous}
      stamp="current"
      today="2026-04-20"
      batchId="original"
      noteId="signed"
      revision
      done={done}
    />,
  );
  fireEvent.click(screen.getByText('Record a revised payment'));
  change(screen.getByLabelText('Report reference'), 'Revised');
  change(screen.getByLabelText('Report date'), '2026-04-18');
  const outcomes = screen.getAllByLabelText('Outcome');
  const amounts = screen.getAllByLabelText('Paid in CAD cents');
  const confirm = screen.getByRole('checkbox') as HTMLInputElement;
  const save = screen.getByRole('button', { name: /Record outcome/ }) as HTMLButtonElement;
  return { outcomes, amounts, confirm, save };
}

it('locks the original rejection, requires a change and sends only the chosen full report', async () => {
  const { outcomes, amounts, confirm, save } = setup();
  expect(outcomes[1].matches(':disabled')).toBe(true);
  expect(amounts[1].matches(':disabled')).toBe(true);
  fireEvent.click(confirm);
  expect(save.disabled).toBe(true);
  change(outcomes[0], 'adjusted');
  expect(confirm.checked).toBe(false);
  change(amounts[0], '5500');
  change(screen.getAllByLabelText('Reason code')[0], 'ad');
  expect(screen.getByText(/Change in payment/).textContent).toContain('-$5.00');
  fireEvent.click(confirm);
  fireEvent.click(save);
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(run).toHaveBeenCalledWith('ohip/payment-report', {
    stamp: 'current',
    batchId: 'original',
    noteId: 'signed',
    confirmed: true,
    reference: 'Revised',
    day: '2026-04-18',
    lines: [{ feeCode: 'A007A', paidCents: 5500, status: 'adjusted', reason: 'AD' }, previous.lines[1]],
  });
});

it('distinguishes a confirmed zero from missing, excessive or malformed cents and rejects out-of-order reports', () => {
  const { outcomes, amounts, confirm, save } = setup();
  change(outcomes[0], 'adjusted');
  change(screen.getAllByLabelText('Reason code')[0], 'AD');
  for (const n of ['', '-1', '1.2', '1000000', '5e2', '  ']) {
    change(amounts[0], n);
    fireEvent.click(confirm);
    expect(confirm.checked).toBe(true);
    expect(save.disabled).toBe(true);
  }
  change(amounts[0], '0');
  fireEvent.click(confirm);
  expect(save.disabled).toBe(false);
  for (const day of ['2026-04-14', '2026-04-21']) {
    change(screen.getByLabelText('Report date'), day);
    expect(confirm.checked).toBe(false);
    fireEvent.click(confirm);
    expect(save.disabled).toBe(true);
  }
  expect(run).not.toHaveBeenCalled();
});
