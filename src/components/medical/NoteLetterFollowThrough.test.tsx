// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ post: vi.fn(), handoff: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: mocks.post }));
vi.mock('@/lib/letterHandoff', () => ({ setLetterHandoff: mocks.handoff }));
import { NoteLetterFollowThrough } from './NoteLetterFollowThrough';

const draft = {
  id: 'draft-1', kind: 'referral_letter', title: 'Linked referral', recipient: 'Dr. Synthetic',
  updated_at: '2026-10-02T15:00:00.000Z',
};
const saved = {
  id: 'letter-1', kind: 'referral_letter', title: 'Saved referral', recipient: 'Dr. Synthetic',
  created_at: '2026-10-02T16:00:00.000Z', referral_id: 'referral-1', referral_sent_at: null,
};

beforeEach(() => {
  mocks.post.mockReset().mockResolvedValue({ data: { drafts: [draft], saved: [saved] }, error: null });
  mocks.handoff.mockReset();
});
afterEach(cleanup);

it('lists the note’s documents without their text and opens them as navigation', async () => {
  const onOpenLetter = vi.fn();
  render(<NoteLetterFollowThrough patientId="p-1" noteId="n-1" onOpenLetter={onOpenLetter} />);
  expect(await screen.findByText(/Linked referral/)).toBeTruthy();
  expect(screen.getByText(/Saved referral/)).toBeTruthy();
  expect(screen.getByText(/Not sent/)).toBeTruthy();
  expect(screen.queryByText('No letter has been started from this note.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open draft' }));
  expect(mocks.handoff).toHaveBeenCalledWith({ patientId: 'p-1', kind: 'referral_letter', draftId: 'draft-1' });
  expect(onOpenLetter).toHaveBeenCalledWith('referral_letter');
  fireEvent.click(screen.getByRole('button', { name: 'Open saved copy' }));
  expect(mocks.handoff).toHaveBeenCalledWith({ patientId: 'p-1', kind: 'referral_letter', letterId: 'letter-1' });
});

it('does not treat a failed or text-bearing read as an empty list', async () => {
  mocks.post.mockResolvedValueOnce({ data: null, error: { message: 'no' } });
  const view = render(<NoteLetterFollowThrough patientId="p-1" noteId="n-1" />);
  expect((await screen.findByRole('alert')).textContent).toContain('Do not treat that as none');
  expect(screen.queryByText('No letter has been started from this note.')).toBeNull();
  mocks.post.mockResolvedValueOnce({
    data: { drafts: [{ ...draft, text: 'Private letter body' }], saved: [] },
    error: null,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh documents from this note' }));
  await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
  expect((await screen.findByRole('alert')).textContent).toContain('Do not treat that as none');
  expect(screen.queryByText('Private letter body')).toBeNull();
  expect(screen.queryByText(/Linked referral/)).toBeNull();
  view.unmount();
});
