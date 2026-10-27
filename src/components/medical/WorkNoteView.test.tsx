// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { unsavedWork } from '@/lib/unsavedWork';
import { setLetterHandoff } from '@/lib/letterHandoff';
import { toCalendarDate } from '@/lib/calendarDate';
import { clinicToday } from '@/lib/clinicTime';

/**
 * The work and school note screen.
 *
 * It hands a patient a paper an employer or a school will act on, so the
 * properties under test are about what it will and will not attest:
 *
 *   it says nothing about why unless the clinician typed it;
 *   it does not say a patient was seen on a day that has not come;
 *   it says so when the record shows no visit that day (and when it cannot
 *   tell), and when the absence starts before the visit;
 *   it will not write an absence with one end, in the wrong order, or a return
 *   date that is not after it;
 *   the note belongs to the patient it was written for (like the referral
 *   letter), and each way it leaves records the disclosure first.
 */

const disclosures: Array<Record<string, unknown>> = [];
let auditResult = true;
const toast = vi.fn();
const faxProps: Array<Record<string, unknown>> = [];

let patientRows: Array<Record<string, unknown>> = [];
let profileRow: Record<string, unknown> | null = null;
let appointmentRows: Array<{ status: string }> = [];
let noteRows: Array<Record<string, unknown>> = [];
let signedNoteRows: Array<Record<string, unknown>> = [];
let visitQueryError: { message: string } | null = null;
const visitQueries: Array<{ table: string; filters: Record<string, unknown> }> = [];

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const chain: Record<string, unknown> = {};
      let signedList = false;
      for (const method of ['select', 'order', 'limit', 'range', 'is', 'not']) chain[method] = () => chain;
      chain.or = () => { signedList = true; return chain; };
      for (const method of ['eq', 'gte', 'lt']) chain[method] = (column: string, value: unknown) => { filters[`${method}:${column}`] = value; return chain; };
      chain.maybeSingle = async () => ({ data: profileRow, error: null });
      chain.then = (resolve: (v: unknown) => void) => {
        if (table === 'patients') resolve({ data: patientRows, error: null });
        else if (table === 'appointments') {
          visitQueries.push({ table, filters });
          resolve({ data: visitQueryError ? null : appointmentRows, error: visitQueryError });
        } else if (table === 'patient_notes') {
          visitQueries.push({ table, filters });
          const rows = signedList ? signedNoteRows : noteRows;
          resolve({ data: visitQueryError ? null : rows, error: visitQueryError });
        } else resolve({ data: [], error: null });
      };
      return chain;
    },
  },
}));
const USER = { id: 'phys-1' };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: USER }) }));
vi.mock('@/hooks/useAuditLog', () => ({
  useAuditLog: () => ({
    logAction: async (entry: Record<string, unknown>) => {
      disclosures.push(entry);
      return auditResult;
    },
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
const apiCalls = vi.hoisted(() => ({ list: [] as Array<{ url: string; body: Record<string, unknown> }>, letter: null as Record<string, unknown> | null }));
vi.mock('@/lib/api/client', () => ({
  apiPost: async (url: string, body: Record<string, unknown>) => {
    apiCalls.list.push({ url, body });
    if (url.endsWith('draft-save')) return { data: { draft: { id: body.id, version: Number(body.expectedVersion) + 1, state: 'active' } }, error: null };
    if (url.endsWith('/get') && apiCalls.letter) return { data: apiCalls.letter, error: null };
    return { data: { ...body }, error: null };
  },
}));
vi.mock('./FaxSendDialog', () => ({
  FaxSendDialog: (props: Record<string, unknown>) => {
    faxProps.push(props);
    return props.open ? <div role="dialog">fax dialog</div> : null;
  },
}));

const { WorkNoteView } = await import('./WorkNoteView');

const day = (offset: number) => {
  const base = clinicToday();
  return toCalendarDate(new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset));
};
const TODAY = day(0);

const MARGARET = {
  id: 'p-1', first_name: 'Margaret', last_name: 'Adeyemi', date_of_birth: '1962-04-11', gender: null, phone: null, email: null,
  address: null, allergies: ['Penicillin'], medical_history: ['Hypertension'], current_medications: ['Ramipril 5 mg daily'],
  emergency_contact_name: null, emergency_contact_phone: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  archived_at: null, archive_reason: null, legal_hold: false, retention_until: null, photo_url: null,
};
const DESMOND = { ...MARGARET, id: 'p-2', first_name: 'Desmond', last_name: 'Fairweather', date_of_birth: null };

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
  disclosures.length = 0;
  faxProps.length = 0;
  visitQueries.length = 0;
  apiCalls.list.length = 0;
  apiCalls.letter = null;
  toast.mockReset();
  auditResult = true;
  patientRows = [MARGARET, DESMOND];
  profileRow = { full_name: 'Alice Okonkwo', specialty: 'Family Medicine', license_number: '12345' };
  appointmentRows = [{ status: 'completed' }];
  noteRows = [];
  signedNoteRows = [];
  visitQueryError = null;
  vi.stubGlobal('confirm', vi.fn(() => true));
});
afterEach(() => {
  cleanup();
  unsavedWork.abandon();
  vi.unstubAllGlobals();
});

async function choose(label: string, option: string) {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(await screen.findByRole('option', { name: option }));
  // Patient switching now explicitly resolves unconfirmed draft changes.
  if (unsavedWork.getSnapshot().startsWith('true:')) await act(async()=>{await unsavedWork.decide('discard');});
}
async function ready() {
  render(<WorkNoteView />);
  await waitFor(() => expect((screen.getByLabelText('Select Patient') as HTMLButtonElement).disabled).toBe(false));
  await waitFor(() => expect((screen.getByRole('button', { name: 'Write the note' }) as HTMLButtonElement).disabled).toBe(false));
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const noteBox = () => screen.getByLabelText('Letter text') as HTMLTextAreaElement;
const write = () => fireEvent.click(screen.getByRole('button', { name: /Write the note/ }));

describe('WorkNoteView — what it writes', () => {
  it('writes the visit and the absence, says nothing about why, and signs with the profile', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Seen on *', TODAY);
    type('First day of absence', TODAY);
    type('Last day of absence', day(3));
    type('Return date (optional)', day(6));
    type('Addressed to (optional)', 'Northwind Logistics');
    write();

    const text = noteBox().value;
    expect(text).toContain('MEDICAL NOTE');
    expect(text).toContain('To: Northwind Logistics');
    expect(text).toContain('Re: Margaret Adeyemi');
    expect(text).toContain('was seen at this practice on');
    expect(text).toContain('Please excuse Margaret Adeyemi from work from');
    expect(text).toContain('Sincerely,\nDr. Alice Okonkwo\nFamily Medicine\nLicence no. 12345');
    // The chart is not read into a note for an employer.
    expect(text).not.toMatch(/Penicillin|Hypertension|Ramipril|diagnos|reason/i);
    expect(text).not.toContain('Date of birth');
  });

  it('includes the date of birth only when asked, and only when there is one', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    fireEvent.click(screen.getByLabelText('Include the date of birth'));
    type('Last day of absence', day(1));
    write();
    expect(noteBox().value).toContain('Date of birth: 1962-04-11');

    await choose('Select Patient', 'Fairweather, Desmond');
    expect((screen.getByLabelText('Include the date of birth') as HTMLButtonElement).disabled).toBe(true);
  });

  it('leaves the absence and the restrictions out when the absence is turned off', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Restrictions or accommodations (optional)', 'No lifting.');
    fireEvent.click(screen.getByLabelText('Excuse the patient for a period'));
    write();
    const text = noteBox().value;
    expect(text).toContain('was seen at this practice on');
    expect(text).not.toMatch(/excuse|Restrictions|lifting/i);
  });

  it('puts exactly what the clinician types under "anything else", and nothing more', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Last day of absence', day(1));
    type('Anything else to include (optional)', 'Recovering from a minor procedure.');
    write();
    expect(noteBox().value).toContain('Recovering from a minor procedure.');
  });

  it('can write the note in French', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Last day of absence', day(1));
    await choose('Letter language', 'Français');
    write();
    const text = noteBox().value;
    expect(text).toContain('ATTESTATION MÉDICALE');
    expect(text).toContain('À qui de droit');
    expect(text).toContain('a consulté à cette clinique le');
    expect(text).toContain('Cordialement,');
  });
});

