// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
const invoke = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }));
import { DrugInteractionView } from './DrugInteractionView';
afterEach(() => { cleanup(); invoke.mockReset(); });
it('shows matches first and fetches details only when the product is selected', async () => {
  invoke.mockResolvedValueOnce({ data: { query: 'Test', sourceUrl: 'https://health-products.canada.ca/dpd-bdpp/', products: [{ drugCode: 1, brandName: 'Test product', company: 'Test company', ingredients: [], statuses: [], routes: [], detailsLoaded: false }] }, error: null });
  render(<DrugInteractionView />);
  fireEvent.change(screen.getByLabelText('Drug information'), { target: { value: 'Test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search Canada' }));
  expect(await screen.findByText('Test product')).toBeTruthy();
  expect(invoke).toHaveBeenCalledOnce();
  expect(screen.queryByText('Not listed')).toBeNull();
  invoke.mockResolvedValueOnce({ data: { detailsLoaded: true, ingredients: [{ name: 'Test ingredient' }], statuses: ['Marketed'], routes: ['Oral'] }, error: null });
  fireEvent.click(screen.getByRole('button', { name: 'Load ingredients, status and route' }));
  expect(await screen.findByText('Test ingredient')).toBeTruthy();
  expect(invoke).toHaveBeenLastCalledWith('health-canada-drug-search', { body: { drugCode: 1 } });
});
it('stops loading and gives an inline error when search fails', async () => {
  invoke.mockRejectedValue(new Error('offline'));
  render(<DrugInteractionView />);
  fireEvent.change(screen.getByLabelText('Drug information'), { target: { value: 'Test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search Canada' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
});
