// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ post: vi.fn(), handoff: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiPost: mocks.post };
});
vi.mock('@/lib/letterHandoff', () => ({ setLetterHandoff: mocks.handoff }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'phys-1' } }) }));
import { ChartLetterHistory } from './ChartLetterHistory';

beforeEach(() => {
  mocks.post.mockReset().mockResolvedValue({ data: { items: [], next: null }, error: null });
  mocks.handoff.mockReset();
});
afterEach(cleanup);

it('starts a letter for this chart without a note, a save, or a send', async () => {
  const onOpenLetter = vi.fn();
  render(<ChartLetterHistory patientId="p-1" onOpenLetter={onOpenLetter} />);
  expect(await screen.findByText(/does not copy a note/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Write a referral for this patient' }));
  expect(mocks.handoff).toHaveBeenCalledWith({ patientId: 'p-1', kind: 'referral_letter' });
  expect(onOpenLetter).toHaveBeenCalledWith('referral_letter');
  fireEvent.click(screen.getByRole('button', { name: 'Write a work or school note for this patient' }));
  expect(mocks.handoff).toHaveBeenCalledWith({ patientId: 'p-1', kind: 'work_note' });
  expect(onOpenLetter).toHaveBeenCalledWith('work_note');
  expect(mocks.post.mock.calls.every((call) => !String(call[0]).includes('/save') && !String(call[0]).includes('start-referral'))).toBe(true);
});

it('does not offer a new letter when the list cannot open one', async () => {
  render(<ChartLetterHistory patientId="p-1" />);
  await screen.findByText(/Saving is not proof of delivery/);
  expect(screen.queryByRole('button', { name: 'Write a referral for this patient' })).toBeNull();
});
