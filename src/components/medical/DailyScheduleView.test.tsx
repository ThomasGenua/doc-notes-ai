// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * The schedule is where a clinic day moves: check in, start, complete. What
 * these tests hold is that a refused write is SAID — with the reason — instead
 * of being logged to the console, that "Upcoming" means a visit still ahead,
 * and that starting an encounter never marks a patient as being seen when
 * nothing opened.
 */

type Row = Record<string, unknown>;

let rows: Row[] = [];
let noteRows: Row[] = [];
let noteError: { message: string } | null = null;
const selects: Array<{ table: string; columns: string | null }> = [];
const updates: Array<{ id: unknown; values: Row }> = [];
let updateError: { code?: string; status?: number; message: string } | null = null;
let fetches = 0;

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: (columns?: string) => {
          selects.push({ table, columns: columns ?? null });
          return chain;
        },
        then: (resolve: (value: unknown) => unknown) => {
          fetches += 1;
          if (table === 'patient_notes') {
            return resolve(noteError ? { data: null, error: noteError } : { data: noteRows, error: null });
          }
          // The booking dialog reads history and whether a note is filed.
          // Those are not the day's visits, and an empty answer leaves it open.
          if (table === 'appointment_events' || table === 'encounter_recordings') {
            return resolve({ data: [], error: null });
          }
          return resolve({ data: rows, error: null });
        },
      };
      for (const method of ['eq', 'gte', 'lt', 'neq', 'order', 'in', 'limit']) chain[method] = () => chain;
      chain.update = (values: Row) => ({
        eq: async (_column: string, id: unknown) => {
          updates.push({ id, values });
          return { error: updateError };
        },
      });
      return chain;
    },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: () => undefined,
  },
}));

const toasts: Array<{ title?: string; description?: string; variant?: string }> = [];
// One function, not a fresh one per render: the schedule reloads whenever
// `toast` changes identity, and a new one each render never stops reloading.
const { TOAST_API } = vi.hoisted(() => ({ TOAST_API: { toast: undefined as unknown as (t: unknown) => void } }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => TOAST_API }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const { USER } = vi.hoisted(() => ({ USER: { id: 'phys-1' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: USER }) }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: vi.fn() }) }));

TOAST_API.toast = (t) => void toasts.push(t as (typeof toasts)[number]);
const { DailyScheduleView } = await import('./DailyScheduleView');

// 11:00 in Toronto, so slots before it have passed and slots after are ahead.
const NOW = new Date('2026-09-29T15:00:00Z');

function visit(id: string, name: string, hhmm: string, status: string, extra: Row = {}): Row {
  const [h, m] = hhmm.split(':').map(Number);
  // Toronto is UTC-4 on this date.
  const scheduled = new Date(Date.UTC(2026, 8, 29, h! + 4, m!));
  return {
    id,
    patient_id: `pat-${id}`,
    patient_name: name,
    appointment_type: 'follow-up',
    scheduled_at: scheduled.toISOString(),
    duration_minutes: 30,
    status,
    check_in_status: null,
    checked_in_at: null,
    last_event_reason: null,
    notes: null,
    overlap_override: false,
    created_at: '2026-09-01T12:00:00Z',
    updated_at: '2026-09-01T12:00:00Z',
    ...extra,
  };
}

const PATIENTS = [
  { id: 'pat-a', firstName: 'Ana', lastName: 'First' },
  { id: 'pat-b', firstName: 'Bo', lastName: 'Second' },
] as never;

function renderView(props: Record<string, unknown> = {}) {
  return render(<DailyScheduleView patients={PATIENTS} {...props} />);
}

