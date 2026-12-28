// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as renderRaw, screen, waitFor, cleanup, fireEvent, within, act } from '@testing-library/react';
import type { ReactElement } from 'react';
import { DemoModeProvider } from '@/hooks/useDemoMode';
import type { PatientNote } from '@/types/medical';
import { unsavedWork } from '@/lib/unsavedWork';

/**
 * Every render goes through the provider App.tsx wraps the whole tree in.
 *
 * TranslatedInstructionsButton was added to this screen's tree and consumes
 * useDemoMode, which throws when no provider is above it. Production was never
 * affected — App.tsx has wrapped the router in DemoModeProvider all along —
 * but this file renders the component on its own, so all nineteen tests in it
 * started failing at mount.
 *
 * Wrapped rather than mocked away: the reason the failure was confusing is
 * that the test tree stopped resembling the real one, and a `vi.mock` of
 * useDemoMode would keep it that way while turning the symptom off.
 */
const render = (ui: ReactElement) => renderRaw(<DemoModeProvider>{ui}</DemoModeProvider>);

/**
 * Covers the parts of this screen the ambient scribe added: retained audio,
 * re-transcription, and speaker turns. The risk being guarded against is a
 * clinician acting on a note whose transcript no longer matches it — turns
 * that describe superseded text, or a regenerated note built from the wrong
 * source.
 */

const invoke = vi.fn();
afterEach(()=>unsavedWork.abandon());
const createSignedUrl = vi.fn();

/** The draft row note_drafts will answer with. Set per test. */
let draftRow: Record<string, unknown> | null = null;
/** The new note that was started and never saved, when there is one. */
let newDraftRow: Record<string, unknown> | null = null;
/** Rows handed to .upsert(), so a test can assert a draft was written. */
const upserted: Array<{ table: string; row: unknown }> = [];
/** Tables a delete was issued against, so a test can assert a draft was removed. */
const deletedFrom: string[] = [];
let draftDeleteFails = false;
/** Makes the draft write fail, to prove the screen says so. */
let upsertFails = false;

/** Rows a table answers a list query with; empty unless a test sets them. */
const tableRows: Record<string, unknown[]> = {};
const activeClinician = vi.hoisted(() => ({ id: 'phys-1' }));
let delayedTemplates: Promise<unknown[]> | undefined;

/** A PostgREST-shaped builder that resolves to an empty result. */
function query(table?: string): Record<string, unknown> {
  const builder: Record<string, unknown> = {
    then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
      Promise.resolve(resolve({ data: tableRows[table ?? ''] ?? [], error: null })),
  };
  for (const method of [
    'select', 'insert', 'update', 'delete', 'upsert', 'eq', 'neq', 'is', 'in',
    'gt', 'gte', 'lt', 'lte', 'not', 'or', 'order', 'limit', 'range',
  ]) {
    builder[method] = () => builder;
  }
  if (table === 'note_templates' && delayedTemplates) {
    const pending = delayedTemplates;
    builder.then = (resolve: (value: unknown) => void) => pending.then(data => resolve({ data, error: null }));
  }
  builder.delete = () => {
    deletedFrom.push(table ?? '');
    if (table === 'new_note_drafts' && draftDeleteFails) {
      builder.then = (resolve: (value: unknown) => void) => resolve({ data: null, error: { message: 'offline' } });
    }
    return builder;
  };
  builder.single = async () => ({ data: null, error: null });
  // note_drafts is read with maybeSingle; everything else still answers empty.
  builder.maybeSingle = async () =>
    ({ data: table === 'note_drafts' ? draftRow : table === 'new_note_drafts' ? newDraftRow : null, error: null });
  builder.upsert = (row: unknown) => {
    upserted.push({ table: table ?? '', row });
    return {
      then: (resolve: (v: { error: { message: string } | null }) => unknown) =>
        Promise.resolve(resolve({ error: upsertFails ? { message: 'network' } : null })),
    };
  };
  return builder;
}

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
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

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: activeClinician.id } }) }));
const toastCalls: Array<{ title?: unknown; description?: unknown }> = [];
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: (call: { title?: unknown; description?: unknown }) => { toastCalls.push(call); } }) }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: vi.fn() }) }));
/** What the note screen last asked the dictation hook for, and what the hook reports back. */
let dictationOptions: { patientId?: string | null; aiConsent?: boolean; browserPreview?: boolean } = {};
let dictationError: string | null = null;
vi.mock('@/hooks/useVoiceDictation', () => ({
  useVoiceDictation: (options: typeof dictationOptions) => {
    dictationOptions = options;
    return {
      isListening: false,
      isTranscribing: false,
      error: dictationError,
      canRetryTranscription: false,
      retryTranscription: vi.fn(),
      transcript: '',
      interimTranscript: '',
      isSupported: true,
      toggleListening: vi.fn(),
      clearTranscript: vi.fn(),
    };
  },
}));

/** Whether this deployment lets the clinical-decision AI functions run. */
let clinicalFunctionsEnabled: boolean | null = false;
/** The patient's recorded AI consent, by chart id. Absent means none on file. */
const consentOnFile = new Set<string>();
const consentLookup = vi.fn(async (patientId: string) => ({ data: { active: consentOnFile.has(patientId) }, error: null }));
const transcribeMock = vi.fn();
vi.mock('@/lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/client')>()),
  // Draft persistence and presence now import api directly; use the same
  // in-memory transport as the legacy supabase alias.
  api: (await import('@/integrations/supabase/client')).supabase,
  fetchPatientAiConsent: (patientId: string) => consentLookup(patientId),
  transcribeAudio: (...args: unknown[]) => transcribeMock(...args),
  fetchAiBoundary: async () => clinicalFunctionsEnabled === null
    ? { data: null, error: { message: 'unavailable' } }
    : { data: { clinicalFunctionsEnabled }, error: null },
}));

