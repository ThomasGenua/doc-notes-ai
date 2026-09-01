// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup, fireEvent } from '@testing-library/react';
import type { CapturedAudio } from '@/hooks/useVoiceDictation';

/**
 * The ambient pipeline is the part of this screen that cannot be checked by
 * reading it: several effects coordinate through refs, and the ordering
 * depends on which dictation path is in use. What matters clinically is that
 * the note is generated from the whole transcript and that a partial draft
 * cannot be filed as a finished note.
 */

const invoke = vi.fn();
/** Rows handed to patient_notes.insert, so a test can assert what was stored. */
// Every insert, tagged with its table: the attach writes patient_notes, and
// the pilot metrics write pilot_metric_events through the same client.
const inserted: Array<{ table: string; row: unknown }> = [];
/** Templates the component will find. Set per test. */
let templateRows: unknown[] = [];
/** How many times the template list was fetched, to catch a re-fetch loop. */
let templateFetches = 0;
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    from: (table: string) => ({
      insert: (row: unknown) => {
        inserted.push({ table, row });
        return {
          select: () => ({ single: async () => ({ data: { id: 'note-1' }, error: null }) }),
          // The metric emitter awaits the insert directly (fire-and-forget,
          // checking only the error), so the builder must be thenable the way
          // the real client is.
          then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
        };
      },
      // The component reads note_templates on mount to populate the template
      // picker. Returning no rows leaves the SOAP default selected, which is
      // what these tests assert against.
      select: () => {
        // The template query filters archived rows, so the builder has to be
        // chainable past .eq() the way the real client is: .eq().is(). A mock
        // that only implements .eq() makes the query return undefined and the
        // picker silently falls back to SOAP — which looks like a template bug
        // rather than a mock that stopped matching the code.
        const result = async () => {
          if (table === 'note_templates') templateFetches++;
          return { data: table === 'note_templates' ? templateRows : null, error: null };
        };
        const chain = { is: result, then: (r: (v: unknown) => void) => result().then(r) };
        return { eq: () => chain };
      },
    }),
    storage: { from: () => ({ upload: async () => ({ data: { path: 'p' }, error: null }) }) },
  },
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'phys-1' } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

/** Drives the dictation hook by hand so the tests control the transcript. */
const dictation = {
  isListening: false,
  transcript: '',
  interimTranscript: '',
  isSupported: true,
  isTranscribing: false,
  mode: 'browser' as string,
  browserSupported: true,
  previewTranscript: '',
  audio: null as CapturedAudio | null,
  audioTooLarge: false,
  maxRetainedMinutes: 24,
  error: null as string | null,
  toggleListening: vi.fn(),
  // Must actually clear, as the real hook does. The component drains the
  // hook's transcript into its own state and then calls this; an inert stub
  // leaves the hook reporting text forever, and the pipeline correctly refuses
  // to generate from a transcript that has not finished arriving.
  clearTranscript: vi.fn(() => { dictation.transcript = ''; }),
  clearAudio: vi.fn(),
};
vi.mock('@/hooks/useVoiceDictation', () => ({ useVoiceDictation: () => dictation }));

// The live draft is exercised in its own suite; here it must simply not fire.
vi.mock('@/hooks/useLiveSoapDraft', () => ({
  useLiveSoapDraft: () => ({ isDrafting: false, reset: vi.fn() }),
}));

vi.mock('@/lib/api/client', () => ({
  fetchAiBoundary: async () => ({
    data: {
      gatewayHost: 'ai.gateway.lovable.dev',
      residesInCanada: false,
      acknowledged: true,
      defaultGateway: true,
      consentKind: 'cross-border',
      consentNotice:
        "I have obtained the patient's consent to record this encounter and send the recording — the patient's voice and what was said — to an AI service that processes data outside Canada, for transcription and note drafting.",
      consentNoticeVersion: '2026-08-24',
    },
    error: null,
  }),
  recordPatientAiConsent: async () => ({ data: { id: 'consent-event' }, error: null }),
}));

const { VoiceNoteGenerator } = await import('./VoiceNoteGenerator');

async function acceptConsent() {
  await act(async () => {
    fireEvent.click(screen.getByRole('checkbox', { name: /I have obtained/i }));
  });
}

function resetDictation() {
  Object.assign(dictation, {
    mode: 'browser',
    isListening: false,
    transcript: '',
    interimTranscript: '',
    isTranscribing: false,
    audio: null,
    audioTooLarge: false,
    error: null,
  });
}

