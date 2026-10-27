// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { unsavedWork } from '@/lib/unsavedWork';
import { setLetterHandoff } from '@/lib/letterHandoff';

/**
 * The referral letter screen.
 *
 * The properties under test are the ones the old screen got wrong:
 *
 *   a letter belongs to the patient it was written for — choosing another
 *   patient clears it, and Fax sends the letter's patient and text, never the
 *   form's (it used to send patient A's letter under patient B's chart);
 *   nothing leaves the screen until the disclosure is recorded;
 *   only active charts are offered;
 *   a letter with no signer, patient, specialty or reason is not written;
 *   allergies and medications come from the chart and reach the letter;
 *   a failed load says so and can be retried.
 */

const apiCalls = vi.hoisted(() => ({ list: [] as Array<{ url: string; body: Record<string, unknown> }> }));
let letterGet: Record<string, unknown> | null = null;
let draftLoad: Record<string, unknown> | null = null;
const disclosures: Array<Record<string, unknown>> = [];
let auditResult = true;
const toast = vi.fn();
const faxProps: Array<Record<string, unknown>> = [];

let patientRows: Array<Record<string, unknown>> = [];
let patientsError: { message: string } | null = null;
let profileRow: Record<string, unknown> | null = null;
let profileError: { message: string } | null = null;
let noteRows: Array<Record<string, unknown>> = [];
const patientFilters: string[] = [];

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'or', 'order', 'limit', 'range']) chain[method] = () => chain;
      chain.is = (column: string, value: unknown) => {
        if (table === 'patients') patientFilters.push(`${column} is ${String(value)}`);
        return chain;
      };
      chain.not = () => chain;
      chain.maybeSingle = async () => ({ data: profileRow, error: profileError });
      chain.then = (resolve: (v: unknown) => void) => {
        if (table === 'patients') resolve({ data: patientsError ? null : patientRows, error: patientsError });
        else if (table === 'patient_notes') resolve({ data: noteRows, error: null });
        else resolve({ data: [], error: null });
      };
      return chain;
    },
  },
}));
// One object, as the real provider hands out: a fresh one per render would look like a new sign-in.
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
vi.mock('@/lib/api/client', () => ({
  apiPost: async (url: string, body: Record<string, unknown>) => {
    apiCalls.list.push({ url, body });
    if (url.endsWith('/pdf') || url.endsWith('/preview-pdf')) return { data: null, error: null };
    if (url.endsWith('draft-save')) return { data: { draft: { id: body.id, version: Number(body.expectedVersion) + 1, state: 'active' } }, error: null };
    if (url.endsWith('/get') && letterGet) return { data: letterGet, error: null };
    if (url.endsWith('/draft-load') && draftLoad) return { data: { draft: draftLoad, warnings: { source: 'unchanged', chartChanged: false, contactChanged: false } }, error: null };
    return { data: { ...body }, error: null };
  },
}));
// The dialog has its own tests; here it is a probe for what the screen hands it.
vi.mock('./FaxSendDialog', () => ({
  FaxSendDialog: (props: Record<string, unknown>) => {
    faxProps.push(props);
    return props.open ? <div role="dialog">fax dialog</div> : null;
  },
}));

const { ReferralLetterView } = await import('./ReferralLetterView');

const MARGARET = {
  id: 'p-1', first_name: 'Margaret', last_name: 'Adeyemi', date_of_birth: '1962-04-11', gender: null, phone: null, email: null,
  address: null, allergies: ['Penicillin'], medical_history: ['Hypertension'], current_medications: ['Ramipril 5 mg daily'],
  emergency_contact_name: null, emergency_contact_phone: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  archived_at: null, archive_reason: null, legal_hold: false, retention_until: null, photo_url: null,
};
const DESMOND = { ...MARGARET, id: 'p-2', first_name: 'Desmond', last_name: 'Fairweather', date_of_birth: '1978-09-02', allergies: [], medical_history: [], current_medications: [] };