const { NoteDetailView } = await import('./NoteDetailView');
const { resetAiClinicalFunctions } = await import('@/hooks/useAiClinicalFunctions');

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

it('keeps unsigned edits and navigation pending when a save fails',async()=>{
  const save=vi.fn().mockResolvedValue(false),back=vi.fn();
  render(<NoteDetailView note={{...baseNote,status:'draft'}} onBack={back} onSave={save}/>);
  const editor=await screen.findByLabelText(/^notes$/i);
  fireEvent.change(editor,{target:{value:'Local unsaved review'}});
  fireEvent.click(screen.getByRole('button',{name:'Back'}));
  expect(back).not.toHaveBeenCalled();
  await act(async()=>{await unsavedWork.decide('save');});
  expect(save).toHaveBeenCalledWith(expect.objectContaining({notes:'Local unsaved review',status:'draft'}),{stay:true});
  expect(back).not.toHaveBeenCalled();expect((editor as HTMLTextAreaElement).value).toBe('Local unsaved review');
  await act(async()=>{await unsavedWork.decide('discard');});
  expect(back).toHaveBeenCalledOnce();expect((editor as HTMLTextAreaElement).value).toBe(baseNote.notes);
});
it('does not offer a second save after explicit deletion succeeds',async()=>{
  const remove=vi.fn().mockResolvedValue(true),back=vi.fn();
  render(<NoteDetailView note={{...baseNote,status:'draft'}} onBack={()=>{void unsavedWork.request(back);}} onSave={noop} onDelete={remove}/>);
  fireEvent.change(await screen.findByLabelText(/^notes$/i),{target:{value:'Unconfirmed changes'}});
  fireEvent.click(screen.getByRole('button',{name:'Delete note'}));
  await waitFor(()=>expect(back).toHaveBeenCalledOnce());expect(unsavedWork.hasDirty()).toBe(false);
});

beforeEach(() => {
  for (const key of Object.keys(tableRows)) delete tableRows[key];
  toastCalls.length = 0;
  transcribeMock.mockReset();
  clinicalFunctionsEnabled = false;
  resetAiClinicalFunctions();
  consentOnFile.clear();
  consentLookup.mockClear();
  dictationError = null;
  dictationOptions = {};
  draftRow = null;
  newDraftRow = null;
  deletedFrom.length = 0;
  draftDeleteFails = false;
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
    expect(screen.getByText(/inferred from the wording/i)).toBeTruthy();
  });

  it('discards turns when the transcript they describe is edited', async () => {
    renderNote(withTurns);
    expect(screen.getByText(/2 turns/i)).toBeTruthy();

    const transcript = screen.getByPlaceholderText(/paste or edit the visit transcript/i);
    fireEvent.change(transcript, { target: { value: 'A completely different transcript.' } });

    // Turns that describe superseded text are worse than no turns — they read
    // as an attributed record of an encounter that no longer matches.
    await waitFor(() => expect(screen.queryByText(/2 turns/i)).toBeNull());
  });
});

