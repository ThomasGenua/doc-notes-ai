// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { UsSignedReview } from './UsSignedReview';

const api = vi.hoisted(() => ({ apiGet: vi.fn(), apiPut: vi.fn(), apiPost: vi.fn() }));
vi.mock('@/lib/api/client', () => api);
afterEach(cleanup);

it('leaves suggestions unselected and enables export only for a saved confirmation', async () => {
  const suggestion = { system: 'CPT', code: '99213', quote: 'Reviewed wrist symptoms' };
  api.apiGet.mockResolvedValue({ data: { revision: 0, review: null } });
  api.apiPost.mockResolvedValue({ data: { suggestions: [suggestion] } });
  api.apiPut.mockImplementation((_path, body) => Promise.resolve({ data: { revision: 1, review: body.review } }));
  render(<UsSignedReview noteId="signed-note" consented />);
  fireEvent.change(await screen.findByLabelText('CPT candidates (optional)'), { target: { value: '99213' } });
  fireEvent.click(screen.getByText('Request suggestions'));
  const checkbox = await screen.findByRole('checkbox', { name: 'CPT 99213' }) as HTMLInputElement;
  expect(checkbox.checked).toBe(false);
  expect(screen.getByText(suggestion.quote)).toBeTruthy();
  expect(screen.getByText('Suggestion. The clinician must confirm')).toBeTruthy();
  expect(api.apiPut).not.toHaveBeenCalled();
  const download = screen.getByRole('button', { name: 'Download PDF' }) as HTMLButtonElement;
  expect(download.disabled).toBe(true);
  fireEvent.click(checkbox);
  fireEvent.change(screen.getByLabelText('Date of service'), { target: { value: '2026-02-28' } });
  fireEvent.change(screen.getByLabelText('Place of service'), { target: { value: '11' } });
  fireEvent.change(screen.getByLabelText('Modifiers'), { target: { value: '25' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm selected codes' }));
  await waitFor(() => expect(download.disabled).toBe(false));
  expect(api.apiPut).toHaveBeenCalledWith('/us-billing/notes/signed-note', {
    revision: 0, review: { date: '2026-02-28', pos: '11', codes: [{ ...suggestion, modifiers: ['25'], units: 1 }] },
  });
  fireEvent.change(screen.getByLabelText('Units'), { target: { value: '2' } });
  expect(download.disabled).toBe(true);
});