const SIGNED_NOTE = {
  id: 'n-1', patient_id: 'p-1', appointment_id: null, patient_name: 'Margaret Adeyemi', chief_complaint: 'Chest tightness on exertion',
  notes: 'Subjective:\nThree weeks of exertional tightness.\n\nAssessment:\nProbable stable angina.\n\nPlan:\nRefer to cardiology.',
  diagnosis: null, treatment_plan: null, follow_up_date: null, created_at: '2026-09-20T15:00:00Z', updated_at: '2026-09-20T15:00:00Z',
  status: 'approved', transcript: null, transcript_turns: null, audio_path: null, audio_duration_seconds: null, rejection_reason: null,
  regenerated_at: null, ai_draft: null, sections: null, template_name: null, encounter_language: null, note_language: null,
  signed_at: '2026-09-20T15:30:00Z', signed_by: 'phys-1', content_hash: 'abc', version: 1,
};

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
  disclosures.length = 0;
  apiCalls.list.length = 0;
  letterGet = null;
  draftLoad = null;
  faxProps.length = 0;
  patientFilters.length = 0;
  toast.mockReset();
  auditResult = true;
  patientRows = [MARGARET, DESMOND];
  patientsError = null;
  profileRow = { full_name: 'Alice Okonkwo', specialty: 'Family Medicine', license_number: '12345' };
  profileError = null;
  noteRows = [SIGNED_NOTE];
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
  render(<ReferralLetterView />);
  await waitFor(() => expect((screen.getByLabelText('Select Patient') as HTMLButtonElement).disabled).toBe(false));
  await waitFor(() => expect((screen.getByRole('button', { name: 'Write the letter' }) as HTMLButtonElement).disabled).toBe(false));
}

/** Patient chosen, specialty chosen, reason typed: ready to write. */
async function fillFor(patient: string, specialty = 'Cardiology') {
  await choose('Select Patient', patient);
  await choose('Refer to specialty *', specialty);
  fireEvent.change(screen.getByLabelText('Reason for referral *'), { target: { value: 'Exertional chest tightness.' } });
}

const letterBox = () => screen.getByLabelText('Letter text') as HTMLTextAreaElement;
const write = () => fireEvent.click(screen.getByRole('button', { name: /Write the letter/ }));

