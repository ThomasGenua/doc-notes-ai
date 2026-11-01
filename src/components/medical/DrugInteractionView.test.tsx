// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DrugInteractionView } from './DrugInteractionView';
const api = vi.hoisted(() => ({ invoke: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { functions: { invoke: api.invoke } }, apiPost: api.post }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
it('shows matches before details and only fetches details on request', async () => {
  api.invoke.mockResolvedValue({ data: { query: 'Synthetic', sourceUrl: 'https://health-products.canada.ca/dpd-bdpp/',
    products: [{ drugCode: 1, brandName: 'Synthetic product', ingredients: [], statuses: [], routes: [], detailsLoaded: false }] }, error: null });
  api.post.mockResolvedValue({ data: { drugCode: 1, detailsLoaded: true, ingredients: [{ name: 'Synthetic ingredient' }], statuses: [], routes: [] }, error: null });
  render(<DrugInteractionView />);
  fireEvent.change(screen.getByLabelText('Drug information'), { target: { value: 'Synthetic' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search Canada' }));
  expect(await screen.findByText('Synthetic product')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Load product details' }));
  expect(await screen.findByText('Synthetic ingredient')).toBeTruthy();
  expect(api.post).toHaveBeenCalledWith('/clinical/health-canada-drugs/details', { drugCode: 1 });
});
it('shows upstream errors instead of an empty results claim', async () => {
  api.invoke.mockResolvedValue({ error: { message: 'Directory unavailable' }, data: null });
  render(<DrugInteractionView />);
  fireEvent.change(screen.getByLabelText('Drug information'), { target: { value: 'Synthetic' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search Canada' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Directory unavailable');
  expect(screen.queryByText(/No matching Health Canada/)).toBeNull();
});