describe('WorkNoteView — what it refuses', () => {
  it('names what is missing instead of writing', async () => {
    await ready();
    write();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Choose the patient.');
    expect(alert.textContent).toContain('Give both the first and the last day of the absence');
    expect(screen.queryByLabelText('Letter text')).toBeNull();
  });

  it('will not say a patient was seen on a day that has not come', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Seen on *', day(2));
    type('Last day of absence', day(3));
    write();
    expect((await screen.findByRole('alert')).textContent).toContain('cannot have been seen on a day that has not come yet');
    expect(screen.queryByLabelText('Letter text')).toBeNull();
  });

  it('wants the last day, in order, and a return date after it', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('First day of absence', day(3));
    type('Last day of absence', day(1));
    write();
    expect((await screen.findByRole('alert')).textContent).toContain('The first day of the absence is after the last.');

    type('First day of absence', day(0));
    type('Last day of absence', day(3));
    type('Return date (optional)', day(3));
    write();
    expect((await screen.findByRole('alert')).textContent).toContain('The return date must be after the last day of the absence.');
    expect(screen.queryByLabelText('Letter text')).toBeNull();
  });

  it('will not sign a note "Physician": with no name on the profile there is no note', async () => {
    profileRow = { full_name: '', specialty: null, license_number: null };
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Last day of absence', day(1));
    write();
    expect((await screen.findByRole('alert')).textContent).toContain('Add your name in Settings first');
  });
});