/** The number on a stat tile; the label also appears as a badge on late rows. */
const tile = (label: string) =>
  screen.getAllByText(label).find((el) => el.tagName === 'P')!.parentElement!.querySelector('p.text-2xl')!.textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  rows = [];
  noteRows = [];
  noteError = null;
  selects.length = 0;
  updates.length = 0;
  toasts.length = 0;
  updateError = null;
  fetches = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a refused write is said, with the reason', () => {
  it('says an overlap is an overlap when a check-in is refused for one', async () => {
    rows = [visit('a', 'Ana First', '11:30', 'scheduled')];
    updateError = { code: '23P01', status: 409, message: 'That time overlaps another active appointment' };
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: /Check In/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirm Check-In/ }));
    await waitFor(() => expect(toasts.length).toBe(1));
    expect(toasts[0]).toMatchObject({ variant: 'destructive', description: 'This time overlaps another appointment' });
  });

  it('says a status change is not allowed, and refreshes the day', async () => {
    rows = [visit('a', 'Ana First', '11:30', 'checked-in')];
    updateError = { code: '23514', status: 400, message: 'That value is not allowed' };
    renderView();
    await screen.findByText('Ana First');
    const before = fetches;
    fireEvent.click(await screen.findByRole('button', { name: /In Room/ }));
    await waitFor(() => expect(toasts.length).toBe(1));
    expect(toasts[0]!.description).toMatch(/not allowed for a visit in this status/);
    await waitFor(() => expect(fetches).toBeGreaterThan(before));
  });

  it('falls back to a plain failure for anything else', async () => {
    rows = [visit('a', 'Ana First', '11:30', 'checked-in')];
    updateError = { status: 500, message: 'boom' };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: /In Room/ }));
    await waitFor(() => expect(toasts.length).toBe(1));
    expect(toasts[0]!.description).toBe('Could not change the appointment status.');
  });

  it('never announces a status change that was refused', async () => {
    rows = [visit('a', 'Ana First', '11:30', 'checked-in')];
    updateError = { code: '23514', status: 400, message: 'That value is not allowed' };
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: /In Room/ }));
    await waitFor(() => expect(toasts.length).toBe(1));
    expect(toasts.some((t) => t.title === 'Status Updated')).toBe(false);
  });

  it('writes only the check-in note the front desk typed, not the copy it loaded', async () => {
    rows = [visit('a', 'Ana First', '11:30', 'scheduled', { notes: 'Loaded earlier' })];
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: /Check In/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirm Check-In/ }));
    await waitFor(() => expect(updates.length).toBe(1));
    expect(updates[0]!.values).not.toHaveProperty('notes');
    expect(updates[0]!.values).toMatchObject({ status: 'checked-in', last_event_reason: 'Checked in' });
  });
});

describe('counting the day', () => {
  it('counts only visits still ahead as upcoming, and shows the rest as not checked in', async () => {
    rows = [
      visit('a', 'Past One', '09:00', 'scheduled'),
      visit('b', 'Past Two', '10:00', 'confirmed'),
      visit('c', 'Ahead One', '13:00', 'scheduled'),
      visit('d', 'Here Now', '10:30', 'checked-in'),
    ];
    renderView();
    await screen.findByText('Ahead One');
    expect(tile('Upcoming')).toBe('1');
    expect(tile('Not checked in')).toBe('2');
    expect(tile('Checked In')).toBe('1');
    // Each late visit says so on its own row.
    expect(screen.getAllByText('Not checked in')).toHaveLength(3);
  });

  it('shows no not-checked-in tile when everyone who should have arrived has', async () => {
    rows = [visit('c', 'Ahead One', '13:00', 'scheduled')];
    renderView();
    await screen.findByText('Ahead One');
    expect(screen.queryByText('Not checked in')).toBeNull();
    expect(tile('Upcoming')).toBe('1');
  });

  it('moves a visit from upcoming to not checked in as the minute passes its start', async () => {
    const intervals: Array<() => void> = [];
    const realSetInterval = window.setInterval.bind(window);
    vi.spyOn(window, 'setInterval').mockImplementation(((handler: () => void, ms?: number) => {
      if (ms === 60_000) {
        intervals.push(handler);
        return 0;
      }
      return realSetInterval(handler, ms);
    }) as typeof window.setInterval);

    rows = [visit('c', 'Soon', '11:30', 'scheduled')];
    renderView();
    await screen.findByText('Soon');
    expect(tile('Upcoming')).toBe('1');
    expect(screen.queryByText('Not checked in')).toBeNull();

    act(() => {
      vi.setSystemTime(new Date(NOW.getTime() + 45 * 60_000));
      for (const tick of intervals) tick();
    });
    await waitFor(() => expect(tile('Not checked in')).toBe('1'));
    expect(tile('Upcoming')).toBe('0');
  });
});

