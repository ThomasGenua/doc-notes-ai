// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkedReferral } from './LinkedReferral';

const mocks = vi.hoisted(() => ({ apiPost: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: mocks.apiPost }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: mocks.from } }));
vi.mock('@/hooks/useUiTranslation', () => ({ useUiTranslation: () => (message: string) => message }));

const referral = {
  id: 'referral-a', status: 'pending', specialist_name: 'Synthetic Specialist',
  sent_at: null, report_received_at: null, report_summary: null,
  acknowledged_at: null, provider_confirmed_at: null, recipient_confirmed_at: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.from.mockImplementation(() => {
    const query = { select: vi.fn(), eq: vi.fn(), order: vi.fn(), limit: vi.fn() };
    query.select.mockReturnValue(query); query.eq.mockReturnValue(query); query.order.mockReturnValue(query);
    query.limit.mockReturnValue(Promise.resolve({ data: [] }));
    return query;
  });
});
afterEach(cleanup);

describe('linked referral loading', () => {
  it('does not refetch when the chart supplies a new update callback', async () => {
    mocks.apiPost.mockResolvedValue({ data: { referral, events: [] } });
    const firstCallback = vi.fn();
    const view = render(<LinkedReferral patientId="patient-a" letterId="letter-a" onUpdated={firstCallback} />);
    await waitFor(() => expect(firstCallback).toHaveBeenCalledOnce());
    view.rerender(<LinkedReferral patientId="patient-a" letterId="letter-a" onUpdated={vi.fn()} />);
    await act(async () => {});
    // The referral's exception panel reads through the same client; count only the referral's own load.
    const referralLoads = mocks.apiPost.mock.calls.filter(([path]) => path === '/clinical/letters/referral-for-letter');
    expect(referralLoads).toHaveLength(1);
    expect(screen.getByText(/Synthetic Specialist/)).toBeTruthy();
  });

  it('ignores a delayed referral response after switching charts', async () => {
    let resolveFirst!: (value: unknown) => void;
    mocks.apiPost.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
      .mockResolvedValueOnce({ data: { referral: null, events: [] } });
    const oldCallback = vi.fn();
    const newCallback = vi.fn();
    const view = render(<LinkedReferral patientId="patient-a" letterId="letter-a" onUpdated={oldCallback} />);
    view.rerender(<LinkedReferral patientId="patient-b" letterId="letter-b" onUpdated={newCallback} />);
    await act(async () => { resolveFirst({ data: { referral, events: [] } }); });
    expect(screen.queryByText(/Synthetic Specialist/)).toBeNull();
    expect(oldCallback).not.toHaveBeenCalled();
    expect(newCallback).not.toHaveBeenCalled();
    expect(mocks.apiPost).toHaveBeenCalledTimes(2);
  });
});
