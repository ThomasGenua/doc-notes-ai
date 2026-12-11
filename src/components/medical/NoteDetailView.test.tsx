// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render as renderUi, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import { AUTOSAVE_DELAY_MS } from '@/lib/noteDraft';
import { complaintFromText } from '@/lib/noteTitle';
import type { PatientNote } from '@/types/medical';
import type { ReactElement } from 'react';
import * as noteImages from '@/lib/noteImages';
import { AccountRoleContext, type PlatformRole } from '@/lib/accountCapabilities';

const render = (ui: ReactElement, role: PlatformRole = 'doctor') =>
  renderUi(<AccountRoleContext.Provider value={role}>{ui}</AccountRoleContext.Provider>);

/**
 * Covers the parts of this screen the ambient scribe added: retained audio,
 * re-transcription, and speaker turns. The risk being guarded against is a
 * clinician acting on a note whose transcript no longer matches it — turns
 * that describe superseded text, or a regenerated note built from the wrong
 * source.
 */

const invoke = vi.fn();
const createSignedUrl = vi.fn();
const exportPdf = vi.fn((..._args: unknown[]) => ({ templateLabel: 'Clinical note' }));
const logAction = vi.fn().mockResolvedValue(true);
vi.mock('@/utils/pdfGenerator', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/utils/pdfGenerator')>(),
  CLINICAL_PDF_TEMPLATES: [{ id: 'clinical-note', label: 'Clinical note PDF', description: 'Export', audience: 'Clinician' }],
  generateClinicalNotePdf: (...args: unknown[]) => exportPdf(...args),
}));

/** The draft row note_drafts will answer with. Set per test. */
let draftRow: Record<string, unknown> | null = null;
/** Rows handed to .upsert(), so a test can assert a draft was written. */
const upserted: Array<{ table: string; row: unknown }> = [];
/** Makes the draft write fail, to prove the screen says so. */
let upsertFails = false;

/** A PostgREST-shaped builder that resolves to an empty result. */
let pendingUpsert: Promise<void> | undefined;
function query(table?: string): Record<string, unknown> {
  const builder: Record<string, unknown> = {
    then: (resolve: (v: { data: never[]; error: null }) => unknown) =>
      Promise.resolve(resolve({ data: [], error: null })),
  };
  for (const method of [
    'select', 'insert', 'update', 'delete', 'upsert', 'eq', 'neq', 'is', 'in',
    'gt', 'gte', 'lt', 'lte', 'not', 'or', 'order', 'limit', 'range',
  ]) {
    builder[method] = () => builder;
  }
  builder.single = async () => ({ data: null, error: null });
  // note_drafts is read with maybeSingle; everything else still answers empty.
  builder.maybeSingle = async () =>
    table === 'note_drafts' ? { data: draftRow, error: null } : { data: null, error: null };
  builder.upsert = (row: unknown) => {
    upserted.push({ table: table ?? '', row });
    return {
      then: async (resolve: (v: { error: { message: string } | null }) => unknown) => {
        await pendingUpsert;
        return resolve({ error: upsertFails ? { message: 'network' } : null });
      },
    };
  };
  return builder;
}

vi.mock('@/lib/api/client', () => ({
  fetchAiBoundary: async () => ({ data: { consentKind: 'cross-border', consentNotice: 'Synthetic processing notice', consentNoticeVersion: 'test' } }),
  recordPatientAiConsent: async () => ({ error: null }),
  api: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    storage: { from: () => ({ createSignedUrl }) },
    // NotePresenceIndicator subscribes to a realtime channel on mount.
    channel: () => ({
      on: function () { return this; },
      subscribe: function () { return this; },
      send: async () => {},
      track: async () => {},
      unsubscribe: async () => {},
    }),
    removeChannel: () => {},
    getChannels: () => [],
    // Chainable and thenable: this screen mounts several widgets that each
    // build their own query, and stubbing them individually would make the
    // test a transcript of unrelated components.
    from: (table: string) => query(table),
    rpc: async () => ({ data: null, error: null }),
  },
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'phys-1' } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction }) }));
vi.mock('@/hooks/useVoiceDictation', () => ({
  useVoiceDictation: () => ({
    isListening: false,
    transcript: '',
    interimTranscript: '',
    isSupported: true,
    toggleListening: vi.fn(),
    clearTranscript: vi.fn(),
  }),
}));

