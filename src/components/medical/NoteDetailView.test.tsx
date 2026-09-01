// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import type { PatientNote } from '@/types/medical';

/**
 * Covers the parts of this screen the ambient scribe added: retained audio,
 * re-transcription, and speaker turns. The risk being guarded against is a
 * clinician acting on a note whose transcript no longer matches it — turns
 * that describe superseded text, or a regenerated note built from the wrong
 * source.
 */

const invoke = vi.fn();
const createSignedUrl = vi.fn();

/** A PostgREST-shaped builder that resolves to an empty result. */
function query(): Record<string, unknown> {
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
  builder.maybeSingle = async () => ({ data: null, error: null });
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
    from: () => query(),
    rpc: async () => ({ data: null, error: null }),
  },
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'phys-1' } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useAuditLog', () => ({ useAuditLog: () => ({ logAction: vi.fn() }) }));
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
    expect(body.transcript).toContain('Clinician:');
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
    fireEvent.click(screen.getByRole('button', { name: /^save/i }));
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
    expect(screen.getAllByText('A Patient').length).toBeGreaterThan(0);
    expect(screen.queryByText('Ada Okoye')).toBeNull();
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