describe('NoteDetailView — regeneration', () => {
  it('refuses to regenerate from a transcript too short to be one', async () => {
    renderNote({ ...baseNote, transcript: 'hi' });
    fireEvent.click(screen.getByRole('button', { name: /regenerate soap/i }));
    await waitFor(() => expect(invoke).not.toHaveBeenCalled());
  });

  it('prompts with speaker-labelled text when turns are available', async () => {
    invoke.mockResolvedValue({ data: { soap: 'SUBJECTIVE: regenerated' }, error: null });
    renderNote({
      ...baseNote,
      transcriptTurns: [{ speaker: 'clinician', text: 'What brings you in today?' }],
    });

    fireEvent.click(screen.getByRole('button', { name: /regenerate soap/i }));

    await waitFor(() => expect(invoke).toHaveBeenCalled());
    const body = invoke.mock.calls[0][1].body;
    expect(body.transcript).toContain('Doctor:');
    expect(body.patientId).toBe('pat-1');
  });

  it('falls back to the flat transcript when there are no turns', async () => {
    invoke.mockResolvedValue({ data: { soap: 'SUBJECTIVE: regenerated' }, error: null });
    renderNote(baseNote);

    fireEvent.click(screen.getByRole('button', { name: /regenerate soap/i }));

    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(invoke.mock.calls[0][1].body.transcript).toBe(baseNote.transcript);
  });

  it('accepts the SOAP note under any of the three backend response keys', async () => {
    // The edge function returns `soap`, the standalone server returns
    // `content`, and demo mode returns `soapNote`. Reading only one is how
    // regeneration silently failed on two of the three.
    for (const payload of [{ soap: 'A' }, { content: 'A' }, { soapNote: 'A' }]) {
      invoke.mockReset();
      invoke.mockResolvedValue({ data: payload, error: null });
      renderNote(baseNote);

      fireEvent.click(screen.getByRole('button', { name: /regenerate soap/i }));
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
    expect(screen.queryByRole('button', { name: /regenerate soap/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^approve$/i })).toBeNull();
    expect(screen.getByText(/signed and cannot be edited/i)).toBeTruthy();
    expect(screen.getByText('Approved')).toBeTruthy();
    expect(screen.getByTitle('Download Note PDF')).toBeTruthy();
  });
});

/**
 * A note has to be on somebody's chart.
 *
 * The manual note form asked for a patient by typing a name into a text box
 * and stored `patient_id: null`. What came out was a clinical note filed
 * against a string: not on any chart, invisible from the patient's record,
 * and indistinguishable from a note for a different person with a similar
 * name. A typo produced a note about nobody, and saving with the field blank
 * produced one titled "Unnamed Patient".
 *
 * The scribe never had this problem — it refuses to attach without a patient
 * — so every patientless note in the database came through this screen.
 */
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

describe('a note belongs to a chart', () => {
  it('offers no free-text patient name on a new note', () => {
    render(
      <NoteDetailView note={null} isNew onBack={noop} onSave={noop} patients={PATIENTS} />,
    );
    // Typing a name is what produced notes attached to nobody. The chart is
    // the only way to name a patient now.
    expect(screen.queryByLabelText(/patient name/i)).toBeNull();
    expect(screen.getByLabelText(/^patient$/i)).toBeTruthy();
  });

  it('will not save a new note before a chart is chosen', async () => {
    const onSave = vi.fn();
    render(
      <NoteDetailView note={null} isNew onBack={noop} onSave={onSave} patients={PATIENTS} />,
    );
    fireEvent.change(screen.getByLabelText(/chief complaint/i), {
      target: { value: 'Shoulder pain' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save note$/i }));
    await waitFor(() => expect(onSave).not.toHaveBeenCalled());
  });

  it('does not let a saved note be moved to a different chart', () => {
    renderNote(baseNote);
    // The note is already on Ada's chart. Repointing it would move a clinical
    // record between patients with no trace, which is the same hazard the
    // scribe's patient binding closes.
    expect(screen.queryByRole('combobox', { name: /^patient$/i })).toBeNull();
    expect(screen.getAllByText(/A Patient/).length).toBeGreaterThan(0);
  });

  it('names an editable note from its chart, not from stored text', async () => {
    // The note row says "A Patient"; the chart says Ada Okoye. The chart is
    // the record of who this is, so that is what shows and what a save writes.
    const onSave = vi.fn();
    render(
      <NoteDetailView note={baseNote} onBack={noop} onSave={onSave} patients={PATIENTS} />,
    );
    expect(screen.getAllByText('Ada Okoye').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /^save note$/i }));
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
    expect(screen.getAllByText('A Patient').length).toBeGreaterThan(0);
    expect(screen.queryByText('Ada Okoye')).toBeNull();
  });

  it('reads back the chart\'s name in the sign dialog, not stale form text', () => {
    // `baseNote.patientName` is \'A Patient\' — text stored on the note itself
    // — while the chart it is linked to (pat-1) is Ada Okoye. The main screen
    // already shows the chart's name (see \'names an editable note from its
    // chart\' above); the sign dialog has to agree, because a clinician who
    // reads a name here and signs is attesting to whoever the record actually
    // names. It used to read `formData.patientName`, which is seeded once from
    // the note and never re-synced to the chart, so a legacy note freshly
    // linked to the right chart could still read back the wrong one.
    render(
      <NoteDetailView note={baseNote} onBack={noop} onSave={noop} patients={PATIENTS} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /^sign and lock$/i }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Ada Okoye')).toBeTruthy();
    expect(within(dialog).queryByText('A Patient')).toBeNull();
  });

  it('asks a legacy note with no chart to be linked to one', () => {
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
    expect(screen.getByLabelText(/^patient$/i)).toBeTruthy();
    // The name it was written under is still shown, so the clinician knows
    // which chart to pick.
    expect(screen.getAllByText(/A Patient/).length).toBeGreaterThan(0);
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
    await waitFor(() => expect(screen.getByText(/saved elsewhere since/i)).toBeTruthy());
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


/**
 * Dictation into the note goes to the AI transcription service, which the
 * server refuses without the patient's recorded consent. It used to be sent
 * with no consent at all, so every dictation was a silent 403.
 */
describe('NoteDetailView — dictation consent', () => {
  it('passes the patient\'s recorded consent to the microphone and enables it', async () => {
    consentOnFile.add('pat-1');
    renderNote(baseNote);
    await waitFor(() => expect(dictationOptions.aiConsent).toBe(true));
    expect(dictationOptions.patientId).toBe('pat-1');
    expect((screen.getByRole('button', { name: /^dictate$/i }) as HTMLButtonElement).disabled).toBe(false);
    // Not asked for: the browser vendor's own speech service stays off.
    expect(dictationOptions.browserPreview ?? false).toBe(false);
  });

  it('turns the microphone off and says why when no consent is on file', async () => {
    renderNote(baseNote);
    await waitFor(() => expect(consentLookup).toHaveBeenCalledWith('pat-1'));
    await waitFor(() => expect(screen.getByText(/needs this patient's consent on file/i)).toBeTruthy());
    expect(dictationOptions.aiConsent).toBe(false);
    expect((screen.getByRole('button', { name: /^dictate$/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the dictation error instead of failing silently', async () => {
    dictationError = 'Record the patient\'s consent first (aiConsent).';
    consentOnFile.add('pat-1');
    renderNote(baseNote);
    expect((await screen.findByRole('alert')).textContent).toContain('Record the patient');
  });

  it('asks for a chart before a new note can be dictated', async () => {
    render(<NoteDetailView note={null} isNew onBack={noop} onSave={noop} patients={PATIENTS} />);
    expect(consentLookup).not.toHaveBeenCalled();
    expect(screen.getByText(/choose the patient's chart before dictating/i)).toBeTruthy();
    expect((screen.getByRole('button', { name: /^dictate$/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('reads the consent of the chart chosen for a new note', async () => {
    consentOnFile.add('pat-2');
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.releasePointerCapture = vi.fn();
    render(<NoteDetailView note={null} isNew onBack={noop} onSave={noop} patients={PATIENTS} />);
    fireEvent.keyDown(screen.getByRole('combobox', { name: /^patient$/i }), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: /Larsson/ }));

    await waitFor(() => expect(consentLookup).toHaveBeenCalledWith('pat-2'));
    await waitFor(() => expect(dictationOptions.aiConsent).toBe(true));
    expect(dictationOptions.patientId).toBe('pat-2');
  });
});


/**
 * The pilot drafts documentation only. Treatment and coding suggestions are
 * refused by the server unless the deployment enables them, so the note screen
 * offers them only when the server says they can run.
 */
describe('NoteDetailView — clinical-decision AI functions', () => {
  it.each([false, null])('does not offer treatment or coding suggestions when the deployment says %s', async (state) => {
    clinicalFunctionsEnabled = state;
    renderNote(baseNote);
    await waitFor(() => expect(consentLookup).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(screen.queryByText('AI Treatment Suggestions')).toBeNull();
    expect(screen.getByText(state === false ? /Clinical AI treatment suggestions are disabled/ : /Clinical AI availability has not been confirmed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Suggest ICD-10/i })).toBeNull();
  });

  it('offers them when the deployment enables them', async () => {
    clinicalFunctionsEnabled = true;
    renderNote(baseNote);
    expect(await screen.findByText('AI Treatment Suggestions')).toBeTruthy();
    // A Canadian practice (the default) is offered ICD-10-CA, never CPT (issue #10).
    expect(await screen.findByRole('button', { name: /Suggest ICD-10-CA Codes/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /CPT/i })).toBeNull();
  });
});


/**
 * Opening a draft note showed "Unsaved changes" straight away and never cleared
 * it. The saved baseline is set in the same commit that opens the note, the form
 * takes the note's text one render later, and the first autosave pass compared
 * the two, saw a difference that did not exist and marked the note unsaved.
 */
describe('NoteDetailView — the unsaved indicator', () => {
  it('opens nullable legacy text as a clean editor with no navigation prompt', async () => {
    renderNote({ ...baseNote, chiefComplaint: null, notes: null, transcript: null } as unknown as PatientNote);
    await waitFor(() => expect((screen.getByLabelText(/^notes$/i) as HTMLTextAreaElement).value).toBe(''));
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(unsavedWork.hasDirty()).toBe(false);
  });
  it('does not say "Unsaved changes" for a note that has just been opened', async () => {
    renderNote(baseNote);
    await waitFor(() => expect((screen.getByLabelText(/^notes$/i) as HTMLTextAreaElement).value).toBe(baseNote.notes));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    // ...and no draft was written for text nobody touched.
    expect(upserted).toEqual([]);
  });

  it('says it while text differs from the saved note, and stops when it is put back', async () => {
    renderNote(baseNote);
    const notes = await screen.findByLabelText(/^notes$/i) as HTMLTextAreaElement;
    await waitFor(() => expect(notes.value).toBe(baseNote.notes));
    fireEvent.change(notes, { target: { value: 'SUBJECTIVE: edited' } });
    await screen.findByText('Unsaved changes');
    fireEvent.change(notes, { target: { value: baseNote.notes } });
    await waitFor(() => expect(screen.queryByText('Unsaved changes')).toBeNull());
  });

  it('is not left unsaved when switching to another note', async () => {
    const view = renderNote(baseNote);
    await waitFor(() => expect((screen.getByLabelText(/^notes$/i) as HTMLTextAreaElement).value).toBe(baseNote.notes));
    view.rerender(<DemoModeProvider><NoteDetailView note={{ ...baseNote, id: 'note-2', notes: 'SUBJECTIVE: another patient' }} onBack={noop} onSave={noop} /></DemoModeProvider>);
    await waitFor(() => expect((screen.getByLabelText(/^notes$/i) as HTMLTextAreaElement).value).toBe('SUBJECTIVE: another patient'));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });
});


/**
 * Only saving removed the autosaved draft. A note signed straight from its
 * draft kept the draft row: Finish my day flags any note that has one, and the
 * next visit offered edits that were already in the signed text.
 */
describe('NoteDetailView — the autosaved draft after signing or rejecting', () => {
  async function sign() {
    fireEvent.click(screen.getByRole('button', { name: /^sign and lock$/i }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox'));
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: /^sign and lock$/i })); });
  }

  it('removes the draft once the note is signed', async () => {
    const onSave = vi.fn(async () => true);
    render(<NoteDetailView note={baseNote} onBack={noop} onSave={onSave} patients={PATIENTS} />);
    await waitFor(() => expect((screen.getByLabelText(/^notes$/i) as HTMLTextAreaElement).value).toBe(baseNote.notes));
    await sign();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    await waitFor(() => expect(deletedFrom).toContain('note_drafts'));
  });

  it('does not let a waiting autosave put the draft back after signing', async () => {
    const onSave = vi.fn(async () => true);
    render(<NoteDetailView note={baseNote} onBack={noop} onSave={onSave} patients={PATIENTS} />);
    const notes = await screen.findByLabelText(/^notes$/i) as HTMLTextAreaElement;
    await waitFor(() => expect(notes.value).toBe(baseNote.notes));
    fireEvent.change(notes, { target: { value: 'SUBJECTIVE: reviewed and corrected' } });
    await screen.findByText('Unsaved changes');
    // Signed inside the autosave delay: its timer is already waiting.
    await sign();
    await waitFor(() => expect(deletedFrom).toContain('note_drafts'));
    await new Promise(resolve => setTimeout(resolve, 3_500));
    expect(upserted.filter(u => u.table === 'note_drafts')).toEqual([]);
  }, 15_000);

  it('removes the draft when the note is rejected too', async () => {
    const onSave = vi.fn(async () => true);
    render(<NoteDetailView note={baseNote} onBack={noop} onSave={onSave} patients={PATIENTS} />);
    await waitFor(() => expect((screen.getByLabelText(/^notes$/i) as HTMLTextAreaElement).value).toBe(baseNote.notes));
    fireEvent.click(screen.getByRole('button', { name: /^reject$/i }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Wrong patient details' } });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: /^reject note$/i })); });
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    await waitFor(() => expect(deletedFrom).toContain('note_drafts'));
  });

  it('clears a draft left on a note that is already signed, without offering it back', async () => {
    draftRow = { note_id: 'note-1', chief_complaint: baseNote.chiefComplaint, notes: 'SUBJECTIVE: an old edit', transcript: baseNote.transcript, base_version: 1, updated_at: '2026-01-01T10:00:00Z' };
    render(<NoteDetailView note={{ ...baseNote, status: 'approved', signedAt: new Date('2026-01-02'), version: 2 }} onBack={noop} onSave={noop} patients={PATIENTS} />);
    await waitFor(() => expect(deletedFrom).toContain('note_drafts'));
    expect(screen.queryByText(/unsaved edits from an earlier session/i)).toBeNull();
    expect(upserted).toEqual([]);
  });

  it('keeps the draft while the note is only saved-as-draft text being edited', async () => {
    render(<NoteDetailView note={baseNote} onBack={noop} onSave={noop} patients={PATIENTS} />);
    const notes = await screen.findByLabelText(/^notes$/i) as HTMLTextAreaElement;
    await waitFor(() => expect(notes.value).toBe(baseNote.notes));
    fireEvent.change(notes, { target: { value: 'SUBJECTIVE: still being edited' } });
    await waitFor(() => expect(upserted.some(u => u.table === 'note_drafts')).toBe(true), { timeout: 6_000 });
    expect(deletedFrom).not.toContain('note_drafts');
  }, 15_000);
});


/**
 * Re-transcription sent the whole stored WAV in one request, and the endpoint
 * refuses bodies over 24 MB — about thirteen minutes. Anything longer failed.
 */
describe('NoteDetailView — re-transcribing a long recording', () => {
  const audioNote = { ...baseNote, audioPath: 'phys-1/encounter-audio/a.wav', audioDurationSeconds: 17 * 60, encounterLanguage: 'fr' };

  async function stubRecording(minutes: number) {
    const { encodeWav } = await import('@/lib/audio');
    const wav = encodeWav([new Int16Array(minutes * 60 * 16_000)]);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => wav })));
    return wav;
  }
  afterEach(() => vi.unstubAllGlobals());

  it('sends it in pieces under the request limit, in order, in the visit\'s language, and joins the text', async () => {
    const wav = await stubRecording(17);
    expect(wav.size).toBeGreaterThan(24 * 1024 * 1024);
    consentOnFile.add('pat-1');
    transcribeMock.mockImplementation(async (_blob: Blob, filename: string) => ({ data: { text: `words from ${filename}` }, error: null }));
    renderNote(audioNote);
    // The lookup has answered once dictation is offered.
    await waitFor(() => expect((screen.getByRole('button', { name: /^dictate$/i }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: /re-transcribe/i }));

    await waitFor(() => expect(transcribeMock).toHaveBeenCalledTimes(3));
    for (const [piece, , patient, language] of transcribeMock.mock.calls) {
      expect((piece as Blob).size).toBeLessThan(24 * 1024 * 1024);
      expect(patient).toBe('pat-1');
      expect(language).toBe('fr');
    }
    expect(transcribeMock.mock.calls.map(call => call[1])).toEqual(['recording-1.wav', 'recording-2.wav', 'recording-3.wav']);
    await waitFor(() => expect((screen.getByPlaceholderText(/paste or edit the visit transcript/i) as HTMLTextAreaElement).value)
      .toBe('words from recording-1.wav words from recording-2.wav words from recording-3.wav'));
  }, 30_000);

  it('stops at the first piece that fails and leaves the transcript as it was', async () => {
    await stubRecording(17);
    consentOnFile.add('pat-1');
    transcribeMock
      .mockResolvedValueOnce({ data: { text: 'first piece' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'Service unavailable', status: 503 } });
    renderNote(audioNote);
    await waitFor(() => expect((screen.getByRole('button', { name: /^dictate$/i }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: /re-transcribe/i }));
    await waitFor(() => expect(transcribeMock).toHaveBeenCalledTimes(2));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(transcribeMock).toHaveBeenCalledTimes(2);
    expect((screen.getByPlaceholderText(/paste or edit the visit transcript/i) as HTMLTextAreaElement).value).toBe(baseNote.transcript);
  }, 30_000);

  it('does not send the recording when no consent is on file', async () => {
    await stubRecording(1);
    renderNote(audioNote);
    await waitFor(() => expect(consentLookup).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /re-transcribe/i }));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(transcribeMock).not.toHaveBeenCalled();
  });
});

describe('NoteDetailView — speaker identification', () => {
  it('shows the real reason instead of guessing that the transcript is too short', async () => {
    consentOnFile.add('pat-1');
    invoke.mockResolvedValue({ data: null, error: { message: 'This patient withdrew consent for AI processing of their encounter.' } });
    renderNote(baseNote);
    await waitFor(() => expect((screen.getByRole('button', { name: /identify speakers/i }) as HTMLButtonElement).disabled).toBe(false));
    await waitFor(() => expect(consentLookup).toHaveBeenCalled());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /identify speakers/i })); });
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    // The toast is rendered by the mocked hook; assert what it was given.
    await waitFor(() => expect(toastCalls.some(call => /withdrew consent/.test(String(call.description)))).toBe(true));
    expect(toastCalls.some(call => /too short/.test(String(call.description)))).toBe(false);
  });

  it('does not keep a participant name the model supplied', async () => {
    consentOnFile.add('pat-1');
    invoke.mockResolvedValue({ data: { turns: [{ speaker: 'patient', text: 'It has been hurting since Tuesday.', participant: 'Dr Somebody' }] }, error: null });
    renderNote(baseNote);
    await waitFor(() => expect(consentLookup).toHaveBeenCalled());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /identify speakers/i })); });
    await screen.findByText(/1 turns/i);
    expect(screen.queryByText(/Dr Somebody/)).toBeNull();
  });
});

describe('NoteDetailView — the after-visit summary', () => {
  it('shows a failure as a failure, with a retry and no Download or Print', async () => {
    consentOnFile.add('pat-1');
    invoke.mockResolvedValue({ data: null, error: { message: 'The AI service is unavailable.' } });
    renderNote(baseNote);
    await waitFor(() => expect(consentLookup).toHaveBeenCalled());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /after-visit summary/i })); });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('The AI service is unavailable.');
    expect(within(dialog).getByText(/could not be made/i)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /download pdf/i })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /print summary/i })).toBeNull();

    invoke.mockResolvedValue({ data: { content: 'You were seen for a cough. Rest and fluids.' }, error: null });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: /try again/i })); });
    await within(dialog).findByText(/Rest and fluids/);
    expect((within(dialog).getByRole('button', { name: /download pdf/i }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(dialog).queryByText(/could not be made/i)).toBeNull();
  });
});