describe('WorkNoteView — the record and the dates', () => {
  it('warns when the record shows no visit or note that day, but still lets the clinician write', async () => {
    appointmentRows = [];
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    expect((await screen.findByRole('status')).textContent).toContain(`There is no visit or note for Margaret Adeyemi on ${TODAY}`);
    type('Last day of absence', day(1));
    write();
    expect(noteBox().value).toContain('was seen at this practice on');
  });

  it('does not count a cancelled or missed appointment as a visit', async () => {
    appointmentRows = [{ status: 'cancelled' }, { status: 'no_show' }];
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    expect((await screen.findByRole('status')).textContent).toContain('There is no visit or note');
  });

  it('is quiet when there is an appointment, or a note, that day', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    await waitFor(() => expect(visitQueries.length).toBeGreaterThanOrEqual(2));
    expect(screen.queryByText(/There is no visit or note/)).toBeNull();

    appointmentRows = [];
    noteRows = [{ id: 'n-1' }];
    type('Seen on *', day(-1));
    await waitFor(() => expect(visitQueries.length).toBeGreaterThanOrEqual(4));
    expect(screen.queryByText(/There is no visit or note/)).toBeNull();
  });

  it('asks for the clinic day\'s range, for this patient', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    await waitFor(() => expect(visitQueries.length).toBeGreaterThanOrEqual(2));
    const appointments = visitQueries.find((q) => q.table === 'appointments')!;
    expect(appointments.filters['eq:patient_id']).toBe('p-1');
    const start = new Date(appointments.filters['gte:scheduled_at'] as string).getTime();
    const end = new Date(appointments.filters['lt:scheduled_at'] as string).getTime();
    // One clinic day: 24 hours, or 23 or 25 across a clock change.
    expect(end - start).toBeGreaterThanOrEqual(23 * 3_600_000);
    expect(end - start).toBeLessThanOrEqual(25 * 3_600_000);
  });

  it('says so when the record could not be checked, instead of saying nothing', async () => {
    visitQueryError = { message: 'network down' };
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    expect(await screen.findByText('The record could not be checked for a visit on that day.')).toBeTruthy();
    expect(screen.queryByText(/There is no visit or note/)).toBeNull();
  });

  it('sets the seen-on date from a signed note and copies nothing else', async () => {
    signedNoteRows = [{
      id: 'n-9', patient_id: 'p-1', patient_name: 'Margaret Adeyemi', chief_complaint: 'Wheeze after dust',
      notes: 'Subjective:\nCough for two days.\n\nAssessment:\nProbable viral cough.\n\nPlan:\nReturn if breathing worsens.',
      created_at: '2026-09-20T15:00:00Z', updated_at: '2026-09-20T15:00:00Z', status: 'approved', signed_at: '2026-09-20T16:00:00Z',
    }];
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Anything else to include (optional)', 'Patient asked to include this.');
    type('Restrictions or accommodations (optional)', 'No ladders.');
    await waitFor(() => expect((screen.getByLabelText(/Set the seen-on date/) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByLabelText(/Set the seen-on date/));
    fireEvent.click(await screen.findByRole('option', { name: /Wheeze after dust/ }));

    expect((screen.getByLabelText('Seen on *') as HTMLInputElement).value).toBe('2026-09-20');
    expect((screen.getByLabelText('Anything else to include (optional)') as HTMLTextAreaElement).value).toBe('Patient asked to include this.');
    expect((screen.getByLabelText('Restrictions or accommodations (optional)') as HTMLTextAreaElement).value).toBe('No ladders.');
    expect((screen.getByLabelText('First day of absence') as HTMLInputElement).value).toBe(TODAY);

    type('Last day of absence', day(1));
    write();
    const text = noteBox().value;
    expect(text).toContain('September 20, 2026');
    expect(text).toContain('Patient asked to include this.');
    expect(text).toContain('No ladders.');
    expect(text).not.toContain('Wheeze after dust');
    expect(text).not.toContain('Probable viral cough');
    expect(text).not.toContain('Return if breathing worsens');
    expect(text).not.toContain('None of that note is copied');
    expect(screen.getByText(/None of that note is copied into this letter/)).toBeTruthy();

    const draftSaves = () => apiCalls.list.filter((call) => call.url.includes('draft-save'));
    await waitFor(() => expect(draftSaves().some((call) => call.body.sourceNoteId === 'n-9')).toBe(true));

    type('Seen on *', TODAY);
    expect(screen.queryByText(/None of that note is copied into this letter/)).toBeNull();
    await waitFor(() => expect(draftSaves().at(-1)?.body.sourceNoteId ?? null).toBeNull());
  });

  it('saves the absence days with the chart copy and leaves out the reason', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Seen on *', TODAY);
    type('First day of absence', TODAY);
    type('Last day of absence', day(3));
    type('Return date (optional)', day(6));
    type('Anything else to include (optional)', 'Patient asked to include this.');
    type('Restrictions or accommodations (optional)', 'No ladders.');
    write();
    fireEvent.click(screen.getByRole('button', { name: 'Save to chart' }));
    const saved = await waitFor(() => {
      const call = apiCalls.list.find((entry) => entry.url === '/clinical/letters/save');
      expect(call).toBeTruthy();
      return call!;
    });
    const fields = saved.body.fields as Record<string, string>;
    expect(fields.excusedFrom).toBe(TODAY);
    expect(fields.excusedTo).toBe(day(3));
    expect(fields.returnOn).toBe(day(6));
    expect(fields.seenOn).toBe(TODAY);
    expect(fields.purpose).toBe('work');
    expect(JSON.stringify(fields)).not.toContain('Patient asked to include this');
    expect(JSON.stringify(fields)).not.toContain('No ladders');
  });

  it('saves the working draft before saying the chart copy is saved, so leaving at once is not stopped', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Last day of absence', day(1));
    write();
    fireEvent.change(noteBox(), { target: { value: 'Edited just before saving.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to chart' }));
    await screen.findByText('Exact text saved to chart');
    // Well inside the draft's own pause: only saving it with the chart copy clears the guard this soon.
    expect(unsavedWork.hasDirty()).toBe(false);
    const draftSave = apiCalls.list.filter((call) => call.url.endsWith('draft-save')).at(-1);
    expect(draftSave?.body.text).toBe('Edited just before saving.');
  });

  it('restores the addressee, purpose, and a matching source note from a saved copy', async () => {
    const sourceId = '11111111-1111-4111-8111-111111111111';
    signedNoteRows = [{
      id: sourceId, patient_id: 'p-1', patient_name: 'Margaret Adeyemi', chief_complaint: 'Wheeze after dust',
      notes: 'Assessment:\nPrivate assessment that must stay off the letter.',
      created_at: `${TODAY}T16:00:00.000Z`, updated_at: `${TODAY}T16:00:00.000Z`, status: 'approved', signed_at: `${TODAY}T16:00:00.000Z`,
    }];
    apiCalls.letter = {
      text: 'This is to confirm that Margaret Adeyemi was seen at this practice.',
      patient_id: 'p-1', patient_name: 'Margaret Adeyemi', recipient: 'Northwind Logistics',
      source_note_id: sourceId,
      fields: { seenOn: TODAY, purpose: 'school', excusedFrom: TODAY, excusedTo: day(2) },
    };
    setLetterHandoff({ patientId: 'p-1', kind: 'work_note', letterId: '22222222-2222-4222-8222-222222222222' });
    render(<WorkNoteView />);
    await waitFor(() => expect((screen.getByLabelText('Addressed to (optional)') as HTMLInputElement).value).toBe('Northwind Logistics'));
    expect(screen.getByLabelText('Note for').textContent).toContain('School');
    expect((screen.getByLabelText('Seen on *') as HTMLInputElement).value).toBe(TODAY);
    expect(noteBox().value).not.toContain('Wheeze after dust');
    expect(noteBox().value).not.toContain('Private assessment');
    const draftSaves = () => apiCalls.list.filter((call) => call.url.includes('draft-save'));
    await waitFor(() => expect(draftSaves().some((call) => call.body.sourceNoteId === sourceId)).toBe(true));
    const saved = draftSaves().find((call) => call.body.sourceNoteId === sourceId)!;
    expect((saved.body.fields as { form: { purpose: string } }).form.purpose).toBe('school');
    expect(saved.body.recipient).toBe('Northwind Logistics');
  });

  it('drops a source note whose clinic day no longer matches the saved copy', async () => {
    signedNoteRows = [{
      id: '11111111-1111-4111-8111-111111111111', patient_id: 'p-1', patient_name: 'Margaret Adeyemi',
      chief_complaint: 'Wheeze after dust', notes: 'Private assessment.',
      created_at: '2026-01-02T16:00:00.000Z', updated_at: '2026-01-02T16:00:00.000Z', status: 'approved', signed_at: '2026-01-02T16:00:00.000Z',
    }];
    apiCalls.letter = {
      text: 'This is to confirm that Margaret Adeyemi was seen at this practice.',
      patient_id: 'p-1', patient_name: 'Margaret Adeyemi', recipient: 'School office',
      source_note_id: '11111111-1111-4111-8111-111111111111',
      fields: { seenOn: TODAY, purpose: 'work' },
    };
    setLetterHandoff({ patientId: 'p-1', kind: 'work_note', letterId: '22222222-2222-4222-8222-222222222222' });
    render(<WorkNoteView />);
    await waitFor(() => expect((screen.getByLabelText('Addressed to (optional)') as HTMLInputElement).value).toBe('School office'));
    const draftSaves = () => apiCalls.list.filter((call) => call.url.includes('draft-save'));
    await waitFor(() => expect(draftSaves().length).toBeGreaterThan(0));
    expect(draftSaves().every((call) => (call.body.sourceNoteId ?? null) === null)).toBe(true);
    expect(noteBox().value).not.toContain('Wheeze after dust');
  });

  it('takes only the seen-on day when a signed visit starts the note', async () => {
    signedNoteRows = [{
      id: 'n-9', patient_id: 'p-1', patient_name: 'Margaret Adeyemi', chief_complaint: 'Wheeze after dust',
      notes: 'Assessment:\nPrivate assessment.\n\nPlan:\nReturn if worse.',
      created_at: '2026-09-20T16:00:00.000Z', updated_at: '2026-09-20T16:00:00.000Z', status: 'approved', signed_at: '2026-09-20T16:00:00.000Z',
    }];
    setLetterHandoff({ patientId: 'p-1', kind: 'work_note', sourceNoteId: 'n-9' });
    render(<WorkNoteView />);
    await waitFor(() => expect((screen.getByLabelText('Seen on *') as HTMLInputElement).value).toBe('2026-09-20'));
    expect((screen.getByLabelText('Anything else to include (optional)') as HTMLTextAreaElement).value).toBe('');
    expect(screen.queryByLabelText('Letter text')).toBeNull();
    expect(screen.getByText(/None of that note is copied into this letter/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open the signed note' })).toBeNull();
  });

  it('returns to the signed note without saving or copying it', async () => {
    const onOpenNote = vi.fn();
    signedNoteRows = [{
      id: 'n-9', patient_id: 'p-1', patient_name: 'Margaret Adeyemi', chief_complaint: 'Wheeze after dust',
      notes: 'Assessment:\nPrivate assessment.\n\nPlan:\nReturn if worse.',
      created_at: '2026-09-20T16:00:00.000Z', updated_at: '2026-09-20T16:00:00.000Z', status: 'approved', signed_at: '2026-09-20T16:00:00.000Z',
    }];
    setLetterHandoff({ patientId: 'p-1', kind: 'work_note', sourceNoteId: 'n-9' });
    render(<WorkNoteView onOpenNote={onOpenNote} />);
    const open = await screen.findByRole('button', { name: 'Open the signed note' });
    expect(open.textContent).not.toContain('Wheeze after dust');
    expect(open.textContent).not.toContain('Private assessment');
    fireEvent.click(open);
    if (unsavedWork.getSnapshot().startsWith('true:')) await act(async () => { await unsavedWork.decide('discard'); });
    await waitFor(() => expect(onOpenNote).toHaveBeenCalledWith('n-9'));
    expect(apiCalls.list.some((call) => call.url === '/clinical/letters/save')).toBe(false);
  });

  it('warns when the absence starts before the visit', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Seen on *', TODAY);
    type('First day of absence', day(-3));
    expect(await screen.findByText('This excuses days before the visit. State only what you can attest to.')).toBeTruthy();
    type('First day of absence', TODAY);
    expect(screen.queryByText(/excuses days before the visit/)).toBeNull();
  });
});

