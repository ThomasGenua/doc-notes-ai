// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// The view reads the practice's billing jurisdiction through this hook. The
// real hook walks auth → practice_members → practices.country; here it is a
// plain value so these tests pin the CPT-tab isolation without rebuilding that
// fetch chain. Refs #10.
const jurisdictionState = vi.hoisted(() => ({ code: 'US' }));
vi.mock('@/hooks/usePracticeJurisdiction', () => {
  const systems: Record<string, { diagnosisSystem: string; procedureSystem: string }> = {
    US: { diagnosisSystem: 'ICD-10-CM', procedureSystem: 'CPT / HCPCS' },
    CA: { diagnosisSystem: 'ICD-10-CA', procedureSystem: 'Provincial fee schedule' },
    GB: { diagnosisSystem: 'ICD-10', procedureSystem: 'SNOMED CT / OPCS-4' },
  };
  return {
    usePracticeJurisdiction: () => ({
      code: jurisdictionState.code,
      jurisdiction: { code: jurisdictionState.code, ...systems[jurisdictionState.code] },
      loading: false,
    }),
  };
});

import { CodeLookupView } from './CodeLookupView';

beforeEach(() => {
  invoke.mockReset();
  jurisdictionState.code = 'US';
});
afterEach(cleanup);

const search = (term: string) => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: term } });
  fireEvent.click(screen.getByRole('button', { name: /Search/ }));
};

it('labels model-suggested codes and drops malformed rows', async () => {
  invoke.mockResolvedValue({ data: { results: [{ code: 'I10', description: 'Essential hypertension' }, { code: 5 }] }, error: null });
  render(<CodeLookupView />);
  search('hypertension');
  await screen.findByText('Search Results (1)');
  expect(screen.getByText(/AI-suggested codes/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Copy I10' })).toBeTruthy();
});

it('says when nothing matches instead of showing the common list as results', async () => {
  invoke.mockResolvedValue({ data: { results: [] }, error: null });
  render(<CodeLookupView />);
  search('zzzz');
  await screen.findByText(/No ICD-10-CM codes match/);
  expect(screen.queryByText('J06.9')).toBeNull();
});

it('does not carry ICD-10 results into the CPT tab', async () => {
  invoke.mockResolvedValue({ data: { results: [{ code: 'I10', description: 'Essential hypertension' }] }, error: null });
  render(<CodeLookupView />);
  search('hypertension');
  await screen.findByText('Search Results (1)');
  fireEvent.mouseDown(screen.getByRole('tab', { name: /CPT/ }), { button: 0, ctrlKey: false });
  await screen.findByText('Common CPT Codes');
  expect(screen.queryByText('I10')).toBeNull();
});

it('falls back to the common list with a notice when the lookup fails', async () => {
  invoke.mockResolvedValue({ data: null, error: new Error('unavailable') });
  render(<CodeLookupView />);
  search('pneumonia');
  await screen.findByText(/Code search is unavailable/);
  expect(screen.getByText('J18.9')).toBeTruthy();
  expect(screen.queryByText('I10')).toBeNull();
});

it('offers a Canadian practice ICD-10-CA lookup and no CPT tab', () => {
  jurisdictionState.code = 'CA';
  render(<CodeLookupView />);
  // The diagnosis system is labelled ICD-10-CA, not a generic ICD-10 or a US
  // CPT analogue.
  expect(screen.getByText('ICD-10-CA Code Lookup')).toBeTruthy();
  expect(screen.getByRole('tab', { name: /ICD-10-CA/ })).toBeTruthy();
  // No CPT tab, no common CPT list, no "procedure" promise.
  expect(screen.queryByRole('tab', { name: /CPT/ })).toBeNull();
  expect(screen.queryByText('Common CPT Codes')).toBeNull();
  expect(screen.queryByText(/procedure codes/)).toBeNull();
});

it('names ICD-10-CA in the Canadian empty state', async () => {
  jurisdictionState.code = 'CA';
  invoke.mockResolvedValue({ data: { results: [] }, error: null });
  render(<CodeLookupView />);
  search('zzzz');
  await screen.findByText(/No ICD-10-CA codes match/);
});
