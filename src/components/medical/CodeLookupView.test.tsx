// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { CodeLookupView } from './CodeLookupView';

beforeEach(() => invoke.mockReset());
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
  await screen.findByText(/No ICD-10 codes match/);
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