describe('recording a no-show', () => {
  it('is offered for a booked visit whose start has passed, and asks first', async () => {
    rows = [
      visit('a', 'Past One', '09:00', 'scheduled'),
      visit('c', 'Ahead One', '13:00', 'scheduled'),
      visit('d', 'Here Now', '10:30', 'checked-in'),
    ];
    renderView();
    await screen.findByText('Past One');
    const noShow = screen.getAllByRole('button', { name: 'No Show' });
    expect(noShow).toHaveLength(1);

    fireEvent.click(noShow[0]!);
    expect(updates).toHaveLength(0);
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/marked as a no-show/)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep appointment' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(updates).toHaveLength(0);
  });

  it('writes the no-show once it is confirmed', async () => {
    rows = [visit('a', 'Past One', '09:00', 'scheduled')];
    renderView();
    await screen.findByText('Past One');
    fireEvent.click(screen.getByRole('button', { name: 'No Show' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Record no-show' }));
    await waitFor(() => expect(updates).toHaveLength(1));
    expect(updates[0]).toMatchObject({ id: 'a', values: { status: 'no-show', last_event_reason: 'No show' } });
  });
});

describe('starting an encounter', () => {
  it('does not mark the patient as being seen when their chart is not in the loaded list', async () => {
    rows = [visit('a', 'Ana First', '10:30', 'checked-in', { patient_id: 'archived-patient' })];
    const onStartEncounter = vi.fn();
    renderView({ onStartEncounter });
    fireEvent.click(await screen.findByRole('button', { name: /Start Encounter/ }));
    await waitFor(() => expect(toasts.length).toBe(1));
    expect(updates).toHaveLength(0);
    expect(onStartEncounter).not.toHaveBeenCalled();
    expect(toasts[0]!.description).toMatch(/not in your active patient list/);
  });

  it('marks the visit with-provider and opens the encounter when the chart is loaded', async () => {
    rows = [visit('a', 'Ana First', '10:30', 'checked-in', { patient_id: 'pat-a' })];
    const onStartEncounter = vi.fn();
    renderView({ onStartEncounter });
    fireEvent.click(await screen.findByRole('button', { name: /Start Encounter/ }));
    await waitFor(() => expect(onStartEncounter).toHaveBeenCalledTimes(1));
    expect(updates[0]).toMatchObject({ id: 'a', values: { status: 'with-provider' } });
  });

  it('opens the chart for a booked visit without checking in, starting it, or opening the booking dialog', async () => {
    rows = [
      visit('booked', 'Ana First', '11:30', 'scheduled', { patient_id: 'pat-a' }),
      visit('unlinked', 'No Chart', '12:00', 'confirmed', { patient_id: null }),
    ];
    const onOpenPatient = vi.fn();
    const onStartEncounter = vi.fn();
    renderView({ onOpenPatient, onStartEncounter });
    await screen.findByText('Ana First');
    const booked = screen.getByText('Ana First').closest('div.rounded-lg') as HTMLElement;
    fireEvent.click(within(booked).getByRole('button', { name: 'Open the chart' }));
    expect(onOpenPatient).toHaveBeenCalledTimes(1);
    expect(onOpenPatient).toHaveBeenCalledWith('pat-a');
    expect(onStartEncounter).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
    expect(screen.queryByText('Manage Appointment')).toBeNull();
    const unlinked = screen.getByText('No Chart').closest('div.rounded-lg') as HTMLElement;
    expect(within(unlinked).queryByRole('button', { name: 'Open the chart' })).toBeNull();
    fireEvent.click(within(booked).getByRole('button', { name: 'Ana First' }));
    expect(onOpenPatient).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Manage Appointment')).toBeTruthy();
  });

  it('opens the note filed for a visit without changing the visit or showing the note', async () => {
    rows = [
      visit('signed', 'Signed Visit', '11:00', 'completed', { documenting_note_id: 'n-signed', patient_id: 'pat-a' }),
      visit('draft', 'Draft Visit', '11:30', 'completed', { documenting_note_id: 'n-draft', patient_id: 'pat-b' }),
      visit('empty', 'Empty Visit', '13:00', 'completed'),
      visit('later', 'Later Visit', '14:00', 'scheduled'),
    ];
    noteRows = [
      { id: 'n-signed', status: 'approved', signed_at: '2026-09-29T15:10:00Z', chief_complaint: 'Private chest tightness', notes: 'Plan: secret plan' },
      { id: 'n-draft', status: 'draft', signed_at: null, chief_complaint: 'Private wheeze', notes: 'Plan: hidden plan' },
    ];
    const onOpenNote = vi.fn();
    const onStartEncounter = vi.fn();
    renderView({ onOpenNote, onStartEncounter });
    await screen.findByText('Signed Visit');
    const lookup = selects.find((query) => query.table === 'patient_notes');
    expect(lookup).toMatchObject({ columns: 'id, status, signed_at' });
    expect(screen.queryByText('Private chest tightness')).toBeNull();
    expect(screen.queryByText('secret plan')).toBeNull();
    expect(screen.queryByText('Private wheeze')).toBeNull();
    expect(screen.queryByText('hidden plan')).toBeNull();
    const signed = screen.getByText('Signed Visit').closest('div.rounded-lg') as HTMLElement;
    expect(signed.textContent).not.toContain('Note still needs signing');
    fireEvent.click(within(signed).getByRole('button', { name: 'Open the note' }));
    expect(onOpenNote).toHaveBeenCalledWith('n-signed');
    expect(onStartEncounter).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
    const draft = screen.getByText('Draft Visit').closest('div.rounded-lg') as HTMLElement;
    expect(draft.textContent).toContain('Note still needs signing');
    fireEvent.click(within(draft).getByRole('button', { name: 'Open the note' }));
    expect(onOpenNote).toHaveBeenCalledWith('n-draft');
    expect(screen.getByText('Empty Visit').closest('div.rounded-lg')!.textContent).toContain('No note saved for this visit');
    expect(screen.getByText('Later Visit').closest('div.rounded-lg')!.textContent).not.toContain('No note saved');
  });

  it('starts a letter from the signed note without changing the visit or copying its text onto the day', async () => {
    rows = [
      visit('signed', 'Signed Visit', '11:00', 'completed', { documenting_note_id: 'n-signed', patient_id: 'pat-a' }),
      visit('draft', 'Draft Visit', '11:30', 'with-provider', { documenting_note_id: 'n-draft', patient_id: 'pat-b' }),
    ];
    noteRows = [
      { id: 'n-signed', status: 'approved', signed_at: '2026-09-29T15:10:00Z', chief_complaint: 'Private chest tightness', notes: 'Plan: secret plan' },
      { id: 'n-draft', status: 'draft', signed_at: null, chief_complaint: 'Private wheeze', notes: 'Plan: hidden plan' },
    ];
    const onStartLetter = vi.fn();
    renderView({ onStartLetter });
    await screen.findByText('Signed Visit');
    expect(screen.queryByText('Private chest tightness')).toBeNull();
    expect(screen.queryByText('secret plan')).toBeNull();
    const signed = screen.getByText('Signed Visit').closest('div.rounded-lg') as HTMLElement;
    fireEvent.click(within(signed).getByRole('button', { name: 'Prepare referral letter' }));
    expect(onStartLetter).toHaveBeenCalledWith('referral_letter', 'pat-a', 'n-signed');
    fireEvent.click(within(signed).getByRole('button', { name: 'Prepare work or school note' }));
    expect(onStartLetter).toHaveBeenCalledWith('work_note', 'pat-a', 'n-signed');
    expect(updates).toHaveLength(0);
    const draft = screen.getByText('Draft Visit').closest('div.rounded-lg') as HTMLElement;
    expect(within(draft).queryByRole('button', { name: 'Prepare referral letter' })).toBeNull();
    expect(within(draft).queryByRole('button', { name: 'Prepare work or school note' })).toBeNull();
  });

  it('does not treat a failed note check as no note', async () => {
    rows = [
      visit('signed', 'Signed Visit', '11:00', 'completed', { documenting_note_id: 'n-signed' }),
      visit('empty', 'Empty Visit', '13:00', 'completed'),
    ];
    noteError = { message: 'unavailable' };
    renderView({ onOpenNote: vi.fn() });
    await screen.findByText('Signed Visit');
    expect(screen.getByRole('alert').textContent).toContain('Do not treat that as none');
    const signed = screen.getByText('Signed Visit').closest('div.rounded-lg') as HTMLElement;
    expect(signed.textContent).not.toContain('No note saved');
    expect(within(signed).queryByRole('button', { name: 'Open the note' })).toBeNull();
    expect(screen.getByText('Empty Visit').closest('div.rounded-lg')!.textContent).toContain('No note saved for this visit');
  });

  it('does not open the encounter when the write that starts it is refused', async () => {
    rows = [visit('a', 'Ana First', '10:30', 'checked-in', { patient_id: 'pat-a' })];
    updateError = { code: '23514', status: 400, message: 'That value is not allowed' };
    const onStartEncounter = vi.fn();
    renderView({ onStartEncounter });
    fireEvent.click(await screen.findByRole('button', { name: /Start Encounter/ }));
    await waitFor(() => expect(toasts.length).toBe(1));
    expect(onStartEncounter).not.toHaveBeenCalled();
  });
});

describe('a virtual visit', () => {
  it('opens a video visit’s call in a new tab, and only an https link', async () => {
    rows = [
      visit('a', 'Ana First', '11:30', 'checked-in', { appointment_type: 'telehealth', call_link: 'https://zoom.us/j/123?pwd=abc' }),
      visit('b', 'Bo Second', '12:00', 'scheduled', { appointment_type: 'telehealth', call_link: 'javascript:alert(1)' }),
      visit('c', 'Cy Third', '12:30', 'completed', { appointment_type: 'telehealth', call_link: 'https://zoom.us/j/456' }),
    ];
    renderView();
    const join = await screen.findByRole('link', { name: 'Join call with Ana First' });
    expect(join.getAttribute('href')).toBe('https://zoom.us/j/123?pwd=abc');
    expect(join.getAttribute('target')).toBe('_blank');
    expect(join.getAttribute('rel')).toBe('noopener noreferrer');
    await screen.findByText('Cy Third');
    // A link that is not https is never offered; nor is a call for a finished visit.
    expect(screen.getAllByRole('link', { name: /Join call/ })).toHaveLength(1);
    expect(screen.getAllByText('Video visit')).toHaveLength(3);
  });

  it('names a phone visit, which has no link to open', async () => {
    rows = [visit('a', 'Ana First', '11:30', 'checked-in', { appointment_type: 'phone', call_link: 'https://zoom.us/j/123' })];
    renderView();
    await screen.findByText('Phone visit');
    expect(screen.queryByRole('link', { name: /Join call/ })).toBeNull();
  });
});

describe('every visit of the day is drawn', () => {
  it('puts a visit between half hours in its row, and stretches the day for an early or late one', async () => {
    rows = [
      visit('a', 'Quarter Past', '09:15', 'scheduled'),
      visit('b', 'Early Bird', '06:30', 'scheduled'),
      visit('c', 'Evening Visit', '21:00', 'scheduled'),
    ];
    renderView();
    expect(await screen.findByText('Quarter Past')).toBeTruthy();
    expect(screen.getByText('Early Bird')).toBeTruthy();
    expect(screen.getByText('Evening Visit')).toBeTruthy();
    // The rows reach the earliest and the latest visit.
    expect(screen.getByText('6:00 AM')).toBeTruthy();
    expect(screen.getByText('9:30 PM')).toBeTruthy();
  });

  it('keeps the day at 7 AM to 7 PM when nothing falls outside it', async () => {
    rows = [visit('a', 'Ana First', '11:30', 'scheduled')];
    renderView();
    await screen.findByText('Ana First');
    expect(screen.getByText('7:00 AM')).toBeTruthy();
    expect(screen.getByText('6:30 PM')).toBeTruthy();
    expect(screen.queryByText('6:30 AM')).toBeNull();
    expect(screen.queryByText('7:00 PM')).toBeNull();
  });
});