/**
 * A note is linked to the visit it documents, or Finish my day reports
 * "Encounter link unresolved" for ever. Unsigned notes can be linked here;
 * signed ones cannot (the database refuses), and are not offered it.
 */
describe('NoteDetailView — link to visit', () => {
  const visit = (id: string, status: string, at: string) => ({ id, patient_id: 'pat-1', scheduled_at: at, status, appointment_type: 'follow-up' });

  async function pickVisit(name: RegExp) {
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.releasePointerCapture = vi.fn();
    fireEvent.keyDown(await screen.findByRole('combobox', { name: /link to visit/i }), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name }));
  }

  it('offers the patient\'s seen visits of the note\'s day and saves the chosen one with the note', async () => {
    tableRows.appointments = [visit('appt-1', 'completed', '2026-01-01T15:00:00Z'), visit('appt-2', 'completed', '2026-01-01T19:00:00Z')];
    tableRows.patient_notes = [{ id: 'someone-elses-note', appointment_id: 'appt-1', status: 'soap_pending' }];
    const onSave = vi.fn(async (_note: unknown) => true);
    render(<NoteDetailView note={baseNote} onBack={noop} onSave={onSave} patients={PATIENTS} />);
    await pickVisit(/Visit at 14:00 \(follow-up\)/);
    // The visit another note already documents is not on offer.
    expect(screen.queryByRole('option', { name: /Visit at 10:00/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^save note$/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toMatchObject({ id: 'note-1', appointmentId: 'appt-2' });
  });

  it('shows nothing to link when the patient had no visit that day', async () => {
    renderNote(baseNote);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByRole('combobox', { name: /link to visit/i })).toBeNull();
  });

  it('does not offer a link on a signed note', async () => {
    tableRows.appointments = [visit('appt-2', 'completed', '2026-01-01T19:00:00Z')];
    render(<NoteDetailView note={{ ...baseNote, status: 'approved', signedAt: new Date('2026-01-02'), appointmentId: 'appt-9' }} onBack={noop} onSave={noop} patients={PATIENTS} />);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByRole('combobox', { name: /link to visit/i })).toBeNull();
  });

  it('links a new note to the only visit under way, visibly, and lets the clinician undo it', async () => {
    tableRows.appointments = [visit('appt-1', 'completed', '2026-09-29T13:00:00Z'), visit('appt-2', 'in-room', '2026-09-29T15:00:00Z')];
    const view = render(<NoteDetailView note={null} isNew onBack={noop} onSave={noop} patients={PATIENTS} />);
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.releasePointerCapture = vi.fn();
    fireEvent.keyDown(screen.getByRole('combobox', { name: /^patient$/i }), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: /Okoye/ }));
    const link = await screen.findByRole('combobox', { name: /link to visit/i });
    await waitFor(() => expect(link.textContent).toMatch(/Visit at \d\d:\d\d \(follow-up\)/));
    fireEvent.keyDown(link, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: /not linked to a visit/i }));
    await waitFor(() => expect(link.textContent).toMatch(/Not linked to a visit/));
    view.unmount();
  });

  it('asks a note linked to a video visit what happened on the call, and puts it at the top of the note', async () => {
    tableRows.appointments = [{ ...visit('appt-v', 'completed', '2026-01-01T15:00:00Z'), appointment_type: 'telehealth' }];
    const onSave = vi.fn(async (_note: unknown) => true);
    render(<NoteDetailView note={{ ...baseNote, appointmentId: 'appt-v' }} onBack={noop} onSave={onSave} patients={PATIENTS} />);
    const card = await screen.findByRole('region', { name: 'Virtual visit' });
    fireEvent.change(within(card).getByLabelText('Where the patient is'), { target: { value: 'home, Ottawa, Ontario' } });
    fireEvent.click(within(card).getByRole('checkbox', { name: /consented to a virtual visit/ }));
    fireEvent.click(within(card).getByRole('checkbox', { name: /identity/ }));
    fireEvent.click(within(card).getByRole('button', { name: 'Add to the note' }));
    const editor = screen.getByLabelText(/^notes$/i) as HTMLTextAreaElement;
    expect(editor.value).toBe([
      'Virtual visit (video).',
      'Patient location: home, Ottawa, Ontario.',
      'Consent to a virtual visit obtained. Patient identity confirmed.',
      '',
      'SUBJECTIVE: ...',
    ].join('\n'));
    fireEvent.click(screen.getByRole('button', { name: /^save note$/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toMatchObject({ appointmentId: 'appt-v', notes: editor.value });
  });

  it('asks nothing about a call for an in-person visit, or on a signed note', async () => {
    tableRows.appointments = [visit('appt-2', 'completed', '2026-01-01T19:00:00Z')];
    const view = render(<NoteDetailView note={{ ...baseNote, appointmentId: 'appt-2' }} onBack={noop} onSave={noop} patients={PATIENTS} />);
    await screen.findByRole('combobox', { name: /link to visit/i });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByRole('region', { name: 'Virtual visit' })).toBeNull();
    view.unmount();
    tableRows.appointments = [{ ...visit('appt-v', 'completed', '2026-01-01T15:00:00Z'), appointment_type: 'telehealth' }];
    render(<NoteDetailView note={{ ...baseNote, status: 'approved', signedAt: new Date('2026-01-02'), appointmentId: 'appt-v' }} onBack={noop} onSave={noop} patients={PATIENTS} />);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByRole('region', { name: 'Virtual visit' })).toBeNull();
  });

  it('does not guess between two visits under way', async () => {
    tableRows.appointments = [visit('appt-1', 'in-room', '2026-09-29T13:00:00Z'), visit('appt-2', 'checked-in', '2026-09-29T15:00:00Z')];
    render(<NoteDetailView note={null} isNew onBack={noop} onSave={noop} patients={PATIENTS} />);
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.releasePointerCapture = vi.fn();
    fireEvent.keyDown(screen.getByRole('combobox', { name: /^patient$/i }), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: /Okoye/ }));
    const link = await screen.findByRole('combobox', { name: /link to visit/i });
    expect(link.textContent).toMatch(/Not linked to a visit/);
  });

  it('clears a selected visit when switching to a chart without a visit', async () => {
    tableRows.appointments = [visit('appt-old', 'completed', '2026-09-29T13:00:00Z')];
    const onSave = vi.fn(async (_note: unknown) => true);
    render(<NoteDetailView note={null} isNew onBack={noop} onSave={onSave} patients={PATIENTS} />);
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.releasePointerCapture = vi.fn();
    const patient = screen.getByRole('combobox', { name: /^patient$/i });
    fireEvent.keyDown(patient, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: /Okoye/ }));
    await pickVisit(/Visit at/);
    tableRows.appointments = [];
    fireEvent.keyDown(patient, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: /Larsson/ }));
    expect(screen.queryByRole('combobox', { name: /link to visit/i })).toBeNull();
    fireEvent.change(screen.getByLabelText(/chief complaint/i), { target: { value: 'Synthetic visit' } });
    fireEvent.click(screen.getByRole('button', { name: /^save note$/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toMatchObject({ patientId: 'pat-2', appointmentId: undefined });
  });
});