describe('ReferralLetterView — what it offers and requires', () => {
  it('offers only active charts, read through the shared paged fetch', async () => {
    await ready();
    expect(patientFilters).toContain('archived_at is null');
    fireEvent.click(screen.getByLabelText('Select Patient'));
    expect(await screen.findByRole('option', { name: 'Adeyemi, Margaret' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Fairweather, Desmond' })).toBeTruthy();
  });

  it('will not write a letter with nothing filled in, and says what is missing', async () => {
    await ready();
    write();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Choose the patient.');
    expect(alert.textContent).toContain('Choose the specialty to refer to.');
    expect(alert.textContent).toContain('Say why the patient is being referred.');
    expect(screen.queryByLabelText('Letter text')).toBeNull();
  });

  it('will not sign a letter "Physician": with no name on the profile there is no letter', async () => {
    profileRow = { full_name: '', specialty: null, license_number: null };
    await ready();
    await fillFor('Adeyemi, Margaret');
    write();
    expect((await screen.findByRole('alert')).textContent).toContain('Add your name in Settings first');
    expect(screen.queryByLabelText('Letter text')).toBeNull();
  });

  it('says when patients could not be loaded, and loads them again on Retry', async () => {
    patientsError = { message: 'network down' };
    render(<ReferralLetterView />);
    expect((await screen.findByRole('alert')).textContent).toContain('Patients could not be loaded: network down');
    patientsError = null;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect((screen.getByLabelText('Select Patient') as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it('says when the profile could not be loaded rather than writing an unsigned letter', async () => {
    profileError = { message: 'permission denied' };
    render(<ReferralLetterView />);
    expect((await screen.findByText(/cannot be signed: permission denied/)).textContent).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Write the letter' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('ReferralLetterView — the letter', () => {
  it('brings allergies, medications and history from the chart into the form and the letter', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    expect((screen.getByLabelText('Allergies') as HTMLTextAreaElement).value).toBe('Penicillin');
    expect((screen.getByLabelText('Current medications') as HTMLTextAreaElement).value).toBe('Ramipril 5 mg daily');
    expect((screen.getByLabelText('Relevant history') as HTMLTextAreaElement).value).toBe('Hypertension');

    await choose('Refer to specialty *', 'Cardiology');
    fireEvent.change(screen.getByLabelText('Reason for referral *'), { target: { value: 'Exertional chest tightness.' } });
    write();

    const text = letterBox().value;
    expect(text).toContain('Re: Margaret Adeyemi');
    expect(text).toContain('Date of birth: 1962-04-11');
    expect(text).toContain('Allergies\nPenicillin');
    expect(text).toContain('Current medications\nRamipril 5 mg daily');
    expect(text).toContain('From:\nDr. Alice Okonkwo\nFamily Medicine\nLicence no. 12345');
    expect(text).not.toMatch(/attach/i);
  });

  it('starts the reason and history from a signed note, and offers only signed notes', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    await waitFor(() => expect((screen.getByLabelText(/Fill the reason and history/) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByLabelText(/Fill the reason and history/));
    fireEvent.click(await screen.findByRole('option', { name: /Chest tightness on exertion/ }));
    expect((screen.getByLabelText('Reason for referral *') as HTMLTextAreaElement).value).toBe('Chest tightness on exertion');
    const history = (screen.getByLabelText('Relevant history') as HTMLTextAreaElement).value;
    expect(history).toContain('Three weeks of exertional tightness.');
    expect(history).toContain('Hypertension');
    // The assessment and the plan stay out until the clinician includes the assessment.
    expect(history).not.toContain('Probable stable angina.');
    expect(history).not.toContain('Refer to cardiology');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Include the assessment from that note' }));
    const included = (screen.getByLabelText('Relevant history') as HTMLTextAreaElement).value;
    expect(included).toContain('Assessment from that note');
    expect(included).toContain('Probable stable angina.');
    expect(included).toContain('Three weeks of exertional tightness.');
    expect(included).not.toContain('Refer to cardiology');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Include the assessment from that note' }));
    const heldBack = (screen.getByLabelText('Relevant history') as HTMLTextAreaElement).value;
    expect(heldBack).not.toContain('Probable stable angina.');
    expect(heldBack).toContain('Three weeks of exertional tightness.');
  });

  it('writes the reported history, and the assessment only after it is included', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    await choose('Refer to specialty *', 'Cardiology');
    await waitFor(() => expect((screen.getByLabelText(/Fill the reason and history/) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByLabelText(/Fill the reason and history/));
    fireEvent.click(await screen.findByRole('option', { name: /Chest tightness on exertion/ }));
    write();
    expect(letterBox().value).toContain('Three weeks of exertional tightness.');
    expect(letterBox().value).not.toContain('Probable stable angina.');
    expect(letterBox().value).not.toContain('Refer to cardiology');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Include the assessment from that note' }));
    write();
    expect(letterBox().value).toContain('Probable stable angina.');
    expect(letterBox().value).toContain('Assessment from that note');
    expect(letterBox().value).not.toContain('Refer to cardiology');
  });

  it('is editable, and the edited text is what is copied', async () => {
    const clipboard = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: clipboard } });
    await ready();
    await fillFor('Adeyemi, Margaret');
    write();
    fireEvent.change(letterBox(), { target: { value: 'My own wording.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith('My own wording.'));
  });

  it('asks before writing the letter again over the clinician\'s edits', async () => {
    await ready();
    await fillFor('Adeyemi, Margaret');
    write();
    fireEvent.change(letterBox(), { target: { value: 'Edited.' } });
    (window.confirm as ReturnType<typeof vi.fn>).mockReturnValueOnce(false);
    write();
    expect(letterBox().value).toBe('Edited.');
    write();
    expect(letterBox().value).toContain('REFERRAL LETTER');
  });
});

describe('ReferralLetterView — a letter belongs to its patient', () => {
  it('clears the letter and the patient\'s fields when another patient is chosen', async () => {
    await ready();
    await fillFor('Adeyemi, Margaret');
    write();
    expect(letterBox().value).toContain('Margaret Adeyemi');

    await choose('Select Patient', 'Fairweather, Desmond');
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('Margaret Adeyemi'));
    expect(screen.queryByLabelText('Letter text')).toBeNull();
    // Margaret's reason, allergies and medications do not follow Desmond.
    expect((screen.getByLabelText('Reason for referral *') as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText('Allergies') as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText('Current medications') as HTMLTextAreaElement).value).toBe('');
  });

  it('keeps the letter when the clinician declines to switch patient', async () => {
    await ready();
    await fillFor('Adeyemi, Margaret');
    write();
    (window.confirm as ReturnType<typeof vi.fn>).mockReturnValueOnce(false);
    await choose('Select Patient', 'Fairweather, Desmond');
    expect(letterBox().value).toContain('Margaret Adeyemi');
    expect(screen.getByTestId('letter-subject').textContent).toContain('Margaret Adeyemi');
  });

  it('faxes the letter\'s patient and the letter\'s text, and suggests its recipient', async () => {
    await ready();
    await choose('Select Patient', 'Adeyemi, Margaret');
    await choose('Refer to specialty *', 'Cardiology');
    fireEvent.change(screen.getByLabelText('Specific doctor (optional)'), { target: { value: 'Dr. Smith' } });
    fireEvent.change(screen.getByLabelText('Reason for referral *'), { target: { value: 'Exertional chest tightness.' } });
    write();
    fireEvent.change(letterBox(), { target: { value: 'Edited letter for Margaret.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Fax' }));
    await waitFor(() => expect(faxProps.at(-1)?.open).toBe(true));
    const props = faxProps.at(-1)!;
    expect(props).toMatchObject({
      open: true,
      patientId: 'p-1',
      contentText: 'Edited letter for Margaret.',
      subject: 'Referral: Margaret Adeyemi → Cardiology',
      documentKind: 'referral',
      defaultRecipientName: 'Dr. Smith',
    });
  });

  it('shows who the letter is for, in the letter\'s own header', async () => {
    await ready();
    await fillFor('Adeyemi, Margaret');
    write();
    expect(screen.getByTestId('letter-subject').textContent).toBe('Letter for Margaret Adeyemi to Cardiology');
  });
});

describe('ReferralLetterView — nothing leaves unrecorded', () => {
  it('records a disclosure for the letter\'s patient before copying, downloading or printing', async () => {
    const clipboard = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: clipboard } });
    const created = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', { createObjectURL: created, revokeObjectURL: vi.fn() });
    const printWindow = { document: { write: vi.fn(), close: vi.fn() }, focus: vi.fn(), print: vi.fn(), close: vi.fn() };
    vi.stubGlobal('open', vi.fn(() => printWindow));

    await ready();
    await fillFor('Adeyemi, Margaret');
    write();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(clipboard).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(created).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(printWindow.print).toHaveBeenCalled());

    expect(disclosures.map((d) => (d.newValues as { method: string }).method)).toEqual(['copy', 'download', 'print']);
    for (const entry of disclosures) {
      expect(entry).toMatchObject({ action: 'export', patientId: 'p-1', patientName: 'Margaret Adeyemi' });
      // The letter's words are not in the audit trail.
      expect(JSON.stringify(entry)).not.toContain('Exertional');
    }
    // The print window holds escaped text, not markup.
    const html = printWindow.document.write.mock.calls[0]![0] as string;
    expect(html).toContain('Margaret Adeyemi');
    expect(html).not.toContain('<script');
  });

  it('releases nothing when the disclosure cannot be recorded', async () => {
    const clipboard = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: clipboard } });
    const created = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', { createObjectURL: created, revokeObjectURL: vi.fn() });
    const printWindow = { document: { write: vi.fn(), close: vi.fn() }, focus: vi.fn(), print: vi.fn(), close: vi.fn() };
    vi.stubGlobal('open', vi.fn(() => printWindow));

    await ready();
    await fillFor('Adeyemi, Margaret');
    write();
    auditResult = false;

    for (const name of ['Copy', 'Download', 'Print']) {
      toast.mockClear();
      fireEvent.click(screen.getByRole('button', { name }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Letter not released', variant: 'destructive' })));
    }
    expect(clipboard).not.toHaveBeenCalled();
    expect(created).not.toHaveBeenCalled();
    expect(printWindow.print).not.toHaveBeenCalled();
    // The window opened for printing is closed again rather than left blank.
    expect(printWindow.close).toHaveBeenCalled();
  });

  it('says so when the browser blocks the print window', async () => {
    vi.stubGlobal('open', vi.fn(() => null));
    await ready();
    await fillFor('Adeyemi, Margaret');
    write();
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Print window blocked' }));
    expect(disclosures).toHaveLength(0);
  });
});

describe('ReferralLetterView — one chart copy', () => {
  it('saves the working draft before saying the chart copy is saved, so leaving at once is not stopped', async () => {
    await ready();
    await fillFor('Adeyemi, Margaret');
    write();
    fireEvent.change(await screen.findByLabelText('Letter text'), { target: { value: 'Edited just before saving.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to chart' }));
    await screen.findByText('Exact text saved to chart');
    // Well inside the draft's own pause: only saving it with the chart copy clears the guard this soon.
    expect(unsavedWork.hasDirty()).toBe(false);
    expect(apiCalls.list.filter((call) => call.url.endsWith('draft-save')).at(-1)?.body.text).toBe('Edited just before saving.');
  });

  it('uses the same saved letter for the chart, the PDF, and the referral', async () => {
    await ready();
    await fillFor('Adeyemi, Margaret');
    write();
    await screen.findByLabelText('Letter text');
    fireEvent.click(screen.getByRole('button', { name: 'Save to chart' }));
    await waitFor(() => expect(apiCalls.list.filter(call => call.url === '/clinical/letters/save')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start referral from this letter' }));
    await waitFor(() => expect(apiCalls.list.some(call => call.url === '/clinical/letters/start-referral')).toBe(true));
    const saves = apiCalls.list.filter(call => call.url === '/clinical/letters/save');
    expect(saves).toHaveLength(1);
    expect(saves[0]?.body).toMatchObject({
      documentLanguage: 'en',
      sourceNoteId: null,
      fields: { specialty: 'Cardiology', reason: 'Exertional chest tightness.', urgency: 'routine' },
    });
    const pdf = apiCalls.list.find(call => call.url === '/clinical/letters/pdf');
    const started = apiCalls.list.find(call => call.url === '/clinical/letters/start-referral');
    expect(pdf?.body.id).toBe(saves[0]?.body.id);
    expect(started?.body.letterId).toBe(saves[0]?.body.id);
  });
});

describe('ReferralLetterView — the chart starts the letter', () => {
  it('selects that patient and fills the chart fields without copying a note', async () => {
    setLetterHandoff({ patientId: 'p-1', kind: 'referral_letter' });
    render(<ReferralLetterView />);
    await waitFor(() => expect((screen.getByLabelText('Allergies') as HTMLTextAreaElement).value).toBe('Penicillin'));
    expect((screen.getByLabelText('Current medications') as HTMLTextAreaElement).value).toBe('Ramipril 5 mg daily');
    expect((screen.getByLabelText('Relevant history') as HTMLTextAreaElement).value).toBe('Hypertension');
    expect((screen.getByLabelText('Reason for referral *') as HTMLTextAreaElement).value).toBe('');
    expect(screen.queryByText(/The plan is not copied/)).toBeNull();
    expect(apiCalls.list.some(call => call.url === '/clinical/letters/save' || String(call.url).endsWith('/start-referral'))).toBe(false);
  });
});

describe('ReferralLetterView — a signed visit starts the letter', () => {
  it('copies the complaint and reported history, and leaves out the assessment and the plan', async () => {
    setLetterHandoff({ patientId: 'p-1', kind: 'referral_letter', sourceNoteId: 'n-1' });
    await ready();
    await waitFor(() => expect((screen.getByLabelText('Reason for referral *') as HTMLTextAreaElement).value).toBe('Chest tightness on exertion'));
    const history = (screen.getByLabelText('Relevant history') as HTMLTextAreaElement).value;
    expect(history).toContain('Three weeks of exertional tightness.');
    expect(history).toContain('Hypertension');
    expect(history).not.toContain('Probable stable angina');
    expect(history).not.toContain('Refer to cardiology');
    expect((screen.getByLabelText('Include the assessment from that note') as HTMLInputElement).checked).toBe(false);
    const linked = screen.getByText(/The plan is not copied/);
    expect(linked.textContent).toContain('September 20, 2026');
    expect(linked.textContent).not.toContain('Chest tightness on exertion');
    expect(linked.textContent).not.toContain('Refer to cardiology');
    expect(screen.queryByRole('button', { name: 'Open the signed note' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Refer to specialty *'));
    fireEvent.click(await screen.findByRole('option', { name: 'Cardiology' }));
    write();
    const text = letterBox().value;
    expect(text).toContain('Chest tightness on exertion');
    expect(text).not.toContain('Refer to cardiology');
    expect(text).not.toContain('Probable stable angina');
    fireEvent.click(screen.getByRole('button', { name: 'Save to chart' }));
    await waitFor(() => {
      const saves = apiCalls.list.filter(call => call.url === '/clinical/letters/save');
      expect(saves).toHaveLength(1);
      expect(saves[0]?.body.sourceNoteId).toBe('n-1');
      expect(String(saves[0]?.body.text)).not.toContain('Refer to cardiology');
    });
    await waitFor(() => {
      expect(apiCalls.list.some(call => String(call.url).endsWith('/draft-save') && call.body.sourceNoteId === 'n-1')).toBe(true);
    }, { timeout: 2000 });
  });

  it('keeps the signed note on a new draft from the saved copy and does not copy the plan again', async () => {
    letterGet = {
      text: 'Exact saved letter.',
      patient_id: 'p-1',
      patient_name: 'Margaret Adeyemi',
      recipient: 'Cardiology',
      document_language: 'en',
      source_note_id: 'n-1',
    };
    setLetterHandoff({ patientId: 'p-1', kind: 'referral_letter', letterId: '11111111-1111-4111-8111-111111111111' });
    render(<ReferralLetterView />);
    await waitFor(() => expect(letterBox().value).toBe('Exact saved letter.'));
    expect((screen.getByLabelText('Reason for referral *') as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText('Relevant history') as HTMLTextAreaElement).value).not.toContain('Refer to cardiology');
    await waitFor(() => {
      expect(apiCalls.list.some(call => String(call.url).endsWith('/draft-save') && call.body.sourceNoteId === 'n-1')).toBe(true);
    }, { timeout: 2000 });
  });

  it('names a stored note that is not in the loaded list without its text', async () => {
    draftLoad = {
      id: 'draft-1', patient_id: 'p-1', kind: 'referral_letter', version: 1, title: 'Draft', text: 'Exact draft text',
      file_name: 'letter.txt', document_language: 'en', recipient: '', contact_id: null, contact_snapshot: {},
      template_id: null, template_version: null, template_name: '', source_note_id: 'not-in-the-list',
      fields: {}, attachment_ids: [], derived_from_letter_id: null, apply_signature: false, updated_at: '2026-09-20T15:00:00.000Z',
    };
    setLetterHandoff({ patientId: 'p-1', kind: 'referral_letter', draftId: 'draft-1' });
    render(<ReferralLetterView />);
    await waitFor(() => expect(letterBox().value).toBe('Exact draft text'));
    const linked = await screen.findByText('Started from a signed note. The plan is not copied.');
    expect(linked.textContent).not.toContain('Chest tightness on exertion');
    expect(screen.queryByText(/September 20, 2026/)).toBeNull();
  });

  it('returns to the signed note without saving or sending the letter', async () => {
    const onOpenNote = vi.fn();
    setLetterHandoff({ patientId: 'p-1', kind: 'referral_letter', sourceNoteId: 'n-1' });
    render(<ReferralLetterView onOpenNote={onOpenNote} />);
    const open = await screen.findByRole('button', { name: 'Open the signed note' });
    expect(open.textContent).not.toContain('Chest tightness on exertion');
    expect(open.textContent).not.toContain('Refer to cardiology');
    fireEvent.click(open);
    if (unsavedWork.getSnapshot().startsWith('true:')) await act(async () => { await unsavedWork.decide('discard'); });
    await waitFor(() => expect(onOpenNote).toHaveBeenCalledWith('n-1'));
    expect(onOpenNote).toHaveBeenCalledTimes(1);
    expect(apiCalls.list.some(call => call.url === '/clinical/letters/save' || String(call.url).endsWith('/start-referral'))).toBe(false);
  });
});

describe('ReferralLetterView — the letter language', () => {
  it('can write the letter in French', async () => {
    await ready();
    await fillFor('Adeyemi, Margaret');
    await choose('Letter language', 'Français');
    write();
    const text = letterBox().value;
    expect(text).toContain('DEMANDE DE CONSULTATION');
    expect(text).toContain('Cardiologie');
    expect(text).toContain('Allergies\nPenicillin');
    const dialogless = within(document.body).queryAllByRole('dialog');
    expect(dialogless).toHaveLength(0);
  });
});
