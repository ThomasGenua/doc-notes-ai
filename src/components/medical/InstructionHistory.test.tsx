// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: mocks.post }));
import { InstructionHistory } from './InstructionEditor';

const version = (n: number) => ({ id: `v${n}`, content_version: n, source_text: `Synthetic original ${n}`, translated_text: `Texto ficticio ${n}`,
  change_reason: n === 1 ? 'translation_or_creation' : 'Synthetic correction', occurred_at: '2026-01-01T12:00:00.000Z', language: 'es' });

afterEach(() => { cleanup(); mocks.post.mockReset(); });

// The row's content hash changes when a revision is saved. The panel used to be
// remounted on that hash, which closed it under the clinician and discarded the
// reply that had already arrived in the E2E suite (e2e/bilingual-instructions).
it('keeps the version list open and shows the refreshed versions when the row revision changes mid-request', async () => {
  const pending: Array<(value: unknown) => void> = [];
  mocks.post.mockImplementation(() => new Promise(resolve => { pending.push(resolve); }));
  const view = render(<InstructionHistory id="row-1" revision="hash-1" />);
  fireEvent.click(screen.getByText('Version history'));
  await waitFor(() => expect(pending.length).toBeGreaterThanOrEqual(1));
  view.rerender(<InstructionHistory id="row-1" revision="hash-2" />);
  await waitFor(() => expect(pending.length).toBeGreaterThanOrEqual(2));
  // Every reply carries the new revision, as the server sends after a saved edit.
  for (const resolve of pending) resolve({ data: { hasMore: false, rows: [version(3), version(2), version(1)] }, error: null });
  await screen.findByText(/Version 3/);
  expect(view.container.querySelector('details')!.open).toBe(true);
});

it('does not ask for history while the panel is closed, and asks once opened', async () => {
  mocks.post.mockResolvedValue({ data: { hasMore: false, rows: [version(1)] }, error: null });
  const view = render(<InstructionHistory id="row-2" revision="hash-a" />);
  view.rerender(<InstructionHistory id="row-2" revision="hash-b" />);
  expect(mocks.post).not.toHaveBeenCalled();
  const details = view.container.querySelector('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/instructions/history', { id: 'row-2' }));
});