describe('WorkNoteView — a note belongs to its patient', () => {
  it('clears the note and everything about the last patient when another is chosen', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Last day of absence', day(2));
    type('Addressed to (optional)', 'Northwind Logistics');
    type('Anything else to include (optional)', 'Something private.');
    write();
    expect(noteBox().value).toContain('Margaret Adeyemi');

    await choose('Select Patient', 'Fairweather, Desmond');
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('Margaret Adeyemi'));
    expect(screen.queryByLabelText('Letter text')).toBeNull();
    expect((screen.getByLabelText('Addressed to (optional)') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Anything else to include (optional)') as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText('Last day of absence') as HTMLInputElement).value).toBe('');
  });

  it('keeps the note when the clinician declines to switch', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Last day of absence', day(2));
    write();
    (window.confirm as ReturnType<typeof vi.fn>).mockReturnValueOnce(false);
    await choose('Select Patient', 'Fairweather, Desmond');
    expect(noteBox().value).toContain('Margaret Adeyemi');
    expect(screen.getByTestId('letter-subject').textContent).toBe('Note for Margaret Adeyemi');
  });

  it('faxes the note\'s own patient and its edited text, to the addressee', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Last day of absence', day(2));
    type('Addressed to (optional)', 'Northwind Logistics');
    write();
    fireEvent.change(noteBox(), { target: { value: 'Edited note for Margaret.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Fax' }));
    await waitFor(() => expect(faxProps.at(-1)?.open).toBe(true));
    expect(faxProps.at(-1)).toMatchObject({
      open: true,
      patientId: 'p-1',
      contentText: 'Edited note for Margaret.',
      subject: 'Medical note: Margaret Adeyemi',
      documentKind: 'letter',
      defaultRecipientName: 'Northwind Logistics',
    });
  });

  it('records the disclosure as a work note, for the note\'s patient, before releasing it, and never with its words', async () => {
    const clipboard = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: clipboard } });
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    type('Last day of absence', day(2));
    type('Anything else to include (optional)', 'Something private.');
    write();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(clipboard).toHaveBeenCalled());
    expect(disclosures).toHaveLength(1);
    expect(disclosures[0]).toMatchObject({ action: 'export', patientId: 'p-1', patientName: 'Margaret Adeyemi', newValues: { document: 'work_note', method: 'copy' } });
    expect(JSON.stringify(disclosures[0])).not.toContain('private');

    auditResult = false;
    clipboard.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Letter not released' })));
    expect(clipboard).not.toHaveBeenCalled();
  });
});
