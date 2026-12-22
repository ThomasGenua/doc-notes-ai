// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Patient } from '@/types/medical';

const h = vi.hoisted(() => ({ latest: vi.fn(), demo: { isDemoMode: false } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'phys-1' } }) }));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => h.demo }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/lib/newNoteDraft', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/newNoteDraft')>()),
  latestNewNoteDraft: h.latest,
}));
import { StartedNoteNotice } from './StartedNoteNotice';

const PATIENTS = [{ id: 'pat-1', firstName: 'Ada', lastName: 'Okoye' }] as Patient[];
const DRAFT = { id: 'draft-1', patientId: 'pat-1', appointmentId: '', chiefComplaint: 'Cough', notes: '', transcript: '', updatedAt: '2026-09-02T15:00:00Z' };

beforeEach(() => { h.latest.mockReset(); h.demo.isDemoMode = false; });
afterEach(cleanup);

it('says that a new note was started and never saved, for whom, and opens it', async () => {
  h.latest.mockResolvedValue({ data: DRAFT, error: null });
  const onOpen = vi.fn();
  render(<StartedNoteNotice patients={PATIENTS} onOpen={onOpen} />);
  const notice = await screen.findByRole('status');
  expect(notice.textContent).toContain('You started a note and did not save it');
  expect(notice.textContent).toContain('For Ada Okoye, last typed 2026-09-02');
  fireEvent.click(screen.getByRole('button', { name: 'Open it' }));
  expect(onOpen).toHaveBeenCalledOnce();
});

it('says when no patient was chosen, or the chart is no longer on the list', async () => {
  h.latest.mockResolvedValue({ data: { ...DRAFT, patientId: 'pat-archived' }, error: null });
  render(<StartedNoteNotice patients={PATIENTS} onOpen={vi.fn()} />);
  expect((await screen.findByRole('status')).textContent).toContain('No patient is chosen.');
});

it('says nothing when there is none, when it cannot be read, or in the demo', async () => {
  for (const answer of [{ data: null, error: null }, { data: null, error: { message: 'offline' } }]) {
    h.latest.mockResolvedValue(answer);
    render(<StartedNoteNotice patients={PATIENTS} onOpen={vi.fn()} />);
    await waitFor(() => expect(h.latest).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
    cleanup();
  }
  h.latest.mockClear();
  h.demo.isDemoMode = true;
  render(<StartedNoteNotice patients={PATIENTS} onOpen={vi.fn()} />);
  expect(h.latest).not.toHaveBeenCalled();
});