/**
 * A new note has no row to keep unsaved text beside, so an idle sign-out, a
 * crash or a flat battery took the whole visit. It is kept in a table of its
 * own, and the note itself is still created only by Save.
 */
describe('a new note that is not saved yet', () => {
  const started = {
    id: 'draft-1', patient_id: 'pat-2', appointment_id: null, chief_complaint: 'Shoulder pain',
    notes: 'SUBJECTIVE: two weeks, after a fall', transcript: '', updated_at: '2026-09-02T15:00:00Z',
  };
  const newNote = (onSave: () => unknown = noop) =>
    render(<NoteDetailView note={null} isNew onBack={noop} onSave={onSave as never} patients={PATIENTS} />);

  it('is kept as it is typed, and says it is not on the chart', async () => {
    newNote();
    fireEvent.change(screen.getByLabelText(/^notes$/i), { target: { value: 'SUBJECTIVE: cough' } });
    await waitFor(() => expect(upserted.filter((u) => u.table === 'new_note_drafts')).toHaveLength(1), { timeout: 6_000 });
    expect(upserted[0]!.row).toMatchObject({ physician_id: 'phys-1', patient_id: null, notes: 'SUBJECTIVE: cough' });
    expect(await screen.findByText('Kept as you type. It goes on the chart when you save it.')).toBeTruthy();
    // Kept is not saved: leaving still asks, and only signing out does not lose it.
    expect(unsavedWork.hasDirty()).toBe(true);
    expect(unsavedWork.wouldBeLost()).toBe(false);
    expect(unsavedWork.hasKept()).toBe(true);
  }, 15_000);

  it('is offered back with its patient, and carries on in the same place', async () => {
    newDraftRow = started;
    newNote();
    expect(await screen.findByText('You started a note and did not save it')).toBeTruthy();
    expect(screen.getByText(/Shoulder pain · SUBJECTIVE: two weeks, after a fall/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue this note' }));
    expect((screen.getByLabelText(/^notes$/i) as HTMLTextAreaElement).value).toBe(started.notes);
    expect((screen.getByLabelText(/chief complaint/i) as HTMLInputElement).value).toBe('Shoulder pain');
    expect(screen.getByRole('combobox', { name: /^patient$/i }).textContent).toContain('Larsson');
    expect(screen.queryByText('You started a note and did not save it')).toBeNull();
    // What is on screen is what the server already holds.
    expect(unsavedWork.wouldBeLost()).toBe(false);
  });

  it('never puts the earlier text over what is being typed now', async () => {
    newDraftRow = started;
    newNote();
    await screen.findByText('You started a note and did not save it');
    fireEvent.change(screen.getByLabelText(/^notes$/i), { target: { value: 'Another patient' } });
    expect(screen.queryByRole('button', { name: 'Continue this note' })).toBeNull();
  });

  it('keeps an unlinked draft unlinked when a visit is now in progress', async () => {
    newDraftRow = started;
    tableRows.appointments = [{ id: 'today', patient_id: 'pat-2', scheduled_at: '2026-09-29T13:00:00Z', status: 'in-room', appointment_type: 'follow-up' }];
    newNote();
    fireEvent.click(await screen.findByRole('button', { name: 'Continue this note' }));
    const visit = await screen.findByRole('combobox', { name: /link to visit/i });
    expect(visit.textContent).toMatch(/Not linked to a visit/);
    expect(unsavedWork.wouldBeLost()).toBe(false);
  });

  it('can be thrown away', async () => {
    newDraftRow = started;
    newNote();
    await screen.findByText('You started a note and did not save it');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByText('You started a note and did not save it')).toBeNull());
    expect(deletedFrom).toContain('new_note_drafts');
  });

  it('stops being kept once the note is saved', async () => {
    newDraftRow = started;
    const onSave = vi.fn(async () => true);
    newNote(onSave);
    await screen.findByText('You started a note and did not save it');
    fireEvent.click(screen.getByRole('button', { name: 'Continue this note' }));
    fireEvent.click(screen.getByRole('button', { name: /^save note$/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    await waitFor(() => expect(deletedFrom).toContain('new_note_drafts'));
  });

  it('keeps the editor open and retries the same discard when recovery cleanup fails', async () => {
    newDraftRow = started;
    const back = vi.fn();
    render(<NoteDetailView note={null} isNew onBack={back} onSave={noop} patients={PATIENTS} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue this note' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    draftDeleteFails = true;
    await act(async () => { await unsavedWork.decide('discard'); });
    expect(back).not.toHaveBeenCalled();
    expect(unsavedWork.wouldBeLost()).toBe(true);
    expect((screen.getByLabelText(/^notes$/i) as HTMLTextAreaElement).value).toBe(started.notes);
    draftDeleteFails = false;
    await act(async () => { await unsavedWork.decide('discard'); });
    expect(deletedFrom.filter(table => table === 'new_note_drafts')).toHaveLength(2);
    expect(back).toHaveBeenCalledOnce();
  });
});

/**
 * Save asked for a patient and a reason for the visit; signing did not, and
 * locked "Not specified", an empty note, or a note on nobody's chart for good.
 */
describe('signing asks for what saving asks for', () => {
  const trySigning = () => fireEvent.click(screen.getByRole('button', { name: 'Review & sign' }));

  it.each([
    ['a patient', { patientId: undefined }, 'Choose a patient'],
    ['a reason for the visit', { chiefComplaint: ' ' }, 'Missing Information'],
    ['the note', { notes: '  ' }, 'This note is empty'],
  ])('does not open without %s, and says what is missing', async (_what, missing, title) => {
    render(<NoteDetailView note={{ ...baseNote, status: 'draft', ...missing } as PatientNote} onBack={noop} onSave={noop} patients={PATIENTS} />);
    await screen.findByLabelText(/^notes$/i);
    trySigning();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toastCalls.at(-1)?.title).toBe(title);
  });

  it('opens once nothing is missing', async () => {
    render(<NoteDetailView note={{ ...baseNote, status: 'draft' }} onBack={noop} onSave={noop} patients={PATIENTS} />);
    await screen.findByLabelText(/^notes$/i);
    trySigning();
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});

/**
 * The panels for a saved note stood above the only part of the screen that
 * scrolled. Together they are taller than a screen, so the note's own text was
 * below the edge with nothing to scroll.
 */
describe('reading a saved note', () => {
  it('scrolls the panels and the text together, and puts the text before the long tools', async () => {
    render(<NoteDetailView note={{ ...baseNote, status: 'draft' }} onBack={noop} onSave={noop} patients={PATIENTS} />);
    const text = await screen.findByLabelText(/^notes$/i);
    const next = screen.getByRole('button', { name: 'Finish this visit' });
    const tool = screen.getByText('Write from this visit');
    const page = text.closest('.overflow-y-auto');
    expect(page).toBeTruthy();
    expect(page!.contains(next)).toBe(true);
    expect(page!.contains(tool)).toBe(true);
    expect(next.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(text.compareDocumentPosition(tool) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('visit templates', () => {
  it('ignores templates that arrive after switching clinician accounts', async () => {
    let finish!: (rows: unknown[]) => void;
    delayedTemplates = new Promise(resolve => { finish = resolve; });
    const note = { ...baseNote, status: 'draft' as const };
    const view = () => <DemoModeProvider><NoteDetailView note={note} onBack={noop} onSave={noop} patients={PATIENTS} /></DemoModeProvider>;
    try {
      const screenView = renderRaw(view());
      await screen.findByLabelText(/^notes$/i);
      delayedTemplates = undefined;
      activeClinician.id = 'phys-2';
      tableRows.note_templates = [{ id: 'new', name: 'New account template' }];
      screenView.rerender(view());
      fireEvent.keyDown(screen.getByRole('button', { name: /templates/i }), { key: 'Enter' });
      expect(await screen.findByText('New account template')).toBeTruthy();
      await act(async () => finish([{ id: 'old', name: 'Old account template' }]));
      expect(screen.queryByText('Old account template')).toBeNull();
      expect(screen.getByText('New account template')).toBeTruthy();
    } finally {
      activeClinician.id = 'phys-1';
      delayedTemplates = undefined;
    }
  });
  it('offers visit templates on an empty new note and fills the note with blanks to complete', async () => {
    render(<NoteDetailView note={null} isNew onBack={noop} onSave={noop} patients={PATIENTS} />);
    const starters = screen.getByRole('group', { name: 'Start from a visit template' });
    for (const name of ['Annual health exam', 'Follow-up visit', 'Acute visit', 'Mental health visit', 'Prenatal visit']) {
      expect(within(starters).getByRole('button', { name })).toBeTruthy();
    }
    fireEvent.click(within(starters).getByRole('button', { name: 'Prenatal visit' }));
    const editor = screen.getByLabelText(/^notes$/i) as HTMLTextAreaElement;
    await waitFor(() => expect(editor.value).toContain('Gestational age: ***'));
    // Once the note has text, the starter row goes away.
    expect(screen.queryByRole('group', { name: 'Start from a visit template' })).toBeNull();
  });

  it('asks before a template touches text the doctor already wrote', async () => {
    renderNote({ ...baseNote, status: 'draft' });
    const editor = (await screen.findByLabelText(/^notes$/i)) as HTMLTextAreaElement;
    // Radix opens menus on keyboard or pointer-down, not a synthetic click.
    fireEvent.keyDown(screen.getByRole('button', { name: /templates/i }), { key: 'Enter' });
    fireEvent.click(await screen.findByText('Acute visit'));
    expect(await screen.findByText('This note already has text')).toBeTruthy();
    expect(editor.value).toBe(baseNote.notes);
    fireEvent.click(screen.getByRole('button', { name: 'Add below' }));
    await waitFor(() => expect(editor.value.startsWith(`${baseNote.notes}\n\nSUBJECTIVE:\nPresenting complaint: ***`)).toBe(true));
  });
});