const { NoteDetailView } = await import('./NoteDetailView');

const baseNote: PatientNote = {
  id: 'note-1',
  patientId: 'pat-1',
  patientName: 'A Patient',
  chiefComplaint: 'Chest tightness',
  notes: 'SUBJECTIVE: ...',
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  transcript: 'What brings you in today? It has been hurting since Tuesday.',
};

const noop = () => {};
const renderNote = (note: PatientNote) =>
  render(<NoteDetailView note={note} onBack={noop} onSave={noop} />);

beforeEach(() => {
  pendingUpsert = undefined;
  draftRow = null;
  upserted.length = 0;
  upsertFails = false;
  invoke.mockReset();
  createSignedUrl.mockReset();
  createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.example/a.wav' }, error: null });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Ontario coding suggestions', () => {
  it('opens from a saved clinician note and uses its patient for the consent and disclosure checks', async () => {
    invoke.mockResolvedValue({ data: { ohip_diagnostic_codes: [], ohip_fee_codes: [] }, error: null });
    render(<NoteDetailView showOhipCoding note={baseNote} onBack={noop} onSave={noop} />);
    const button = screen.getByRole('button', { name: 'Suggest OHIP diagnostic and fee codes' });
    fireEvent.click(button);
    await screen.findByText('No supported OHIP codes were suggested.');
    expect(invoke).toHaveBeenCalledWith('ai-coding-suggestions', { body: {
      noteText: baseNote.notes, chiefComplaint: baseNote.chiefComplaint, diagnosis: undefined,
      patientId: baseNote.patientId, aiConsent: true, setting: 'office',
    } });
  });
});

describe('new written notes', () => {
  const blankNote: PatientNote = { ...baseNote, chiefComplaint: '', notes: '', transcript: undefined, status: 'draft' };
  const source = 'Synthetic visit: follow-up requested.';
  const soap = 'Subjective:\nFollow-up requested.\n\nObjective:\nNot documented.';

  it('starts with one empty note box and only offers review and signing after consent and generation', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<NoteDetailView isNew showOhipCoding note={blankNote} onBack={noop} onSave={onSave} />);
    const input = screen.getByRole('textbox', { name: 'Your note' });
    const generate = screen.getByRole('button', { name: 'Generate note' }) as HTMLButtonElement;
    expect(screen.getAllByRole('textbox')).toEqual([input]);
    expect((input as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByRole('button', { name: 'From a photo or file' }).compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeTruthy();
    expect(generate.disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'short' } });
    expect(generate.disabled).toBe(true);
    fireEvent.change(input, { target: { value: source } });
    expect(generate.disabled).toBe(false);
    expect(screen.queryByRole('button', { name: /approve|reject|save changes|regenerate|speaker|view note|OHIP/i })).toBeNull();
    expect(screen.queryByText('Transcript')).toBeNull();
    expect(screen.queryByLabelText('Chief complaint')).toBeNull();
    invoke.mockResolvedValue({ data: { soap, chiefComplaint: 'Follow-up' }, error: null });
    fireEvent.click(generate);
    const consent = await screen.findByRole('dialog', { name: 'Consent for AI processing' });
    expect(invoke).not.toHaveBeenCalled();
    const send = within(consent).getByRole('button', { name: 'Generate note' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(await within(consent).findByLabelText('Synthetic processing notice'));
    await waitFor(() => expect(send.disabled).toBe(false));
    fireEvent.click(send);
    const heading = await screen.findByRole('heading', { name: 'Review generated note' });
    expect(document.activeElement).toBe(heading);
    expect(invoke).toHaveBeenCalledWith('regenerate-soap-from-transcript', { body: expect.objectContaining({ note: source, source: 'written-note', patientId: blankNote.patientId, aiConsent: true }) });
    expect((screen.getByLabelText('SOAP note') as HTMLTextAreaElement).value).toBe(soap);
    for (const name of ['Save draft', 'Regenerate', 'Edit original', 'Suggest OHIP diagnostic and fee codes']) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
    fireEvent.change(screen.getByLabelText('SOAP note'), { target: { value: 'Subjective:\nEdited at review.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve and save' }));
    const signing = screen.getByRole('dialog', { name: 'Approve and save this note' });
    const approve = within(signing).getByRole('button', { name: 'Approve and save' }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(within(signing).getByRole('checkbox'));
    fireEvent.click(approve);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ status: 'approved', chiefComplaint: 'Edited at review.', regeneratedAt: expect.any(Date), transcript: undefined })));
  });

  it('regenerates from the edited original, not the generated SOAP, and preserves both on failure', async () => {
    const onSave = vi.fn();
    render(<NoteDetailView isNew showOhipCoding note={blankNote} onBack={noop} onSave={onSave} />, 'admin_staff');
    fireEvent.change(screen.getByLabelText('Your note'), { target: { value: source } });
    invoke.mockResolvedValueOnce({ data: { soap } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate note' }));
    await screen.findByLabelText('SOAP note');
    expect(screen.queryByRole('button', { name: /approve|reject|dictate|OHIP/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit original' }));
    const original = screen.getByRole('textbox', { name: 'Original text' }) as HTMLTextAreaElement;
    expect(original.value).toBe(source);
    const corrected = source + ' Corrected timing.';
    fireEvent.change(original, { target: { value: corrected } });
    const regenerate = screen.getByRole('button', { name: 'Regenerate' });
    invoke.mockResolvedValueOnce({ error: { message: 'Unavailable' } });
    fireEvent.click(regenerate);
    await waitFor(() => expect((regenerate as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByLabelText('SOAP note') as HTMLTextAreaElement).value).toBe(soap);
    expect(original.value).toBe(corrected);
    expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(true);
    invoke.mockResolvedValueOnce({ data: { soap: 'Subjective: Corrected timing.' } });
    fireEvent.click(regenerate);
    await waitFor(() => expect((screen.getByLabelText('SOAP note') as HTMLTextAreaElement).value).toBe('Subjective: Corrected timing.'));
    expect(invoke).toHaveBeenLastCalledWith('regenerate-soap-from-transcript', { body: { note: corrected, patientId: blankNote.patientId } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ chiefComplaint: 'Corrected timing.', status: 'draft', regeneratedAt: expect.any(Date), transcript: undefined }));
  });

  it('shortens fallback titles without cutting words or adding a diagnosis', () => {
    expect(complaintFromText('45-year-old male presents with productive cough, fever and dyspnea.')).toBe('productive cough');
    expect(complaintFromText('A 34 year old woman reports ' + 'ongoing pain '.repeat(8))).toBe('ongoing pain '.repeat(4).trim() + ' ongoing');
    expect(complaintFromText('Not documented')).toBeUndefined();
  });

  it('can save unchanged free text, without an AI request or a typed complaint', async () => {
    const onSave = vi.fn();
    render(<NoteDetailView isNew note={blankNote} onBack={noop} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText('Your note'), { target: { value: source + '\nSecond line.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save without AI' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ chiefComplaint: source, notes: source + '\nSecond line.', status: 'draft', regeneratedAt: undefined, transcript: undefined })));
    expect(invoke).not.toHaveBeenCalled();
  });

  it('keeps transcript review on a consultation but omits the empty card on a saved written note', () => {
    const view = renderNote({ ...baseNote, status: 'pending_review' });
    expect(screen.getByRole('heading', { name: 'Transcript' })).toBeTruthy();
    for (const name of ['Edit speaker labels', 'Regenerate Clinical Note', 'Approve and save', 'Reject']) expect(screen.getByRole('button', { name })).toBeTruthy();
    view.unmount();
    renderNote({ ...blankNote, notes: source });
    expect(screen.queryByRole('heading', { name: 'Transcript' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Finalize' })).toBeTruthy();
  });
});

describe('admin staff typed notes', () => {
  it('puts the reviewed photo draft in the normal editable note and saves written-source provenance', async () => {
    const prepare = vi.spyOn(noteImages, 'prepareNotePage').mockResolvedValue({ url: 'data:image/jpeg;base64,/9j/', bytes: 3 });
    const onSave = vi.fn().mockResolvedValue(true);
    render(<NoteDetailView isNew note={{ ...baseNote, transcript: undefined, notes: '', status: 'draft' }} onBack={noop} onSave={onSave} />, 'admin_staff');
    fireEvent.click(screen.getByRole('button', { name: 'From a photo or file' }));
    fireEvent.change(screen.getByLabelText('Upload pages'), { target: { files: [new File(['test'], 'page.png')] } });
    await screen.findByRole('button', { name: 'View page 1' });
    invoke.mockResolvedValueOnce({ data: { content: 'Checked [illegible]' } });
    fireEvent.click(screen.getByLabelText(/I confirm permission/));
    fireEvent.click(screen.getByRole('button', { name: 'Read pages' }));
    fireEvent.click(await screen.findByLabelText(/I have checked/));
    invoke.mockResolvedValueOnce({ data: { content: 'Subjective\nChecked [illegible]' } });
    fireEvent.click(screen.getByRole('button', { name: 'Structure note' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const editor = screen.getByLabelText('SOAP note') as HTMLTextAreaElement;
    expect(editor.value).toBe('Subjective\nChecked [illegible]');
    fireEvent.click(screen.getByRole('button', { name: 'Edit original' }));
    expect((screen.getByLabelText('Original text') as HTMLTextAreaElement).value).toBe('Checked [illegible]');
    expect(screen.queryByRole('button', { name: 'Approve and save' })).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(editor, { target: { value: 'Edited [illegible]' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      notes: 'Edited [illegible]', status: 'draft', noteSource: 'image/upload', regeneratedAt: expect.any(Date), transcript: undefined,
    })));
    expect(JSON.stringify(onSave.mock.calls)).not.toContain('/9j/');
    prepare.mockRestore();
  }, 15_000);

  it('offers photo import for a doctor creating a note and keeps it off a signed record', () => {
    const view = render(<NoteDetailView isNew note={null} onBack={noop} onSave={noop} />);
    expect(screen.getByRole('button', { name: 'From a photo or file' })).toBeTruthy();
    view.unmount();
    renderNote({ ...baseNote, status: 'approved' });
    expect(screen.queryByRole('button', { name: 'From a photo or file' })).toBeNull();
  });
  it('converts typed text to an unsigned draft and omits the scribe and clinical actions', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const notes = 'Synthetic follow-up scheduled for Monday.';
    const structured = 'Subjective: Follow-up scheduled for Monday.';
    invoke.mockResolvedValue({ data: { content: structured }, error: null });
    render(<NoteDetailView note={{ ...baseNote, notes, status: 'draft', audioPath: 'synthetic.wav' }}
      onBack={noop} onSave={onSave} />, 'admin_staff');

    expect(screen.queryByRole('button', { name: /finalize|dictate|treatment suggestions|re-transcribe/i })).toBeNull();
    expect(createSignedUrl).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Convert to structured note'));
    expect(invoke).toHaveBeenCalledWith('regenerate-soap-from-transcript', { body: { note: notes, patientId: baseNote.patientId } });
    fireEvent.click(await screen.findByText('Keep regenerated'));
    expect((screen.getByLabelText('Notes', { exact: true }) as HTMLTextAreaElement).value).toBe(structured);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ notes: structured, status: 'draft', regeneratedAt: expect.any(Date) })));
  });
});

describe('NoteDetailView — retained audio', () => {
  it('shows no recording controls for a note that has none', () => {
    renderNote(baseNote);
    expect(screen.queryByText(/encounter recording/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /re-transcribe/i })).toBeNull();
  });

  it('mints a signed URL rather than storing a durable link', async () => {
    // The bucket is private and the audio is PHI; a stored link would be a
    // handle on a recording that outlives the page.
    renderNote({ ...baseNote, audioPath: 'phys-1/encounter-audio/a.wav', audioDurationSeconds: 754 });

    await waitFor(() => expect(createSignedUrl).toHaveBeenCalled());
    expect(createSignedUrl.mock.calls[0][0]).toBe('phys-1/encounter-audio/a.wav');
    expect(screen.getByText(/encounter recording/i)).toBeTruthy();
    expect(screen.getByText('12:34')).toBeTruthy();
  });
});

describe('NoteDetailView — speaker turns', () => {
  const withTurns: PatientNote = {
    ...baseNote,
    transcriptTurns: [
      { speaker: 'clinician', text: 'What brings you in today?' },
      { speaker: 'patient', text: 'It has been hurting since Tuesday.' },
    ],
  };

  it('renders stored turns without re-deriving them', async () => {
    renderNote(withTurns);
    expect(screen.getByText(/2 turns/i)).toBeTruthy();
    // Verdicts were stored with the note; reopening must not re-spend a call.
    expect(invoke).not.toHaveBeenCalled();
  });

  it('says the labels are inferred', () => {
    renderNote(withTurns);
    // Presenting attribution without this invites reliance the data cannot
    // support: the turns come from reading the text, not the audio.
    expect(screen.getByText(/inferred from the conversation/i)).toBeTruthy();
  });

  it('discards turns when the transcript they describe is edited', async () => {
    renderNote(withTurns);
    expect(screen.getByText(/2 turns/i)).toBeTruthy();

    const transcript = screen.getByPlaceholderText(/Transcript unavailable or deleted/i);
    fireEvent.change(transcript, { target: { value: 'A completely different transcript.' } });

    // Turns that describe superseded text are worse than no turns — they read
    // as an attributed record of an encounter that no longer matches.
    await waitFor(() => expect(screen.queryByText(/2 turns/i)).toBeNull());
  });
});

describe('NoteDetailView — regeneration', () => {
  it('refuses to regenerate from a transcript too short to be one', async () => {
    renderNote({ ...baseNote, transcript: 'hi' });
    fireEvent.click(screen.getByRole('button', { name: /regenerate clinical note/i }));
    await waitFor(() => expect(invoke).not.toHaveBeenCalled());
  });

  it('prompts with speaker-labelled text when turns are available', async () => {
    invoke.mockResolvedValue({ data: { soap: 'SUBJECTIVE: regenerated' }, error: null });
    renderNote({
      ...baseNote,
      transcriptTurns: [{ speaker: 'clinician', text: 'What brings you in today?' }],
    });

    fireEvent.click(screen.getByRole('button', { name: /regenerate clinical note/i }));

    await waitFor(() => expect(invoke).toHaveBeenCalled());
    const body = invoke.mock.calls[0][1].body;
    expect(body.transcript).toContain('Doctor:');
    expect(body.patientId).toBe('pat-1');
  });

  it('falls back to the flat transcript when there are no turns', async () => {
    invoke.mockResolvedValue({ data: { soap: 'SUBJECTIVE: regenerated' }, error: null });
    renderNote(baseNote);

    fireEvent.click(screen.getByRole('button', { name: /regenerate clinical note/i }));

    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(invoke.mock.calls[0][1].body.transcript).toBe(baseNote.transcript);
  });

  it('accepts the SOAP note under any of the three backend response keys', async () => {
    // The edge function returns `soap`, the standalone server returns
    // `content`, while older response shapes returned `soapNote`. Reading only one is how
    // regeneration silently failed on two of the three.
    for (const payload of [{ soap: 'A' }, { content: 'A' }, { soapNote: 'A' }]) {
      invoke.mockReset();
      invoke.mockResolvedValue({ data: payload, error: null });
      renderNote(baseNote);

      fireEvent.click(screen.getByRole('button', { name: /regenerate clinical note/i }));
      await waitFor(() => expect(screen.getByText(/soap diff/i)).toBeTruthy());
      cleanup();
    }
  });
});

describe('NoteDetailView — signed lock', () => {
  it('does not offer edit actions on a signed note', () => {
    render(
      <NoteDetailView
        note={{
          ...baseNote,
          status: 'approved',
          signedAt: new Date('2026-01-02'),
          signedBy: 'phys-1',
          version: 2,
        }}
        onBack={noop}
        onSave={noop}
        onDelete={noop}
      />,
    );

    expect(screen.queryByRole('button', { name: /save note/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /regenerate clinical note/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^approve$/i })).toBeNull();
    expect(screen.getByText(/finalized and cannot be edited/i)).toBeTruthy();
    expect(screen.getByText('Finalized')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy();
  });
});

// V1 keeps chart selectors out of this editor. Existing chart bindings and
// manual-note save checks remain; scribed nameless notes are covered below.
const PATIENTS = [
  {
    id: 'pat-1',
    firstName: 'Ada',
    lastName: 'Okoye',
    allergies: [] as string[],
    medicalHistory: [] as string[],
    currentMedications: [] as string[],
    createdAt: new Date('2020-01-01'),
    updatedAt: new Date('2020-01-01'),
  },
  {
    id: 'pat-2',
    firstName: 'Ben',
    lastName: 'Larsson',
    allergies: [] as string[],
    medicalHistory: [] as string[],
    currentMedications: [] as string[],
    createdAt: new Date('2020-01-01'),
    updatedAt: new Date('2020-01-01'),
  },
];

describe('V1 chart bindings', () => {
  it('keeps chart selectors out of the V1 note editor', () => {
    render(
      <NoteDetailView note={null} isNew onBack={noop} onSave={noop} patients={PATIENTS} />,
    );
    // Typing a name is what produced notes attached to nobody. The chart is
    // the only way to name a patient now.
    expect(screen.queryByLabelText(/patient name/i)).toBeNull();
    expect(screen.queryByRole('combobox', { name: /^patient$/i })).toBeNull();
  });

  it('will not save a new note before a chart is chosen', async () => {
    const onSave = vi.fn();
    render(
      <NoteDetailView note={null} isNew onBack={noop} onSave={onSave} patients={PATIENTS} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^save/i }));
    await waitFor(() => expect(onSave).not.toHaveBeenCalled());
  });

  it('does not let a saved note be moved to a different chart', () => {
    renderNote(baseNote);
    // The note is already on Ada's chart. Repointing it would move a clinical
    // record between patients with no trace, which is the same hazard the
    // scribe's patient binding closes.
    expect(screen.queryByRole('combobox', { name: /^patient$/i })).toBeNull();
    expect(screen.getByLabelText(/^notes$/i)).toBeTruthy();
  });

  it('names an editable note from its chart, not from stored text', async () => {
    // The note row says "A Patient"; the chart says Ada Okoye. The chart is
    // the record of who this is, so that is what shows and what a save writes.
    const onSave = vi.fn();
    render(
      <NoteDetailView note={baseNote} onBack={noop} onSave={onSave} patients={PATIENTS} />,
    );
    fireEvent.change(screen.getByLabelText(/^notes$/i), { target: { value: 'Edited note on the same chart.' } });

    fireEvent.click(screen.getByRole('button', { name: /^save/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const saved = onSave.mock.calls[0][0];
    expect(saved.patientId).toBe('pat-1');
    expect(saved.patientName).toBe('Ada Okoye');
  });

  it('keeps the name a signed note was signed under', () => {
    // Immutable means immutable. If the chart is corrected afterwards, the
    // signed document still shows what was attested to.
    render(
      <NoteDetailView
        note={{ ...baseNote, signedAt: new Date('2026-01-02'), status: 'approved' }}
        onBack={noop}
        onSave={noop}
        patients={PATIENTS}
      />,
    );
    expect(screen.getByText(/finalized and cannot be edited/i)).toBeTruthy();
    expect(screen.queryByText('Ada Okoye')).toBeNull();
  });

  it('shows a legacy note without introducing a chart selector', () => {
    // These exist: notes written before the rule. They are part of the record
    // and are not rewritten, but the next edit has to say who they are for —
    // otherwise the database constraint refuses the update and the clinician
    // sees a raw 23514.
    render(
      <NoteDetailView
        note={{ ...baseNote, patientId: undefined }}
        onBack={noop}
        onSave={noop}
        patients={PATIENTS}
      />,
    );
    expect(screen.queryByRole('combobox', { name: /^patient$/i })).toBeNull();
    // The original clinical text remains accessible.
    expect(screen.getByLabelText(/^notes$/i)).toBeTruthy();
  });
});

/**
 * Edits that outlive the session that made them.
 *
 * Nothing saved a note until the clinician pressed Save, so a tab that died
 * during review took every edit with it — and review is where a scribe-drafted
 * note actually becomes correct, so those are the edits worth the most.
 *
 * The draft goes to its own table rather than to the note, because every
 * update to `patient_notes` snapshots a full revision. Autosaving into that
 * would leave several hundred entries per note in a history somebody is meant
 * to read, each carrying the whole transcript.
 */
describe('unsaved edits', () => {
  it.each([
    ['typed', { transcript: undefined, regeneratedAt: new Date() }],
    ['photo', { noteSource: 'image/upload' as const, transcript: 'Reviewed page.  ', regeneratedAt: new Date() }],
    ['consultation', { transcript: 'Clinician: reviewed today.\n', status: 'pending_review' as const }],
  ] as const)('opens a saved %s note clean and sends no recovery write', async (_source, fields) => {
    vi.useFakeTimers();
    try {
      await act(async () => { renderNote({ ...baseNote, ...fields }); });
      expect(screen.queryByText('Unsaved changes')).toBeNull();
      expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(true);
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS + 100); });
      expect(upserted).toHaveLength(0);
      expect(screen.queryByText('Draft saved')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the next note clean when an earlier recovery save finishes', async () => {
    vi.useFakeTimers();
    try {
      let finishWrite!: () => void;
      pendingUpsert = new Promise<void>(resolve => { finishWrite = resolve; });
      const view = renderNote(baseNote);
      fireEvent.change(screen.getByLabelText(/^notes$/i), { target: { value: 'Edited first note' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS + 100); });
      expect(upserted).toHaveLength(1);
      const next = { ...baseNote, id: 'note-2', notes: 'A different saved note.' };
      view.rerender(<AccountRoleContext.Provider value="doctor"><NoteDetailView note={next} onBack={noop} onSave={noop} /></AccountRoleContext.Provider>);
      await act(async () => { finishWrite(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS + 100); });
      expect(upserted).toHaveLength(1);
      expect(screen.queryByText('Unsaved changes')).toBeNull();
      expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers back edits from a session that never saved', async () => {
    draftRow = {
      note_id: 'note-1',
      chief_complaint: 'Chest tightness',
      notes: 'SUBJECTIVE: edited during review, never saved',
      transcript: baseNote.transcript,
      base_version: 1,
      updated_at: '2026-09-02T11:00:00Z',
    };
    render(<NoteDetailView note={baseNote} onBack={noop} onSave={noop} patients={PATIENTS} />);
    await waitFor(() =>
      expect(screen.getByText(/unsaved edits from an earlier session/i)).toBeTruthy(),
    );

    fireEvent.click(screen.getByRole('button', { name: /restore them/i }));
    await waitFor(() =>
      expect((screen.getByLabelText(/^notes$/i) as HTMLTextAreaElement).value)
        .toContain('edited during review, never saved'),
    );
  });

  it('does not ask about a draft that says what the note already says', async () => {
    // It was saved through, or written and undone. Asking the clinician to
    // choose between two identical texts teaches them to dismiss the prompt
    // unread, which is how the one that mattered gets dismissed too.
    draftRow = {
      note_id: 'note-1',
      chief_complaint: baseNote.chiefComplaint,
      notes: baseNote.notes,
      transcript: baseNote.transcript,
      base_version: 1,
      updated_at: '2026-09-02T11:00:00Z',
    };
    render(<NoteDetailView note={baseNote} onBack={noop} onSave={noop} patients={PATIENTS} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/unsaved edits from an earlier session/i)).toBeNull();
  });

  it('says when the note moved on underneath the draft', async () => {
    // Restoring would put these edits back over whatever moved it, and the
    // clinician is the one who should decide that.
    draftRow = {
      note_id: 'note-1',
      chief_complaint: 'Chest tightness',
      notes: 'SUBJECTIVE: written against an older copy',
      transcript: baseNote.transcript,
      base_version: 1,
      updated_at: '2026-09-02T11:00:00Z',
    };
    render(
      <NoteDetailView
        note={{ ...baseNote, version: 4 }}
        onBack={noop}
        onSave={noop}
        patients={PATIENTS}
      />,
    );
    await waitFor(() => expect(screen.getByText(/saved from somewhere else since/i)).toBeTruthy());
  });

  it('offers nothing on a signed note', async () => {
    // The lock is the lock. A restore button on an immutable record is an
    // offer that cannot be honoured.
    draftRow = {
      note_id: 'note-1',
      chief_complaint: 'Chest tightness',
      notes: 'SUBJECTIVE: edits from before it was signed',
      transcript: baseNote.transcript,
      base_version: 1,
      updated_at: '2026-09-02T11:00:00Z',
    };
    render(
      <NoteDetailView
        note={{ ...baseNote, signedAt: new Date('2026-01-02'), status: 'approved' }}
        onBack={noop}
        onSave={noop}
        patients={PATIENTS}
      />,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/unsaved edits from an earlier session/i)).toBeNull();
  });

  it('writes a draft after typing stops, and says so', async () => {
    render(<NoteDetailView note={baseNote} onBack={noop} onSave={noop} patients={PATIENTS} />);
    await waitFor(() => expect(screen.getByLabelText(/^notes$/i)).toBeTruthy());

    fireEvent.change(screen.getByLabelText(/^notes$/i), {
      target: { value: 'SUBJECTIVE: corrected during review' },
    });
    // Told immediately that there is something unsaved, before any write.
    await waitFor(() => expect(screen.getByText(/unsaved changes/i)).toBeTruthy());

    await waitFor(() => expect(upserted.some((u) => u.table === 'note_drafts')).toBe(true), {
      timeout: 6_000,
    });
    await waitFor(() => expect(screen.getByText(/draft saved/i)).toBeTruthy());
  });

  it('says plainly when the draft did not reach the server', async () => {
    // Not "save failed": the text is still on screen. What the clinician needs
    // to know is that it would not survive the tab closing.
    upsertFails = true;
    render(<NoteDetailView note={baseNote} onBack={noop} onSave={noop} patients={PATIENTS} />);
    await waitFor(() => expect(screen.getByLabelText(/^notes$/i)).toBeTruthy());

    fireEvent.change(screen.getByLabelText(/^notes$/i), {
      target: { value: 'SUBJECTIVE: this will not reach the server' },
    });
    await waitFor(() => expect(screen.getByText(/would be lost/i)).toBeTruthy(), {
      timeout: 6_000,
    });
  });
});


describe('unsigned AI note exports', () => {
  it.each([false, true])('requires review unless signed=%s', async signed => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    exportPdf.mockClear();
    const savedSignature = signed ? new Date('2026-02-02T14:00:00Z') : undefined;
    renderNote({ ...baseNote, aiDraft: 'Synthetic draft', status: signed ? 'approved' : 'pending_review',
      signedAt: savedSignature, transcript: undefined });
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('button', { name: /Clinical note PDF/ }));
    if (signed) {
      await waitFor(() => expect(exportPdf).toHaveBeenCalledTimes(1));
      expect(confirm).not.toHaveBeenCalled();
      expect(screen.getByText('Transcript deleted after signing, per retention policy.')).toBeTruthy();
    } else {
      expect(exportPdf).not.toHaveBeenCalled();
      expect(confirm).toHaveBeenCalledWith('I have reviewed this AI draft for accuracy');
      confirm.mockReturnValue(true);
      fireEvent.click(screen.getByRole('button', { name: /Clinical note PDF/ }));
      await waitFor(() => expect(exportPdf).toHaveBeenCalledTimes(1));
    }
    expect(exportPdf).toHaveBeenCalledWith(expect.objectContaining({
      note: expect.objectContaining({ status: signed ? 'approved' : 'pending_review', signedAt: savedSignature }),
    }));
    confirm.mockRestore();
  });

  it('still refuses to save an AI draft that is not on a patient chart', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    render(<NoteDetailView note={{ ...baseNote, aiDraft: 'Synthetic draft', patientId: undefined }} onBack={noop} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/^notes$/i), { target: { value: 'Edited unlinked note.' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save Changes$/i }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onSave).not.toHaveBeenCalled();
  });
});
