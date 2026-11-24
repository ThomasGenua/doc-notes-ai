// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

// Refs #10: the billing screens must refuse to run US rules for a Canadian
// practice on their own — a deep link or the legacy-views flag can still set
// `currentView`, so hiding the sidebar link is not enough. These mount the
// views with a mocked CA jurisdiction and assert the refusal, without
// rebuilding their Supabase fetch surface.

vi.mock('@/lib/api/client', () => ({ api: { from: () => ({}), functions: { invoke: vi.fn() } } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

vi.mock('@/hooks/usePracticeJurisdiction', () => ({
  usePracticeJurisdiction: () => ({
    code: 'CA',
    jurisdiction: {
      code: 'CA',
      label: 'Canada',
      diagnosisSystem: 'ICD-10-CA',
      procedureSystem: 'Provincial fee schedule',
    },
    loading: false,
  }),
}));

import { SuperbillView } from './SuperbillView';
import { ClaimScrubberView } from './ClaimScrubberView';
import { BillingViewNotAvailable } from './BillingViewNotAvailable';

afterEach(cleanup);

it('SuperbillView refuses a Canadian practice instead of showing CPT', () => {
  render(<SuperbillView patients={[]} />);
  expect(screen.getByText(/Superbills isn't available in this practice's jurisdiction/)).toBeTruthy();
  expect(screen.queryByText(/Procedure Codes \(CPT\)/)).toBeNull();
  expect(screen.queryByText(/Diagnosis Codes \(ICD-10-CM\)/)).toBeNull();
  expect(screen.queryByRole('button', { name: /New Superbill/ })).toBeNull();
});

it('ClaimScrubberView refuses a Canadian practice instead of running US rules', () => {
  render(<ClaimScrubberView />);
  expect(screen.getByText(/Claim Scrubber isn't available in this practice's jurisdiction/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Scrub All Pending Claims/ })).toBeNull();
});

it('renders the shared refusal with the reason', () => {
  render(<BillingViewNotAvailable label="Superbills" why="US CPT rules don't apply." />);
  expect(screen.getByText(/Superbills isn't available in this practice's jurisdiction/)).toBeTruthy();
  expect(screen.getByText(/US CPT rules don't apply\./)).toBeTruthy();
});