beforeEach(() => {
  invoke.mockReset();
  resetDictation();
  inserted.length = 0;
  templateRows = [];
  templateFetches = 0;
  // Preferences persist across mounts by design, so one test's template
  // selection would otherwise be in force for every test after it.
  localStorage.clear();
  invoke.mockImplementation(async (name: string) => {
    if (name === 'diarize-transcript') {
      return {
        data: { turns: [{ speaker: 'clinician', text: 'What brings you in?' }] },
        error: null,
      };
    }
    if (name === 'voice-to-note') {
      return { data: { soapNote: 'SUBJECTIVE: chest tightness' }, error: null };
    }
    return { data: {}, error: null };
  });
});

afterEach(() => {
  // Explicit because testing-library only registers auto-cleanup when vitest
  // globals are on; without it each test mounts alongside the last one.
  cleanup();
  vi.clearAllMocks();
});

/** Simulates the hook reporting a state change and lets effects settle. */
async function applyDictation(patch: Partial<typeof dictation>, rerender: () => void) {
  await act(async () => {
    Object.assign(dictation, patch);
    rerender();
  });
}

describe('VoiceNoteGenerator — ambient pipeline', () => {
  it('does not generate while recording is still running', async () => {
    const { rerender } = render(<VoiceNoteGenerator />);
    await applyDictation(
      { isListening: true, transcript: 'patient reports chest tightness on exertion' },
      () => rerender(<VoiceNoteGenerator />),
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it('waits for server transcription to finish before generating', async () => {
    // On the server path the transcript arrives after recording ends. Firing on
    // the recording state alone would generate a note from an empty transcript.
    dictation.mode = 'server' as never;
    const { rerender } = render(<VoiceNoteGenerator />);
    await acceptConsent();
    const enableAmbient = () => rerender(<VoiceNoteGenerator />);

    // Ambient mode on, then record and stop while transcription is pending.
    await act(async () => {
      fireEvent.click(screen.getByRole('switch'));
    });
    await applyDictation({ isListening: true }, enableAmbient);
    await applyDictation({ isListening: false, isTranscribing: true }, enableAmbient);

    expect(invoke).not.toHaveBeenCalled();

    await applyDictation(
      { isTranscribing: false, transcript: 'patient reports chest tightness on exertion' },
      enableAmbient,
    );

    await waitFor(() => expect(invoke).toHaveBeenCalled());
    dictation.mode = 'browser' as never;
  });

  it('identifies speakers before generating, and generates from the turns', async () => {
    const { rerender } = render(<VoiceNoteGenerator />);
    await acceptConsent();
    const update = () => rerender(<VoiceNoteGenerator />);

    await act(async () => { fireEvent.click(screen.getByRole('switch')); });
    await applyDictation({ isListening: true }, update);
    await applyDictation(
      { isListening: false, transcript: 'What brings you in? It has been hurting since Tuesday.' },
      update,
    );

    await waitFor(() => {
      const called = invoke.mock.calls.map((c) => c[0]);
      expect(called).toContain('diarize-transcript');
      expect(called).toContain('voice-to-note');
    });

    const order = invoke.mock.calls.map((c) => c[0]);
    expect(order.indexOf('diarize-transcript')).toBeLessThan(order.indexOf('voice-to-note'));

    // Speaker labels sharpen the note: the same sentence is history-taking from
    // the clinician and a symptom report from the patient.
    const soapCall = invoke.mock.calls.find((c) => c[0] === 'voice-to-note');
    expect(soapCall![1].body.transcript).toContain('Clinician:');
  });

  it('still generates when speaker identification fails', async () => {
    // Diarization is an aid, not a prerequisite. A failure there must not cost
    // the clinician the note.
    invoke.mockImplementation(async (name: string) => {
      if (name === 'diarize-transcript') return { data: null, error: new Error('down') };
      return { data: { soapNote: 'SUBJECTIVE: ...' }, error: null };
    });

    const { rerender } = render(<VoiceNoteGenerator />);
    await acceptConsent();
    const update = () => rerender(<VoiceNoteGenerator />);

    await act(async () => { fireEvent.click(screen.getByRole('switch')); });
    await applyDictation({ isListening: true }, update);
    await applyDictation({ isListening: false, transcript: 'a long enough transcript to work with' }, update);

    await waitFor(() =>
      expect(invoke.mock.calls.some((c) => c[0] === 'voice-to-note')).toBe(true),
    );
  });

  it('generates once, not once per render', async () => {
    const { rerender } = render(<VoiceNoteGenerator />);
    await acceptConsent();
    const update = () => rerender(<VoiceNoteGenerator />);

    await act(async () => { fireEvent.click(screen.getByRole('switch')); });
    await applyDictation({ isListening: true }, update);
    await applyDictation({ isListening: false, transcript: 'a long enough transcript to work with' }, update);

    await waitFor(() =>
      expect(invoke.mock.calls.filter((c) => c[0] === 'voice-to-note')).toHaveLength(1),
    );

    // Extra renders must not re-trigger the pipeline.
    await applyDictation({}, update);
    await applyDictation({}, update);
    expect(invoke.mock.calls.filter((c) => c[0] === 'voice-to-note')).toHaveLength(1);
  });
});

describe('VoiceNoteGenerator — recording state', () => {
  it('will not start a recording until consent is recorded', () => {
    render(<VoiceNoteGenerator />);
    expect((screen.getByRole('button', { name: /Start Recording/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('checkbox', { name: /I have obtained/i })).toBeTruthy();
  });

  it('warns when a recording was too long to keep', async () => {
    const { rerender } = render(<VoiceNoteGenerator />);
    await applyDictation({ audioTooLarge: true }, () => rerender(<VoiceNoteGenerator />));
    expect(screen.getByText(/was not kept/i)).toBeTruthy();
  });

  it('surfaces a dictation error rather than failing silently', async () => {
    const { rerender } = render(<VoiceNoteGenerator />);
    await applyDictation(
      { error: 'Microphone access is blocked.' },
      () => rerender(<VoiceNoteGenerator />),
    );
    expect(screen.getByText(/microphone access is blocked/i)).toBeTruthy();
  });

  it('says the recording is transcribed on stop, and that the live text is a preview', async () => {
    // Server transcription is now the path for every browser, so the old copy
    // ("this browser has no live speech recognition") was wrong for everyone.
    // Where recognition exists the clinician does see words appearing — they
    // just are not what the note is generated from.
    dictation.mode = 'server';
    dictation.browserSupported = true;
    const { unmount } = render(<VoiceNoteGenerator />);
    expect(screen.getByText(/transcribed for the note when you stop/i)).toBeTruthy();
    unmount();

    dictation.browserSupported = false;
    render(<VoiceNoteGenerator />);
    expect(screen.getByText(/recorded and transcribed when you stop/i)).toBeTruthy();

    dictation.mode = 'browser';
    dictation.browserSupported = true;
  });

  it('labels the live text as a preview rather than as the transcript', async () => {
    dictation.mode = 'server';
    dictation.isListening = true;
    dictation.previewTranscript = 'patient reports chest pain';
    render(<VoiceNoteGenerator />);

    expect(screen.getByText(/live preview/i)).toBeTruthy();
    expect(screen.getByText(/patient reports chest pain/i)).toBeTruthy();

    dictation.isListening = false;
    dictation.previewTranscript = '';
    dictation.mode = 'browser';
  });
});

describe('VoiceNoteGenerator — templates and language', () => {
  const PHYSIO_ROW = {
    id: 'tpl-1',
    name: 'Physiotherapy assessment',
    template_type: 'general',
    is_default: false,
    sections: [
      { heading: 'History', role: 'subjective' },
      { heading: 'Impression', role: 'assessment' },
      { heading: 'Management Plan', role: 'plan' },
    ],
  };

  it('reads the template list once, however many times it re-renders', async () => {
    // Keyed on the user object rather than the id, this effect re-runs on every
    // render and each run sets a new array, which causes the next render — an
    // unbounded fetch loop against the database that looks, from the screen,
    // like the page is merely slow.
    const { rerender } = render(<VoiceNoteGenerator />);
    for (let i = 0; i < 5; i++) {
      await act(async () => { rerender(<VoiceNoteGenerator />); });
    }
    expect(templateFetches).toBe(1);
  });

  it('sends the selected template and language, and splits the answer on its headings', async () => {
    // Selected through the stored preference rather than by driving the
    // Radix select, because that is the path a clinician takes on every visit
    // after the first — and it exercises the same read.
    localStorage.setItem(
      'scribe_preferences_v1',
      JSON.stringify({ templateId: 'tpl-1', encounterLanguage: 'ar', noteLanguage: 'fr' }),
    );
    templateRows = [PHYSIO_ROW];
    invoke.mockImplementation(async (name: string) => {
      if (name === 'voice-to-note') {
        return {
          data: {
            soapNote:
              'History:\nDeux semaines de douleur.\n\n' +
              'Impression:\nTendinopathie de la coiffe.\n\n' +
              'Management Plan:\nRenforcement excentrique.',
          },
          error: null,
        };
      }
      return { data: {}, error: null };
    });

    const patient = {
      id: 'pat-1',
      firstName: 'Ada',
      lastName: 'Okoye',
      allergies: [] as string[],
      medicalHistory: [] as string[],
      currentMedications: [] as string[],
      createdAt: new Date('2020-01-01'),
      updatedAt: new Date('2020-01-01'),
    };
    const props = {
      patients: [patient],
      patientContext: { id: patient.id, name: 'Ada Okoye' },
      appointmentId: 'appt-1',
    };
    const { rerender } = render(<VoiceNoteGenerator {...props} />);
    await waitFor(() => expect(templateFetches).toBe(1));
    await acceptConsent();
    rerender(<VoiceNoteGenerator {...props} />);

    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/speak or type/i), {
        target: { value: 'patient reports two weeks of shoulder pain' },
      });
    });
    rerender(<VoiceNoteGenerator {...props} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /generate .* note/i }));
    });

    await waitFor(() => expect(invoke).toHaveBeenCalledWith('voice-to-note', expect.anything()));
    const body = (invoke.mock.calls.find((c) => c[0] === 'voice-to-note')![1] as any).body;

    // The template's headings, not SOAP. This is the whole gap being closed:
    // before, these three names could not reach the model at all.
    expect(body.sections.map((s: { heading: string }) => s.heading)).toEqual([
      'History', 'Impression', 'Management Plan',
    ]);
    expect(body.noteLanguage).toBe('fr');

    // And the answer is split on those same headings, so the roles the
    // template declared reach the structured fields.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /attach to encounter/i }));
    });
    const noteInserts = () => inserted.filter((i) => i.table === 'patient_notes');
    await waitFor(() => expect(noteInserts().length).toBe(1));
    const row = noteInserts()[0]!.row as any;

    // The pilot instrumentation rode along: a drafted event when the note was
    // generated, an attached event carrying the new note's id, and the AI
    // draft preserved verbatim on the note for the acceptance diff at
    // approval. Asserted here so removing the instrumentation is a visible
    // decision rather than an accident.
    const metricEvents = inserted
      .filter((i) => i.table === 'pilot_metric_events')
      .map((i) => (i.row as { event: string }).event);
    expect(metricEvents).toEqual(['note_drafted', 'note_attached']);
    expect(row.patient_id).toBe('pat-1');
    expect(row.appointment_id).toBe('appt-1');
    expect(row.ai_draft).toBeTruthy();
    expect(row.sections.map((s: { heading: string }) => s.heading)).toEqual([
      'History', 'Impression', 'Management Plan',
    ]);
    expect(row.diagnosis).toContain('Tendinopathie de la coiffe.');
    expect(row.treatment_plan).toBe('Renforcement excentrique.');
    expect(row.template_name).toBe('Physiotherapy assessment');
    expect(row.encounter_language).toBe('ar');
    expect(row.note_language).toBe('fr');
  });

  it('warns rather than showing empty sections when the model ignores the structure', async () => {
    invoke.mockImplementation(async (name: string) =>
      name === 'voice-to-note'
        ? { data: { soapNote: 'The patient is well and needs no follow-up.' }, error: null }
        : { data: {}, error: null },
    );

    const { rerender } = render(<VoiceNoteGenerator />);
    await acceptConsent();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/speak or type/i), {
        target: { value: 'patient is well' },
      });
    });
    rerender(<VoiceNoteGenerator />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /generate .* note/i }));
    });

    // The text still appears — it is what the model wrote about this encounter
    // — but it must not be presented as a completed structured note, and the
    // warning has to outlast a toast.
    await waitFor(() =>
      expect(screen.getByText(/patient is well and needs no follow-up/i)).toBeTruthy(),
    );
    expect(screen.getByText(/did not use the/i)).toBeTruthy();
    expect(screen.getByText(/has not been split into sections/i)).toBeTruthy();
  });
});
