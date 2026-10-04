// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => ({
  owner: 'physician-a',
  rows: [] as Array<Record<string, string | null>>,
  error: false,
  ranges: [] as Array<[number, number]>,
  owners: [] as string[],
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.owner } }) }));
vi.mock('@/hooks/useUiTranslation', () => ({
  useUiTranslation: () => (message: string, params?: Record<string, string | number>) =>
    Object.entries(params ?? {}).reduce((text, [key, value]) => text.replace(`{${key}}`, String(value)), message),
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      let start = 0;
      let end = 99;
      const query = {
        select: () => query,
        eq: (column: string, value: string) => { if (column === 'physician_id') state.owners.push(value); return query; },
        order: () => query,
        range: (from: number, to: number) => { start = from; end = to; state.ranges.push([from, to]); return query; },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({
          data: state.rows.slice(start, end + 1),
          error: state.error ? { message: 'Read failed' } : null,
        })),
      };
      return query;
    },
  },
}));

import { ReferralAttention } from './ReferralAttention';

function referral(id: number, overrides: Record<string, string | null> = {}) {
  return {
    id: `ref-${id}`,
    patient_id: `patient-${id}`,
    patient_name: `Patient ${id}`,
    specialist_name: 'Synthetic Specialist',
    status: 'pending',
    urgency: 'routine',
    created_at: '2000-01-01T00:00:00.000Z',
    sent_at: null,
    report_received_at: null,
    acknowledged_at: null,
    provider_confirmed_at: null,
    ...overrides,
  };
}

beforeEach(() => {
  state.owner = 'physician-a';
  state.rows = [];
  state.error = false;
  state.ranges = [];
  state.owners = [];
});
afterEach(cleanup);

describe('referral follow-up attention', () => {
  it('shows clinician-readable loop states instead of internal stage keys', async () => {
    state.rows = [
      referral(1, { sent_at: '2000-01-01T00:00:00.000Z' }),
      referral(2, { report_received_at: '2000-01-01T00:00:00.000Z' }),
    ];
    render(<ReferralAttention />);
    expect(await screen.findByText(/Referral follow-up overdue for \d+ days/)).toBeTruthy();
    expect(screen.getByText(/Report unread for \d+ days/)).toBeTruthy();
    expect(screen.queryByText('awaiting-report')).toBeNull();
    expect(screen.queryByText('awaiting-review')).toBeNull();
  });

  it('does not report an empty queue after a read failure, and can retry', async () => {
    state.error = true;
    render(<ReferralAttention />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('No outstanding referral follow-up.')).toBeNull();
    state.error = false;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh referral follow-up' }));
    expect(await screen.findByText('No outstanding referral follow-up.')).toBeTruthy();
  });

  it('loads referrals in stable bounded pages and exposes truncation before claiming the list is complete', async () => {
    state.rows = Array.from({ length: 101 }, (_, index) => referral(index));
    render(<ReferralAttention />);
    expect(await screen.findByText('More referrals remain to be checked. This list may be incomplete.')).toBeTruthy();
    expect(screen.getByText(/Patient 99/)).toBeTruthy();
    expect(screen.queryByText(/Patient 100/)).toBeNull();
    expect(state.ranges.every(([from, to]) => to - from < 100)).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Load more referrals' }));
    await waitFor(() => expect(screen.getByText(/Patient 100/)).toBeTruthy());
    expect(screen.queryByText('More referrals remain to be checked. This list may be incomplete.')).toBeNull();
  });

  it('uses the physician filter and reports an actually empty list as empty', async () => {
    state.rows = [referral(1, { created_at: new Date().toISOString() })];
    render(<ReferralAttention />);
    expect(await screen.findByText('No outstanding referral follow-up.')).toBeTruthy();
    expect(state.owners).toEqual(['physician-a']);
  });
});
