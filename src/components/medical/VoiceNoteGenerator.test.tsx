// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { Blob as NodeBlob } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import type { CapturedAudio } from '@/hooks/useVoiceDictation';
import { DesktopContext } from '@/hooks/useDesktop';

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
const updated: Array<{ table: string; row: unknown }> = [];
/** Templates the component will find. Set per test. */
let templateRows: unknown[] = [];
/** Rows the recovery prompt will find. Set per test. */
let recordingRows: unknown[] = [];
let recordingReconcileError: { message: string; status: number } | null = null;
let recordingReserveError: { message: string; status: number } | null = null;
/** What `profiles` returns, so a test can put a saved note style in front of the screen. */
let profileRow: Record<string, unknown> | null = null;
/** Today's visits for the chosen patient, as the appointments table answers. */
let appointmentRows: unknown[] = [];
/** How many times appointments were read, to prove a scheduled encounter does not look. */
let appointmentReads = 0;
/** When set, the appointments read waits for it — a visit lookup still in flight. */
let appointmentGate: Promise<void> | null = null;
/** Every request the workspace made, so a test can see which visit it was scoped to. */
const workspaceRequests: Array<{ path: string; body: Record<string, unknown> }> = [];
/** How many times the template list was fetched, to catch a re-fetch loop. */
let templateFetches = 0;
/**
 * What the note insert should fail with, when a test wants it to fail.
 *
 * A PLAIN object rather than an `Error`, because that is what the API client
 * resolves `error` to (`ApiError` in src/lib/api/client.ts) and the screen
 * rethrows it unchanged. A mock that threw a real `Error` here would let a
 * call site pass that cannot work against the actual client.
 */
let noteInsertError: { message: string; status?: number } | null = null;
const noteSave = vi.fn<() => Promise<{ data: { id: string } | null; error: { message: string } | null }>>();
const storageRemove = vi.fn<(_keys: string[]) => Promise<{ error: { message: string } | null }>>();
const transcribe = vi.fn<() => Promise<{ data: { text: string } | null; error: { message: string } | null }>>();
const toastMock = vi.fn();
const persistenceEvents: string[] = [];
let workspaceVersion = 0;
/** The patient's earlier signed notes and consent directives, as the scribe reads them for background. */
let signedNoteRows: Array<{ created_at: string; notes: string; sections: unknown }> = [];
let directiveRows: Array<{ effective_on: string; withdrawn_on: string | null }> = [];
let flushCaptured: ((chunks: Int16Array[], seconds: number) => Promise<boolean>) | null = null;
/** What the screen last asked the dictation hook for. */
let dictationOptions: { browserPreview?: boolean; aiConsent?: boolean } = {};
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    from: (table: string) => ({
      insert: (row: unknown) => {
        inserted.push({ table, row });
        return {
          select: () => ({
            single: async () => table === 'patient_notes' ? noteSave() : { data: { id: 'rec-captured' }, error: null },
          }),
          // The metric emitter awaits the insert directly (fire-and-forget,
          // checking only the error), so the builder must be thenable the way
          // the real client is.
          then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
        };
      },
      /** Rows handed to .update(), so a test can assert a recording was closed. */
      update: (row: unknown) => {
        updated.push({ table, row });
        const chain: Record<string, unknown> = {
          then: (r: (v: { error: null }) => void) => r({ error: null }),
        };
        for (const method of ['eq', 'is', 'in']) chain[method] = () => chain;
        return chain;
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
          if (table === 'encounter_recordings') return { data: recordingRows, error: null };
          if (table === 'appointments') { appointmentReads++; if (appointmentGate) await appointmentGate; return { data: appointmentRows, error: null }; }
          if (table === 'profiles') return { data: profileRow, error: null };
          if (table === 'consent_directives') return { data: directiveRows, error: null };
          if (table === 'patient_notes') return { data: signedNoteRows, error: null };
          return { data: table === 'note_templates' ? templateRows : null, error: null };
        };
        // Chainable without limit. The builder previously stopped after one
        // .eq(), so the moment a query grew a second filter it returned
        // undefined and the screen behaved as though the table were empty —
        // which reads as a component bug rather than a mock that fell behind.
        const chain: Record<string, unknown> = {
          then: (r: (v: unknown) => void) => result().then(r),
          // The note-style hook ends its query with .maybeSingle(). Without it
          // the builder returns undefined mid-effect and React reports an
          // unhandled rejection from a hook these tests are not about.
          // `profiles` has no rows here, which reads as the default style.
          maybeSingle: result,
        };
        for (const method of ['eq', 'is', 'in', 'gte', 'lt', 'not', 'or', 'order', 'limit']) {
          chain[method] = () => chain;
        }
        return chain;
      },
    }),
    storage: {
      from: () => ({
        upload: async () => ({ data: { path: 'seg-key' }, error: null }),
        createSignedUrl: async () => ({ data: { signedUrl: 'https://signed.example/seg' }, error: null }),
        remove: (keys: string[]) => storageRemove(keys),
      }),
    },
  },
}));

/** One object, not a fresh one per render: an unstable user re-runs effects. */
const SESSION = { user: { id: 'phys-1' } };
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => ({ isDemoMode: false }) }));
/** Whether this deployment runs the clinical-decision AI functions. Off, as in the pilot, unless a test says otherwise. */
const clinicalAi = vi.hoisted(() => ({ enabled: false as boolean | null }));
vi.mock('@/hooks/useAiClinicalFunctions', () => ({ useAiClinicalFunctions: () => clinicalAi.enabled }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => SESSION }));
/** The practice's billing jurisdiction. Canada unless a test says otherwise. */
const practice = vi.hoisted(() => ({ code: 'CA' as 'CA' | 'US' }));
vi.mock('@/hooks/usePracticeJurisdiction', async () => {
  const { jurisdictionOf } = await import('@/lib/jurisdiction');
  return {
    usePracticeJurisdiction: () => ({ code: practice.code, jurisdiction: jurisdictionOf(practice.code), loading: false }),
  };
});
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: toastMock }) }));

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
  // Releasing an encounter abandons the audio captured for that patient, so
  // the screen calls this on the way out.
  discardFailedRecording: vi.fn(),

  // The scribe's recording controls. `recordingState` is null by default and
  // derived from isListening below, so the tests that predate the state
  // machine keep driving the screen the way they always did; a test that cares
  // about pausing or an interruption sets it explicitly.
  recordingState: null as string | null,
  interruption: null as string | null,
  lowInput: false,
  capturedSeconds: 0,
  elapsedSeconds: 0,
  previewUnavailableForDevice: false,
  flushFailed: false,
  isSavingRecovery: false,
  retryRecoverySave: vi.fn(),
  clearRecoveryAudio: vi.fn(),
  canRetryTranscription: false,
  retryTranscription: vi.fn(),
  pauseListening: vi.fn(),
  resumeListening: vi.fn(),
};
vi.mock('@/hooks/useVoiceDictation', () => ({
  useVoiceDictation: (options: { onFlushSegment: typeof flushCaptured; browserPreview?: boolean; aiConsent?: boolean }) => {
    flushCaptured = options.onFlushSegment;
    dictationOptions = options;
    return ({
      ...dictation,
      recordingState: dictation.recordingState ?? (dictation.isListening ? 'recording' : 'ready'),
      isRecording: dictation.recordingState
        ? dictation.recordingState === 'recording'
        : dictation.isListening,
    });
  },
}));

// The live draft is exercised in its own suite; here it must simply not fire.
vi.mock('@/hooks/useLiveSoapDraft', () => ({
  useLiveSoapDraft: () => ({ isDrafting: false, reset: vi.fn() }),
}));

/** What the saved-visit service answers to a load. Set per test. */
let workspaceLoad: { data: unknown; error: { status?: number; message: string } | null } = { data: null, error: null };
vi.mock('@/lib/api/client', () => ({
  apiPost: async (path: string, body: Record<string, unknown>) => {
    workspaceRequests.push({ path, body });
    if (path === '/scribe/recordings/reconcile') return recordingReconcileError
      ? { data: null, error: recordingReconcileError }
      : { data: { verified: true, keys: body.expectedKeys }, error: null };
    if (path === '/scribe/recordings/reserve') return recordingReserveError
      ? { data: null, error: recordingReserveError }
      : { data: { verified: true, uploadId: 'synthetic-upload', key: 'seg-key', keys: [...body.priorKeys as string[], 'seg-key'] }, error: null };
    if (path === '/scribe/recordings/close') {
      // Simulate the server cleanup boundary; production sends only identity,
      // never a client-provided object list or generic pointer update.
      const source = recordingRows.find(row => (row as { id: string }).id === body.recordingId) as { segment_keys: string[] } | undefined;
      const result = await storageRemove(source?.segment_keys ?? ['seg-key']);
      if (result.error) return { data: null, error: result.error };
      updated.push({ table: 'encounter_recordings', row: { status: body.status } });
      return { data: { closed: true }, error: null };
    }
    if (path.endsWith('/load')) return workspaceLoad;
    if (path.endsWith('/takeover')) {
      // The row as the other device left it, now owned by this session.
      const remote = workspaceLoad.data as { version: number };
      return { data: { ...remote, owner_session: body.sessionId, version: remote.version + 1 }, error: null };
    }
    if (path.endsWith('/list')) return { data: [], error: null };
    if (path.endsWith('/attach')) {
      inserted.push({ table: 'patient_notes', row: body.note });
      const result = await noteSave();
      if (result.error) return result;
      return { data: { id: 'workspace-1', note_id: result.data?.id, version: ++workspaceVersion, owner_session: body.sessionId, state: 'attached' }, error: null };
    }
    return { data: { id: 'workspace-1', payload: body.payload, version: ++workspaceVersion, owner_session: body.sessionId, state: path.endsWith('/discard') ? 'discarded' : 'active' }, error: null };
  },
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
      clinicalFunctionsEnabled: false,
    },
    error: null,
  }),
  recordPatientAiConsent: async () => ({ data: { id: 'consent-event' }, error: null }),
  transcribeAudio: () => transcribe(),
}));

const { VoiceNoteGenerator } = await import('./VoiceNoteGenerator');

/**
 * The encounter these pipeline tests run inside.
 *
 * They are about ordering — that generation waits for the transcript, runs
 * once, survives a failed diarization — and not about who the patient is. They
 * used to render with no patient at all, which is a state the screen no longer
 * offers: consent is cross-border processing consent for a named patient, and
 * the microphone is refused until there is one. Binding them to a patient is
 * what a clinician's session actually looks like.
 */
const ENCOUNTER = { patientContext: { id: 'pat-pipeline', name: 'Rae Nkemdirim' } };

async function acceptConsent() {
  // Wait for it to be tickable. With a patient bound, ScribeConsent holds the
  // box disabled until the AI processing notice has loaded — there is no
  // consent to give until the clinician can read what they are consenting to.
  // Clicking through that leaves the box unticked and every later assertion
  // failing somewhere else.
  const box = screen.getByRole('checkbox', { name: /I have obtained/i });
  await waitFor(() => expect(box.hasAttribute('disabled')).toBe(false));
  await act(async () => {
    fireEvent.click(box);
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
    recordingState: null,
    interruption: null,
    lowInput: false,
    capturedSeconds: 0,
    elapsedSeconds: 0,
    previewUnavailableForDevice: false,
    flushFailed: false,
    isSavingRecovery: false,
    canRetryTranscription: false,
  });
}

beforeEach(() => {
  clinicalAi.enabled = false;
  practice.code = 'CA';
  appointmentRows = [];
  appointmentReads = 0;
  appointmentGate = null;
  workspaceRequests.length = 0;
  workspaceVersion = 0;
  workspaceLoad = { data: null, error: null };
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  invoke.mockReset();
  resetDictation();
  inserted.length = 0;
  updated.length = 0;
  templateRows = [];
  signedNoteRows = [];
  directiveRows = [];
  recordingRows = [];
  recordingReconcileError = null;
  recordingReserveError = null;
  profileRow = null;
  templateFetches = 0;
  noteInsertError = null;
  flushCaptured = null;
  persistenceEvents.length = 0;
  noteSave.mockReset().mockImplementation(async () => {
    if (noteInsertError) return { data: null, error: noteInsertError };
    persistenceEvents.push('saved');
    return { data: { id: 'note-1' }, error: null };
  });
  storageRemove.mockReset().mockImplementation(async () => {
    persistenceEvents.push('deleted');
    return { error: null };
  });
  transcribe.mockReset().mockResolvedValue({ data: { text: 'recovered speech from the encounter' }, error: null });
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
  vi.unstubAllGlobals();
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
  it('finds a live question without inserting interim speech into the saved transcript', async () => {
    const view = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    const update = () => view.rerender(<VoiceNoteGenerator {...ENCOUNTER} />);
    await applyDictation(
      {
        isListening: true,
        previewTranscript: 'Synthetic concern. ',
        interimTranscript: 'When is follow-up?',
      },
      update,
    );
    const prompts = screen.getByText('Live visit prompts').closest('section')!;
    fireEvent.click(prompts.querySelector('button')!);
    fireEvent.click(screen.getByRole('button', { name: 'When is follow-up?' }));
    expect(window.getSelection()?.toString().trim()).toBe('When is follow-up?');
    expect(view.container.querySelector<HTMLTextAreaElement>('#transcript')?.value).toBe('');
    expect(invoke.mock.calls.some((c) => c[0] === 'voice-to-note')).toBe(false);
    await applyDictation(
      { isListening: false, previewTranscript: '', interimTranscript: '', transcript: 'Final text only.' },
      update,
    );
    expect(view.container.querySelector<HTMLTextAreaElement>('#transcript')?.value).toBe('Final text only.');
    expect(screen.queryByText('When is follow-up?')).toBeNull();
  });
  it('keeps a single capture style control when the visit and bookmark workspace change', async () => {
    const view = render(<VoiceNoteGenerator />);
    for (const id of ['first', 'second', 'third']) {
      await act(async () => {
        view.rerender(<VoiceNoteGenerator patientContext={{id, name: 'Test patient'}} />);
      });
      expect(screen.getAllByRole('group', {name:'Capture style'})).toHaveLength(1);
    }
  });
  it('keeps the cross-app clipboard handoff out of the web experience', () => {
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    expect(screen.queryByRole('button', { name: /Copy transcript for another app/i })).toBeNull();
  });

  // Ambient mode asked for billing codes on every stop — sending the finished
  // note to the AI service, with a disclosure recorded against the patient —
  // and read the answer under names the function does not return, so in the
  // pilot nothing was ever shown. The note screen treats coding as a
  // clinical-decision function and shows it only where those are on; so does this.
  async function ambientVisit() {
    const utils = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    const update = () => utils.rerender(<VoiceNoteGenerator {...ENCOUNTER} />);
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: /ambient scribe mode/i })); });
    await applyDictation({ isListening: true }, update);
    await applyDictation({ isListening: false, transcript: 'Sore throat for two days, no fever.' }, update);
    await waitFor(() => expect(invoke.mock.calls.some((c) => c[0] === 'voice-to-note')).toBe(true));
    return utils;
  }

  it('copies only an explicitly requested reviewed transcript in the desktop client', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const desktop = { available: true, ready: true, error: '', unlock: async () => {} };
    const utils = render(
      <DesktopContext.Provider value={desktop}>
        <VoiceNoteGenerator {...ENCOUNTER} />
      </DesktopContext.Provider>,
    );
    await acceptConsent();
    const transcript = 'Patient reports a headache since yesterday.';
    fireEvent.change(utils.container.querySelector('#transcript')!, { target: { value: transcript } });
    const copy = screen.getByRole('button', { name: /Copy transcript for another app/i });
    expect(copy.hasAttribute('disabled')).toBe(false);
    expect(writeText).not.toHaveBeenCalled();

    fireEvent.click(copy);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(transcript));
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Transcript copied to clipboard',
      description: 'Switch to the target app and paste it into the intended field.',
    }));
    expect(screen.getByText(/clipboard may be visible to other apps or clipboard managers/i)).toBeTruthy();
    utils.unmount();
  });

  it('reports a clipboard failure without claiming the transcript was copied', async () => {
    const writeText = vi.fn(async () => { throw new Error('clipboard denied'); });
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const desktop = { available: true, ready: true, error: '', unlock: async () => {} };
    render(
      <DesktopContext.Provider value={desktop}>
        <VoiceNoteGenerator {...ENCOUNTER} />
      </DesktopContext.Provider>,
    );
    await acceptConsent();
    fireEvent.change(document.querySelector('#transcript')!, { target: { value: 'Reviewed dictation.' } });

    fireEvent.click(screen.getByRole('button', { name: /Copy transcript for another app/i }));

    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Could not copy transcript',
      description: 'No text was copied. Check clipboard access and try again.',
      variant: 'destructive',
    })));
    expect(toastMock).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'Transcript copied to clipboard' }));
  });

  it('blocks desktop clipboard handoff without consent or unlock and while capture is unfinished', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const surface = (ready = true) => (
      <DesktopContext.Provider value={{ available: true, ready, error: '', unlock: async () => {} }}>
        <VoiceNoteGenerator {...ENCOUNTER} />
      </DesktopContext.Provider>
    );
    const view = render(surface());
    fireEvent.change(view.container.querySelector('#transcript')!, { target: { value: 'Synthetic reviewed transcript.' } });
    const copy = () => screen.getByRole('button', { name: /Copy transcript for another app/i });
    expect(copy().hasAttribute('disabled')).toBe(true);
    fireEvent.click(copy());
    await acceptConsent();
    expect(copy().hasAttribute('disabled')).toBe(false);

    view.rerender(surface(false));
    expect(copy().hasAttribute('disabled')).toBe(true);
    fireEvent.click(copy());
    for (const recordingState of ['starting', 'recording', 'paused', 'interrupted', 'finishing']) {
      await applyDictation({ recordingState, isListening: recordingState === 'recording' }, () => view.rerender(surface()));
      expect(copy().hasAttribute('disabled')).toBe(true);
      fireEvent.click(copy());
    }
    await applyDictation({ recordingState: 'ready', isListening: false, isTranscribing: true }, () => view.rerender(surface()));
    expect(copy().hasAttribute('disabled')).toBe(true);
    fireEvent.click(copy());
    expect(writeText).not.toHaveBeenCalled();
  });

  it('does not send the note for billing codes where clinical AI is off, and does not promise them', async () => {
    await ambientVisit();
    await screen.findByText(/SUBJECTIVE: chest tightness/);
    expect(invoke.mock.calls.map((c) => c[0])).not.toContain('ai-coding-suggestions');
    expect(screen.getByText('Drafts the note as you talk, then identifies speakers when you stop.')).toBeTruthy();
    expect(screen.queryByText(/ICD|CPT/)).toBeNull();
  });

  it('offers a Canadian practice ICD-10-CA codes and no procedure codes (issue #10)', async () => {
    clinicalAi.enabled = true;
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (name: string, ...rest: unknown[]) =>
      name === 'ai-coding-suggestions'
        ? { data: { icd10_codes: [{ code: 'J02.9', description: 'Acute pharyngitis' }], cpt_codes: [{ code: '99214', description: 'Office visit' }] }, error: null }
        : base(name, ...rest),
    );
    await ambientVisit();
    expect(await screen.findByText('J02.9 — Acute pharyngitis')).toBeTruthy();
    expect(screen.getByText(/suggests ICD-10-CA diagnosis codes when you stop/)).toBeTruthy();
    expect(screen.queryByText(/CPT/)).toBeNull();
    expect(screen.queryByText(/99214/)).toBeNull();
    expect(screen.getByText(/Procedure and fee codes are not suggested/)).toBeTruthy();
  });

  it('keeps US ambient drafts out of signed-note coding', async () => {
    clinicalAi.enabled = true;
    practice.code = 'US';
    await ambientVisit();
    await screen.findByText(/SUBJECTIVE: chest tightness/);
    expect(invoke.mock.calls.map(c => c[0])).not.toContain('ai-coding-suggestions');
    expect(screen.queryByText(/suggests ICD\/CPT codes when you stop/)).toBeNull();
  });

  it('refuses a mixed-language draft until an output language is chosen', async () => {
    localStorage.setItem('scribe_preferences_v1', JSON.stringify({ encounterLanguage: 'mul', noteLanguage: null }));
    const { container } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    fireEvent.change(container.querySelector('#transcript')!, { target: { value: 'The patient says hola. Please draft this encounter.' } });
    fireEvent.click(screen.getByRole('button', { name: /Generate .* Note/ }));
    expect(invoke.mock.calls.some(call => call[0] === 'voice-to-note')).toBe(false);
    expect(screen.getByText('Choose a note language')).toBeTruthy();
  });

  it('does not generate while recording is still running', async () => {
    const { rerender } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await applyDictation(
      { isListening: true, transcript: 'patient reports chest tightness on exertion' },
      () => rerender(<VoiceNoteGenerator {...ENCOUNTER} />),
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it('waits for server transcription to finish before generating', async () => {
    // On the server path the transcript arrives after recording ends. Firing on
    // the recording state alone would generate a note from an empty transcript.
    dictation.mode = 'server' as never;
    const { rerender } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    const enableAmbient = () => rerender(<VoiceNoteGenerator {...ENCOUNTER} />);

    // Ambient mode on, then record and stop while transcription is pending.
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: /ambient scribe mode/i }));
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
    const { rerender } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    const update = () => rerender(<VoiceNoteGenerator {...ENCOUNTER} />);

    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: /ambient scribe mode/i })); });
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
    expect(soapCall![1].body.transcript).toContain('Doctor:');
  });

  it('requires consent for speaker identification and cannot silently replace a drafted note’s attribution', async () => {
    const { container } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await waitFor(() => expect(templateFetches).toBe(1));
    fireEvent.change(container.querySelector('#transcript')!, { target: { value: 'The caregiver describes the symptoms during this consultation.' } });
    const identify = screen.getByRole('button', { name: 'Identify speakers' });
    expect(identify.hasAttribute('disabled')).toBe(true);
    fireEvent.click(identify);
    expect(invoke).not.toHaveBeenCalled();
    await acceptConsent();
    expect(identify.hasAttribute('disabled')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Generate .* Note/ }));
    await screen.findByRole('textbox', { name: 'Edit generated note' });
    expect(identify.hasAttribute('disabled')).toBe(true);
  });

  it('adds a reviewed calculation to the current editable consultation only on explicit insertion', async () => {
    const {container}=render(<VoiceNoteGenerator {...ENCOUNTER}/>);
    await waitFor(()=>expect(templateFetches).toBe(1));
    fireEvent.change(container.querySelector('#transcript')!,{target:{value:'Synthetic encounter text for a draft.'}});
    await acceptConsent();fireEvent.click(screen.getByRole('button',{name:/Generate .* Note/}));
    const editor=await screen.findByRole('textbox',{name:'Edit generated note'}) as HTMLTextAreaElement;
    const before=editor.value;
    fireEvent.click(screen.getByText('Consultation tools: coverage, evidence and calculators'));
    fireEvent.click(await screen.findByText('Consultation calculators'));
    for(const [label,value] of [['Height (cm)','180'],['Weight (kg)','80'],['Date of measurements','2025-06-01']])
      fireEvent.change(screen.getByLabelText(label),{target:{value}});
    fireEvent.click(screen.getByRole('button',{name:'Calculate'}));
    expect(editor.value).toBe(before);
    fireEvent.click(screen.getByLabelText('I reviewed the inputs, units and result.'));
    const insert=screen.getByRole('button',{name:'Insert result into editable draft'});
    expect(insert.hasAttribute('disabled')).toBe(false);fireEvent.click(insert);
    expect(editor.value).toContain(before.trimEnd());expect(editor.value).toContain('24.7 kg/m²');
    expect(screen.getByRole('button',{name:'Already in draft'}).hasAttribute('disabled')).toBe(true);
    expect(inserted.filter(x=>x.table==='patient_notes')).toHaveLength(0);
  });

  it('says why speaker identification failed instead of guessing the transcript is too short', async () => {
    invoke.mockImplementation(async (name: string) => name === 'diarize-transcript'
      ? { data: null, error: { message: 'This patient withdrew consent for AI processing of their encounter.', status: 403 } }
      : { data: {}, error: null });
    const { container } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    fireEvent.change(container.querySelector('#transcript')!, { target: { value: 'The caregiver describes the symptoms during this consultation.' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Identify speakers' })); });
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Could not identify speakers',
      description: 'This patient withdrew consent for AI processing of their encounter.',
    })));
  });

  it('names a too-short transcript as that, and an empty answer as that', async () => {
    const { container } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    fireEvent.change(container.querySelector('#transcript')!, { target: { value: 'Too short.' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Identify speakers' })); });
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ description: 'The transcript is too short to tell speakers apart.' }));
    toastMock.mockClear();
    invoke.mockImplementation(async () => ({ data: { turns: [] }, error: null }));
    fireEvent.change(container.querySelector('#transcript')!, { target: { value: 'The caregiver describes the symptoms during this consultation.' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Identify speakers' })); });
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ description: 'The service returned no speaker turns for this transcript.' })));
  });

  it('still generates when speaker identification fails', async () => {
    // Diarization is an aid, not a prerequisite. A failure there must not cost
    // the clinician the note.
    invoke.mockImplementation(async (name: string) => {
      if (name === 'diarize-transcript') return { data: null, error: new Error('down') };
      return { data: { soapNote: 'SUBJECTIVE: ...' }, error: null };
    });

    const { rerender } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    const update = () => rerender(<VoiceNoteGenerator {...ENCOUNTER} />);

    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: /ambient scribe mode/i })); });
    await applyDictation({ isListening: true }, update);
    await applyDictation({ isListening: false, transcript: 'a long enough transcript to work with' }, update);

    await waitFor(() =>
      expect(invoke.mock.calls.some((c) => c[0] === 'voice-to-note')).toBe(true),
    );
  });

  it('generates once, not once per render', async () => {
    const { rerender } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    const update = () => rerender(<VoiceNoteGenerator {...ENCOUNTER} />);

    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: /ambient scribe mode/i })); });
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
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    expect((screen.getByRole('button', { name: /Start Recording/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('checkbox', { name: /I have obtained/i })).toBeTruthy();
  });

  it('warns when a recording was too long to keep', async () => {
    const { rerender } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await applyDictation({ audioTooLarge: true }, () => rerender(<VoiceNoteGenerator {...ENCOUNTER} />));
    expect(screen.getByText(/was not kept/i)).toBeTruthy();
  });

  it('surfaces a dictation error rather than failing silently', async () => {
    const { rerender } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await applyDictation(
      { error: 'Microphone access is blocked.' },
      () => rerender(<VoiceNoteGenerator {...ENCOUNTER} />),
    );
    expect(screen.getByText(/microphone access is blocked/i)).toBeTruthy();
  });

  it('says the recording is transcribed on stop, and only promises live words once they are switched on', async () => {
    // Server transcription is now the path for every browser, so the old copy
    // ("this browser has no live speech recognition") was wrong for everyone.
    // Live words come from the browser vendor's own service, so they are an
    // opt-in and the sentence describing them appears with the opt-in.
    dictation.mode = 'server';
    dictation.browserSupported = true;
    const { unmount } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    expect(screen.getByText(/recorded and transcribed when you stop/i)).toBeTruthy();
    expect(screen.queryByText(/transcribed for the note when you stop/i)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: /live words while recording/i })); });
    expect(screen.getByText(/transcribed for the note when you stop/i)).toBeTruthy();
    unmount();

    dictation.browserSupported = false;
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    expect(screen.getByText(/recorded and transcribed when you stop/i)).toBeTruthy();
    expect(screen.queryByRole('switch', { name: /live words while recording/i })).toBeNull();

    dictation.mode = 'browser';
    dictation.browserSupported = true;
  });

  it('keeps the browser speech preview off by default and says where the audio goes when it is on', async () => {
    dictation.mode = 'server';
    dictation.browserSupported = true;
    render(<VoiceNoteGenerator {...ENCOUNTER} />);

    // Off: nothing is sent to the browser vendor's speech service.
    expect(dictationOptions.browserPreview).toBe(false);
    const toggle = screen.getByRole('switch', { name: /live words while recording/i });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(/Chrome sends it to Google, Edge to Microsoft/i)).toBeTruthy();

    await act(async () => { fireEvent.click(toggle); });
    expect(dictationOptions.browserPreview).toBe(true);
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    // Clear means the next visit, and the next visit starts with it off again.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Clear' })); });
    expect(dictationOptions.browserPreview).toBe(false);

    dictation.mode = 'browser';
  });

  it('cannot be switched on mid-recording, but can always be switched off', async () => {
    dictation.mode = 'server';
    dictation.browserSupported = true;
    const { rerender } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    const toggle = screen.getByRole('switch', { name: /live words while recording/i });
    await act(async () => { fireEvent.click(toggle); });
    expect(dictationOptions.browserPreview).toBe(true);

    await applyDictation({ isListening: true }, () => rerender(<VoiceNoteGenerator {...ENCOUNTER} />));
    expect(toggle.hasAttribute('disabled')).toBe(false);
    await act(async () => { fireEvent.click(toggle); });
    expect(dictationOptions.browserPreview).toBe(false);
    // Off and capturing: it may not be switched back on until a pause.
    expect(toggle.hasAttribute('disabled')).toBe(true);

    dictation.isListening = false;
    dictation.mode = 'browser';
  });

  it('labels the live text as a preview rather than as the transcript', async () => {
    dictation.mode = 'server';
    dictation.isListening = true;
    dictation.previewTranscript = 'patient reports chest pain';
    render(<VoiceNoteGenerator {...ENCOUNTER} />);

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
    const { rerender } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    for (let i = 0; i < 5; i++) {
      await act(async () => { rerender(<VoiceNoteGenerator {...ENCOUNTER} />); });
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

    const { rerender } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/speak or type/i), {
        target: { value: 'patient is well' },
      });
    });
    rerender(<VoiceNoteGenerator {...ENCOUNTER} />);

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

/**
 * Which patient the encounter belongs to.
 *
 * The screen carried two answers to that question and used them in different
 * places. `patientContext` is the patient the encounter was started for, from
 * the daily schedule; `selectedPatientId` is a dropdown that was live at the
 * same time and could be pointed anywhere. The note was stored against the
 * dropdown, while the transcription, the coding call, the note refinement,
 * the retained audio, the chart context handed to the model and the grounding
 * check all used the context.
 *
 * A clinician who started the visit from the schedule and then touched that
 * dropdown filed a note to one chart that had been drafted from another
 * patient's allergies, medications and problems, under that other patient's
 * AI consent, still carrying the first patient's appointment.
 */
describe('VoiceNoteGenerator — one encounter, one patient', () => {
  const ada = {
    id: 'pat-ada',
    firstName: 'Ada',
    lastName: 'Okoye',
    allergies: ['penicillin'],
    medicalHistory: ['asthma'],
    currentMedications: ['salbutamol'],
    createdAt: new Date('2020-01-01'),
    updatedAt: new Date('2020-01-01'),
  };
  const ben = { ...ada, id: 'pat-ben', firstName: 'Ben', lastName: 'Larsson' };

  const bound = {
    patients: [ada, ben],
    patientContext: {
      id: ada.id,
      name: 'Ada Okoye',
      allergies: ada.allergies,
      medications: ada.currentMedications,
      problems: ada.medicalHistory,
    },
    appointmentId: 'appt-ada',
  };

  async function draftAndAttach(props: Record<string, unknown>, rerender: () => void) {
    await waitFor(() => expect(templateFetches).toBe(1));
    await acceptConsent();
    rerender();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/speak or type/i), {
        target: { value: 'patient reports two weeks of shoulder pain' },
      });
    });
    rerender();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /generate .* note/i }));
    });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('voice-to-note', expect.anything()));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /attach to encounter/i }));
    });
    await waitFor(() =>
      expect(inserted.filter((i) => i.table === 'patient_notes').length).toBe(1),
    );
    return inserted.find((i) => i.table === 'patient_notes')!.row as Record<string, unknown>;
  }

  it('offers no way to change the patient once the encounter is bound', () => {
    render(<VoiceNoteGenerator {...bound} />);
    // The name is shown. What is absent is a control that could point the
    // session at someone else.
    expect(screen.getAllByText(/Ada Okoye/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('combobox', { name: /patient/i })).toBeNull();
  });

  it('files the note to the patient the encounter was started for', async () => {
    const { rerender } = render(<VoiceNoteGenerator {...bound} />);
    const row = await draftAndAttach(bound, () => rerender(<VoiceNoteGenerator {...bound} />));
    expect(row.patient_id).toBe('pat-ada');
    expect(row.patient_name).toBe('Ada Okoye');
    expect(row.appointment_id).toBe('appt-ada');
  });

  it('sends the same patient to the model that the note is filed to', async () => {
    const { rerender } = render(<VoiceNoteGenerator {...bound} />);
    const row = await draftAndAttach(bound, () => rerender(<VoiceNoteGenerator {...bound} />));
    // Every call that carries a patient id has to agree with the stored row.
    // Disagreement is one patient's chart drafting another patient's note.
    for (const [name, args] of invoke.mock.calls) {
      const sent = (args as { body?: { patientId?: string | null } })?.body?.patientId;
      if (sent === undefined) continue;
      expect(sent, `${name} was called for a different patient than the note was filed to`)
        .toBe(row.patient_id);
    }
  });

  it('has exactly one expression that answers "which patient"', () => {
    // A source-level check, because the behavioural one cannot see this.
    // Rendering bound, `patientContext.id` and the derived id are the same
    // value, so a call site that reverts to the old expression keeps passing
    // every assertion above. The divergence only appears unbound, and the
    // patient picker is a portalled Radix listbox that needs pointer-capture
    // stubs to drive — a test that fragile is worse than none.
    //
    // What is actually being guaranteed is narrow and structural: every
    // outbound patient id comes from the one derivation. So assert that.
    const code = readFileSync('src/components/medical/VoiceNoteGenerator.tsx', 'utf8')
      // Callback type declarations are not outbound patient-ID expressions.
      .replace(/^\s*patientId:\s*string\s*\|\s*null;\s*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');

    const sources = [...code.matchAll(/patientId[:=]\s*\{?([^,}\n]+)/g)]
      .map((m) => m[1].trim().replace(/\}$/, '').trim())
      // `x ?? undefined` is the same identity meeting an optional field, not a
      // second answer to which patient. Normalised rather than allowed as a
      // separate value, so a genuinely different expression still fails.
      .map((value) => value.replace(/\s*\?\?\s*undefined$/, ''))
      .filter((value) => value !== 'patientId');

    expect(sources.length, 'no patient id call sites found — the check stopped checking')
      .toBeGreaterThan(3);
    expect([...new Set(sources)]).toEqual(['encounterPatientId']);
  });

  it('will not start recording until a patient is chosen', async () => {
    render(<VoiceNoteGenerator patients={[ada, ben]} />);
    await waitFor(() => expect(templateFetches).toBe(1));
    // Consent is unavailable too, and deliberately so — the gate is the whole
    // chain, not one control. A whole encounter used to be recordable on
    // consent alone, with the patient chosen afterwards.
    expect(
      screen.getByRole('button', { name: /start recording/i }).hasAttribute('disabled'),
    ).toBe(true);
  });

  it('does not start a visit the plan would refuse at the end of it, and says why instead', async () => {
    // The transcription is refused once the recording is over and waiting to
    // be sent: the worst moment to learn the free notes ran out.
    const { planStatusStore } = await import('@/lib/planStatusStore');
    const { onPlanRefused } = await import('@/lib/planAccess');
    const refused = vi.fn();
    const stop = onPlanRefused(refused);
    try {
      planStatusStore.set({
        access: { level: 'finishing', reason: 'trial_ended', paymentDueBy: null },
        trial: { noteLimit: 10, notesUsed: 10, notesLeft: 0, endedAt: '2026-11-10T15:00:00.000Z', finishUntil: '2026-11-24T15:00:00.000Z' },
      } as Parameters<typeof planStatusStore.set>[0]);
      render(<VoiceNoteGenerator {...ENCOUNTER} />);
      await acceptConsent();
      const record = screen.getByRole('button', { name: /start recording/i });
      await waitFor(() => expect(record.hasAttribute('disabled')).toBe(false));
      fireEvent.click(record);
      expect(dictation.toggleListening).not.toHaveBeenCalled();
      expect(refused).toHaveBeenCalledWith({ code: 'trial_ended', acted: true, asked: true });

      // Free notes left, or a plan that could not be read: the recording starts.
      planStatusStore.clear();
      await waitFor(() => { fireEvent.click(record); expect(dictation.toggleListening).toHaveBeenCalledOnce(); });
    } finally {
      stop();
      planStatusStore.clear();
    }
  });

  it('requires every-call-participant confirmation in addition to patient consent for telehealth', async () => {
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    fireEvent.change(screen.getByRole('combobox', { name: 'Recording source' }), { target: { value: 'telehealth' } });
    const record = screen.getByRole('button', { name: /start recording/i });
    expect(record.hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /all call participants/i }));
    await waitFor(() => expect(record.hasAttribute('disabled')).toBe(false));
  });

  it('fixes the patient once the first words are captured', async () => {
    const props = { patients: [ada, ben] };
    render(<VoiceNoteGenerator {...props} />);
    await waitFor(() => expect(templateFetches).toBe(1));

    // Free to correct before anything has been said.
    expect(
      screen.getByRole('combobox', { name: /patient/i }).hasAttribute('disabled'),
    ).toBe(false);

    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/speak or type/i), {
        target: { value: 'patient reports two weeks of shoulder pain' },
      });
    });

    // Not afterwards: the transcript belongs to whoever was in the room, and
    // repointing the session would file their words to another chart.
    expect(
      screen.getByRole('combobox', { name: /patient/i }).hasAttribute('disabled'),
    ).toBe(true);
  });

  it('lets a wrong binding be released, but only before anything is captured', async () => {
    // Index clears activeEncounter only on approval, so a clinician who
    // attached without signing and then opened the scribe for a walk-in would
    // arrive bound to the previous patient. Without a way out that is a dead
    // end — and the old way out was the dropdown that caused all of this.
    const onReleaseEncounter = vi.fn();
    const props = { ...bound, onReleaseEncounter };
    const { rerender } = render(<VoiceNoteGenerator {...props} />);
    await waitFor(() => expect(templateFetches).toBe(1));

    const escape = screen.getByRole('button', { name: /different patient/i });
    await act(async () => { fireEvent.click(escape); });
    expect(onReleaseEncounter).toHaveBeenCalled();

    // Once there is a transcript the offer is withdrawn: those words belong to
    // the patient who spoke them.
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/speak or type/i), {
        target: { value: 'patient reports two weeks of shoulder pain' },
      });
    });
    rerender(<VoiceNoteGenerator {...props} />);
    expect(screen.queryByRole('button', { name: /different patient/i })).toBeNull();
  });

  it('withdraws consent when the encounter moves to another patient', async () => {
    // The reachable version of the wrong-patient hazard, and the one the
    // binding did not close: choose Ada, tick consent — which is written to
    // Ada's chart — then move the encounter to Ben before recording. A boolean
    // stays true, and Ben is recorded under a consent he never gave while
    // Ada's chart holds the record of giving it.
    const onReleaseEncounter = vi.fn();
    const props = { ...bound, onReleaseEncounter };
    const { rerender } = render(<VoiceNoteGenerator {...props} />);
    await waitFor(() => expect(templateFetches).toBe(1));
    await acceptConsent();
    rerender(<VoiceNoteGenerator {...props} />);

    // Consent given: the microphone is available.
    expect(
      screen.getByRole('button', { name: /start recording/i }).hasAttribute('disabled'),
    ).toBe(false);

    // The same session, now for somebody else.
    const other = { ...props, patientContext: { id: 'pat-ben', name: 'Ben Larsson' } };
    await act(async () => { rerender(<VoiceNoteGenerator {...other} />); });

    // Consent does not follow them, so the microphone closes again.
    expect(
      screen.getByRole('button', { name: /start recording/i }).hasAttribute('disabled'),
    ).toBe(true);
    expect(
      screen.getByRole('checkbox', { name: /I have obtained/i }).hasAttribute('checked'),
    ).toBe(false);
  });

  it('names the disagreement on screen when the database refuses the write', async () => {
    // The banner is the whole point of the trigger's `encounter_identity`
    // prefix, and until this test it was never reached: the screen read the
    // message behind `e instanceof Error`, and a refused insert throws the API
    // client's plain `{ message }`. So every wrong-patient refusal arrived as
    // "Could not attach — Try again.", which is the retry prompt this feature
    // exists to avoid putting in front of a clinician.
    noteInsertError = {
      message:
        'encounter_identity: patient_notes is for patient pat-ben, but the visit belongs to patient pat-ada',
      status: 400,
    };
    const { rerender } = render(<VoiceNoteGenerator {...bound} />);
    await waitFor(() => expect(templateFetches).toBe(1));
    await acceptConsent();
    rerender(<VoiceNoteGenerator {...bound} />);
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/speak or type/i), {
        target: { value: 'patient reports two weeks of shoulder pain' },
      });
    });
    rerender(<VoiceNoteGenerator {...bound} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /generate .* note/i }));
    });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('voice-to-note', expect.anything()));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /attach to encounter/i }));
    });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/different patient/i);
    // Says nothing has been saved, because nothing has — and a clinician who
    // is not told that will write it again somewhere else.
    expect(alert.textContent).toMatch(/nothing has been saved/i);
    // Neither patient is named in the words the clinician reads. The ids are
    // in the database's message; repeating a name here would put one chart's
    // patient on another chart's screen.
    expect(alert.textContent).not.toMatch(/pat-ada|pat-ben/);
  });

  it('does not call an ordinary save failure a wrong patient', async () => {
    // The mirror of the case above. A network blip rendered as a wrong-patient
    // refusal sends a clinician looking for a mix-up that never happened, and
    // stops them retrying something a retry would have fixed.
    noteInsertError = { message: 'Request failed (503)', status: 503 };
    const { rerender } = render(<VoiceNoteGenerator {...bound} />);
    await waitFor(() => expect(templateFetches).toBe(1));
    await acceptConsent();
    rerender(<VoiceNoteGenerator {...bound} />);
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/speak or type/i), {
        target: { value: 'patient reports two weeks of shoulder pain' },
      });
    });
    rerender(<VoiceNoteGenerator {...bound} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /generate .* note/i }));
    });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('voice-to-note', expect.anything()));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /attach to encounter/i }));
    });

    await waitFor(() =>
      expect(inserted.filter((i) => i.table === 'patient_notes').length).toBe(1),
    );
    expect(screen.queryByText('This encounter is for two different patients')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain(noteInsertError!.message);
  });

  it('abandons the audio when a wrong binding is released', async () => {
    // The recording is that patient's voice. Releasing the encounter without
    // discarding it would leave it in storage while the session points
    // somewhere else, which is the reassignment this exists to prevent.
    const onReleaseEncounter = vi.fn();
    const props = { ...bound, onReleaseEncounter };
    render(<VoiceNoteGenerator {...props} />);
    await waitFor(() => expect(templateFetches).toBe(1));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /different patient/i }));
    });

    expect(dictation.discardFailedRecording).toHaveBeenCalled();
    expect(dictation.clearAudio).toHaveBeenCalled();
    expect(onReleaseEncounter).toHaveBeenCalled();
  });

  it('keeps the microphone gate even though consent already blocks it', () => {
    // Redundant today — consent needs a patient, so the button is disabled
    // either way, and no click can tell the two gates apart. Kept because
    // that redundancy is the point: if the consent gate is ever relaxed, this
    // is what still stops a recording with no chart behind it. Asserted at the
    // source because the UI cannot distinguish it.
    const code = readFileSync('src/components/medical/VoiceNoteGenerator.tsx', 'utf8');
    expect(code).toContain('!aiConsented || !encounterPatientId');
  });

  it('still refuses to file a note with no patient, below the UI', () => {
    // The attach guard is now unreachable by clicking: consent needs a
    // patient, recording needs consent, and a note needs a transcript. It
    // stays as the last line anyway, because the button is not the only thing
    // that has ever called this handler. Asserted at the source, since there
    // is no longer a route to it through the screen.
    const code = readFileSync('src/components/medical/VoiceNoteGenerator.tsx', 'utf8');
    // The guard is now the identity check, which refuses a missing patient and
    // an appointment belonging to someone else. Asserted in its current shape
    // rather than by its old text, because what matters is that a note cannot
    // be written without one — not which line refuses it.
    expect(code).toContain('const violation = identityViolation({');
    expect(code).toContain('if (violation || !patientName) {');
  });


  it('will not take consent before the patient is known', async () => {
    // ScribeConsent returns early on a null id and persists nothing, so a tick
    // here would leave the session running on a consent recorded against no
    // chart. The order is patient, then consent, then microphone.
    render(<VoiceNoteGenerator patients={[ada, ben]} />);
    await waitFor(() => expect(templateFetches).toBe(1));
    expect(
      screen.getByRole('checkbox', { name: /I have obtained/i }).hasAttribute('disabled'),
    ).toBe(true);
  });

});

/**
 * A recording that outlived its tab.
 *
 * Encounter audio lived in two useRefs until the note was attached, so a
 * crash, a closed tab or a stray navigation lost it outright. It is the one
 * artefact this product cannot reproduce: the draft can be rewritten from the
 * transcript and the transcript regenerated from the audio, but the audio has
 * no upstream, because the patient has gone home.
 */
describe('VoiceNoteGenerator — recovering an unfinished recording', () => {
  const patient = {
    id: 'pat-ada',
    firstName: 'Ada',
    lastName: 'Okoye',
    allergies: [] as string[],
    medicalHistory: [] as string[],
    currentMedications: [] as string[],
    createdAt: new Date('2020-01-01'),
    updatedAt: new Date('2020-01-01'),
  };
  const bound = {
    patients: [patient],
    patientContext: { id: patient.id, name: 'Ada Okoye' },
    appointmentId: 'appt-ada',
  };

  const openRow = (over: Record<string, unknown> = {}) => ({
    id: 'rec-1',
    patient_id: 'pat-ada',
    appointment_id: 'appt-ada',
    segment_keys: ['k1', 'k2'],
    duration_seconds: 240,
    status: 'recording',
    started_at: new Date(Date.now() - 30 * 60_000).toISOString(),
    updated_at: new Date(Date.now() - 25 * 60_000).toISOString(),
    ...over,
  });

  beforeEach(() => {
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal('crypto', webcrypto);
    globalThis.fetch = vi.fn(async () => new Response('audio')) as unknown as typeof fetch;
  });

  it('offers an unfinished recording for this encounter', async () => {
    recordingRows = [openRow()];
    render(<VoiceNoteGenerator {...bound} />);
    await waitFor(() => expect(screen.getByText(/unfinished recording is waiting/i)).toBeTruthy());
    // The duration is there so a clinician can tell which encounter it was.
    expect(screen.getByText(/Audio duration: 4:00/)).toBeTruthy();
  });

  it('blocks unverified recovery without promising that missing audio exists', async () => {
    recordingRows = [openRow({ duration_seconds: 0 })];
    recordingReconcileError = { status: 409, message: 'Audio upload is not complete.' };
    render(<VoiceNoteGenerator {...bound} />);
    await screen.findByText(/unfinished recording is waiting/i);
    await acceptConsent();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /recover it/i })); });
    expect(transcribe).not.toHaveBeenCalled();
    expect(storageRemove).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Could not recover the recording',
      description: 'Recovery could not be verified. No partial transcript was used. Keep any original recording and retry.',
    }));
    expect(screen.getByRole('button', { name: /recover it/i }).hasAttribute('disabled')).toBe(false);
  });

  it('never offers a recording belonging to another patient', async () => {
    // Taking it would drop one patient's words into another's transcript, and
    // the note is filed where the session is bound.
    recordingRows = [openRow({ patient_id: 'pat-someone-else' })];
    render(<VoiceNoteGenerator {...bound} />);
    await waitFor(() => expect(templateFetches).toBe(1));
    expect(screen.queryByText(/unfinished recording is waiting/i)).toBeNull();
  });

  it('does not offer a recording that captured nothing', async () => {
    recordingRows = [openRow({ segment_keys: [] })];
    render(<VoiceNoteGenerator {...bound} />);
    await waitFor(() => expect(templateFetches).toBe(1));
    expect(screen.queryByText(/unfinished recording is waiting/i)).toBeNull();
  });

  it('puts the recovered speech in the transcript', async () => {
    recordingRows = [openRow()];
    render(<VoiceNoteGenerator {...bound} />);
    await waitFor(() => expect(screen.getByText(/unfinished recording is waiting/i)).toBeTruthy());
    await acceptConsent();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /recover it/i }));
    });

    await waitFor(() =>
      expect((screen.getByPlaceholderText(/speak or type/i) as HTMLTextAreaElement).value)
        .toContain('recovered speech from the encounter'),
    );
    // And it stops offering, so it cannot be recovered twice into one note.
    expect(screen.queryByText(/unfinished recording is waiting/i)).toBeNull();
    expect(storageRemove).not.toHaveBeenCalled();
    expect(updated.filter(row => row.table === 'encounter_recordings')).toHaveLength(0);
    expect(screen.getByText(/Recovered text is not saved yet/)).toBeTruthy();
  });

  it('appends to what the clinician already wrote rather than replacing it', async () => {
    recordingRows = [openRow()];
    const { rerender } = render(<VoiceNoteGenerator {...bound} />);
    await waitFor(() => expect(screen.getByText(/unfinished recording is waiting/i)).toBeTruthy());
    await acceptConsent();

    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/speak or type/i), {
        target: { value: 'typed by hand before recovering' },
      });
    });
    rerender(<VoiceNoteGenerator {...bound} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /recover it/i }));
    });

    await waitFor(() => {
      const value = (screen.getByPlaceholderText(/speak or type/i) as HTMLTextAreaElement).value;
      // Recovering one loss must not cause another.
      expect(value).toContain('typed by hand before recovering');
      expect(value).toContain('recovered speech from the encounter');
    });
  });

  it('does not ask again about a recording the clinician discarded', async () => {
    // Closing one is a write; the lookup that offers them is a read. Leaving
    // the encounter and coming back re-runs that read, and it can still see
    // the old status — putting the prompt back with a button that would file
    // a discarded recording into the note being written.
    recordingRows = [openRow()];
    const other = { ...bound, patientContext: { id: 'pat-other', name: 'Ben Larsson' } };
    const { rerender } = render(<VoiceNoteGenerator {...bound} />);
    await waitFor(() => expect(screen.getByText(/unfinished recording is waiting/i)).toBeTruthy());

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /discard/i }));
    });
    await waitFor(() => expect(screen.queryByText(/unfinished recording is waiting/i)).toBeNull());

    // Away and back. The row still reads as open — the mock is the stale
    // database this is defending against.
    await act(async () => { rerender(<VoiceNoteGenerator {...other} />); });
    await act(async () => { rerender(<VoiceNoteGenerator {...bound} />); });

    expect(screen.queryByText(/unfinished recording is waiting/i)).toBeNull();
  });

  it('stops offering once the clinician discards it', async () => {
    recordingRows = [openRow()];
    render(<VoiceNoteGenerator {...bound} />);
    await waitFor(() => expect(screen.getByText(/unfinished recording is waiting/i)).toBeTruthy());

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /discard/i }));
    });
    await waitFor(() => expect(screen.queryByText(/unfinished recording is waiting/i)).toBeNull());
  });

  async function recoverAndDraft() {
    recordingRows = [openRow()];
    const view = render(<VoiceNoteGenerator {...bound} />);
    await screen.findByText(/unfinished recording is waiting/i);
    await acceptConsent();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /recover it/i })); });
    await screen.findByText(/Recovered text is not saved yet/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /generate .* note/i })); });
    await screen.findByRole('button', { name: /attach to encounter/i });
    return view;
  }

  it('requires current encounter consent before retransmitting recovery audio', async () => {
    recordingRows = [openRow()];
    render(<VoiceNoteGenerator {...bound} />);
    const recover = await screen.findByRole('button', { name: /recover it/i });
    expect(recover.hasAttribute('disabled')).toBe(true);
    fireEvent.click(recover);
    expect(transcribe).not.toHaveBeenCalled();
    expect(storageRemove).not.toHaveBeenCalled();
  });

  it('offers the audio again after a recovered but unsaved tab closes', async () => {
    const view = await recoverAndDraft();
    view.unmount();
    render(<VoiceNoteGenerator {...bound} />);
    await screen.findByText(/unfinished recording is waiting/i);
    expect(storageRemove).not.toHaveBeenCalled();
  });

  it('does not suppress an unsaved source after leaving and returning to its encounter', async () => {
    const view = await recoverAndDraft();
    view.rerender(<VoiceNoteGenerator {...bound} patientContext={{ id: 'pat-other', name: 'Synthetic other patient' }} />);
    view.rerender(<VoiceNoteGenerator {...bound} />);
    await screen.findByText(/unfinished recording is waiting/i);
    expect(storageRemove).not.toHaveBeenCalled();
  });

  it('serializes repeated recovery clicks and refuses to discard during recovery', async () => {
    recordingRows = [openRow()];
    render(<VoiceNoteGenerator {...bound} />);
    await screen.findByText(/unfinished recording is waiting/i);
    await acceptConsent();
    let resolveTranscription!: (value: { data: { text: string }; error: null }) => void;
    transcribe.mockImplementationOnce(() => new Promise(resolve => { resolveTranscription = resolve; }));
    const recover = screen.getByRole('button', { name: /recover it/i });
    const discard = screen.getByRole('button', { name: /^discard$/i });
    act(() => { fireEvent.click(recover); fireEvent.click(recover); fireEvent.click(discard); });
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    expect(storageRemove).not.toHaveBeenCalled();
    await act(async () => { resolveTranscription({ data: { text: 'first part' }, error: null }); });
    await screen.findByText(/Recovered text is not saved yet/);
    expect(transcribe).toHaveBeenCalledTimes(2); // two source segments, only one recovery
    expect(storageRemove).not.toHaveBeenCalled();
  });

  it('keeps recovery available instead of accepting a recording with no speech at all as success', async () => {
    recordingRows = [openRow()];
    transcribe.mockResolvedValue({ data: { text: ' ' }, error: null });
    render(<VoiceNoteGenerator {...bound} />);
    await screen.findByText(/unfinished recording is waiting/i);
    await acceptConsent();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /recover it/i })); });
    expect(screen.getByRole('button', { name: /recover it/i }).hasAttribute('disabled')).toBe(false);
    expect((screen.getByPlaceholderText(/speak or type/i) as HTMLTextAreaElement).value).toBe('');
    expect(storageRemove).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Could not recover the recording' }));
  });

  it('recovers the parts that have speech when one silent part comes back empty, and names the part', async () => {
    recordingRows = [openRow({ segment_keys: ['k1', 'k2', 'k3'] })];
    transcribe.mockResolvedValueOnce({ data: { text: 'first words' }, error: null })
      .mockResolvedValueOnce({ data: { text: ' ' }, error: null })
      .mockResolvedValueOnce({ data: { text: 'last words' }, error: null });
    render(<VoiceNoteGenerator {...bound} />);
    await screen.findByText(/unfinished recording is waiting/i);
    await acceptConsent();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /recover it/i })); });
    await waitFor(() => expect((screen.getByPlaceholderText(/speak or type/i) as HTMLTextAreaElement).value).toBe('first words last words'));
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Recording recovered', description: 'The transcript is in the box below. Part 2 had no speech and was left out.' }));
  });

  it('keeps recovered sources when attaching the note fails', async () => {
    await recoverAndDraft();
    noteInsertError = { message: 'offline' };
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /attach to encounter/i })); });
    expect(noteSave).toHaveBeenCalledOnce();
    expect(storageRemove).not.toHaveBeenCalled();
    expect(dictation.clearRecoveryAudio).not.toHaveBeenCalled();
    expect(updated.filter(row => row.table === 'encounter_recordings')).toHaveLength(0);
    expect(screen.getByText(/Recovered text is not saved yet/)).toBeTruthy();
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Could not attach' }));
  });

  it('persists completed transcript coverage even when the recovery upload acknowledgement is missing', async () => {
    const view = render(<VoiceNoteGenerator {...bound} />);
    await acceptConsent();
    recordingReserveError = { status: 503, message: 'Synthetic lost acknowledgement' };
    await act(async () => { expect(await flushCaptured!([new Int16Array(32_000)], 2)).toBe(false); });
    await applyDictation({ transcript: 'Already transcribed synthetic speech.' }, () => view.rerender(<VoiceNoteGenerator {...bound} />));
    await waitFor(() => {
      const saves = workspaceRequests.filter(request => request.path.endsWith('/save'));
      const payload = saves.at(-1)?.body.payload as { transcript?: string; includedSegments?: Record<string, number> } | undefined;
      expect(payload?.transcript).toBe('Already transcribed synthetic speech.');
      expect(payload?.includedSegments?.['rec-captured']).toBe(1);
    });
    expect(storageRemove).not.toHaveBeenCalled();
  });

  it('waits for the note-save acknowledgement before deleting either recovered or captured sources', async () => {
    const view = await recoverAndDraft();
    await act(async () => { expect(await flushCaptured!([new Int16Array(32_000)], 2)).toBe(true); });
    // The capture's own transcript arrives, so its audio is in the text.
    await applyDictation({ transcript: 'captured words' }, () => view.rerender(<VoiceNoteGenerator {...bound} />));
    let resolveSave!: (value: { data: { id: string }; error: null }) => void;
    noteSave.mockImplementationOnce(() => new Promise(resolve => { resolveSave = resolve; }));
    const attach = screen.getByRole('button', { name: /attach to encounter/i });
    act(() => { fireEvent.click(attach); fireEvent.click(attach); });
    await waitFor(() => expect(noteSave).toHaveBeenCalledOnce());
    expect(storageRemove).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Clear' }).hasAttribute('disabled')).toBe(true);
    await act(async () => { resolveSave({ data: { id: 'note-1' }, error: null }); });
    expect(storageRemove.mock.calls.map(call => call[0])).toEqual([['k1', 'k2'], ['seg-key']]);
    expect(updated.filter(row => row.table === 'encounter_recordings' && (row.row as { status?: string }).status === 'claimed')).toHaveLength(2);
    expect(inserted.filter(row => row.table === 'patient_notes')).toHaveLength(1);
    expect(dictation.clearRecoveryAudio).toHaveBeenCalledOnce();
  });

  it('keeps audio that was flushed but never transcribed, and says so, instead of deleting the only copy', async () => {
    await recoverAndDraft();
    // A capture whose upload landed but whose transcription has not (failed, or
    // the visit was taken over from another device before it ran).
    await act(async () => { expect(await flushCaptured!([new Int16Array(32_000)], 2)).toBe(true); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /attach to encounter/i })); });
    await waitFor(() => expect(noteSave).toHaveBeenCalledOnce());
    // The recovered recording is fully in the transcript and is cleaned up; the new capture is not.
    expect(storageRemove.mock.calls.map(call => call[0])).toEqual([['k1', 'k2']]);
    expect(updated.filter(row => row.table === 'encounter_recordings' && (row.row as { status?: string }).status === 'claimed')).toHaveLength(1);
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Attached to encounter', description: expect.stringContaining('never transcribed') }));
  });

  it('offers only the untranscribed tail of a recording taken over from another device', async () => {
    // Device A transcribed the first segment; a later capture flushed a second
    // that never reached the text. The takeover restores "one segment included".
    recordingRows = [openRow()];
    workspaceLoad = { data: { id: 'workspace-9', patient_id: 'pat-ada', appointment_id: 'appt-ada', owner_session: 'other-device', version: 4, state: 'active', updated_at: '2026-09-27',
      payload: { transcript: 'First capture words.', note: '', aiDraft: '', turns: [], preferences: { templateId: null, encounterLanguage: null, noteLanguage: null }, sections: [{ heading: 'Subjective' }], templateName: null,
        isDraft: false, lockedSections: [], includedRecordingIds: ['rec-1'], includedSegments: { 'rec-1': 1 }, review: null }, note_id: null }, error: null };
    render(<VoiceNoteGenerator {...bound} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /confirm patient and resume here/i })).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /confirm patient and resume here/i })); });
    // Not treated as fully recovered: the second segment is still waiting.
    await screen.findByText(/unfinished recording is waiting/i);
    await acceptConsent();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /recover it/i })); });
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByPlaceholderText(/speak or type/i) as HTMLTextAreaElement).value).toContain('recovered speech'));
    expect((screen.getByPlaceholderText(/speak or type/i) as HTMLTextAreaElement).value).toContain('First capture words.');
    expect(storageRemove).not.toHaveBeenCalled();
  });

  it('treats a workspace saved before segment counts existed as fully transcribed', async () => {
    recordingRows = [openRow()];
    workspaceLoad = { data: { id: 'workspace-9', patient_id: 'pat-ada', appointment_id: 'appt-ada', owner_session: 'other-device', version: 4, state: 'active', updated_at: '2026-09-27',
      payload: { transcript: 'Whole visit words.', note: '', aiDraft: '', turns: [], preferences: { templateId: null, encounterLanguage: null, noteLanguage: null }, sections: [{ heading: 'Subjective' }], templateName: null,
        isDraft: false, lockedSections: [], includedRecordingIds: ['rec-1'], review: null }, note_id: null }, error: null };
    render(<VoiceNoteGenerator {...bound} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /confirm patient and resume here/i })).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /confirm patient and resume here/i })); });
    await waitFor(() => expect(screen.getByText(/Recovered text is not saved yet/)).toBeTruthy());
    expect(screen.queryByText(/unfinished recording is waiting/i)).toBeNull();
  });

  it('does not delete newly captured recovery segments on a failed note insert', async () => {
    await recoverAndDraft();
    await act(async () => { await flushCaptured!([new Int16Array(32_000)], 2); });
    noteInsertError = { message: 'offline' };
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /attach to encounter/i })); });
    expect(storageRemove).not.toHaveBeenCalled();
    expect(updated.some(row => row.table === 'encounter_recordings' && (row.row as { status?: string }).status === 'claimed')).toBe(false);
  });

  it('reports cleanup separately without inviting a duplicate saved note', async () => {
    await recoverAndDraft();
    storageRemove.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /attach to encounter/i })); });
    expect(persistenceEvents[0]).toBe('saved');
    expect(screen.getByRole('button', { name: 'Attached' }).hasAttribute('disabled')).toBe(true);
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Attached to encounter', description: expect.stringMatching(/note is saved.*cleanup is incomplete/) }));
    expect(toastMock).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'Could not attach' }));
  });

  it('Clear leaves server audio intact and re-offers recovery', async () => {
    await recoverAndDraft();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Clear' })); });
    await screen.findByText(/unfinished recording is waiting/i);
    expect(storageRemove).not.toHaveBeenCalled();
    expect((screen.getByPlaceholderText(/speak or type/i) as HTMLTextAreaElement).value).toBe('');
  });

  it('ignores a recovery response that arrives after the encounter changes', async () => {
    recordingRows = [openRow()];
    const view = render(<VoiceNoteGenerator {...bound} />);
    await screen.findByText(/unfinished recording is waiting/i);
    await acceptConsent();
    let resolveTranscription!: (value: { data: { text: string }; error: null }) => void;
    transcribe.mockImplementationOnce(() => new Promise(resolve => { resolveTranscription = resolve; }));
    act(() => { fireEvent.click(screen.getByRole('button', { name: /recover it/i })); });
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    view.rerender(<VoiceNoteGenerator {...bound} patientContext={{ id: 'pat-other', name: 'Synthetic other patient' }} />);
    await act(async () => { resolveTranscription({ data: { text: 'original patient speech' }, error: null }); });
    expect((screen.getByPlaceholderText(/speak or type/i) as HTMLTextAreaElement).value).toBe('');
    expect(storageRemove).not.toHaveBeenCalled();
  });
});

describe('the clinician’s note style', () => {
  const order = () =>
    Array.from(screen.getByRole('dialog').querySelectorAll('li')).map((li) =>
      li.textContent?.replace(/Move.*/, '').trim(),
    );

  async function openStylePanel() {
    await waitFor(() => expect(screen.getByRole('button', { name: 'Note style' })).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Note style' }));
    });
  }

  describe('earlier signed visits as background', () => {
    const SIGNED = [
      { created_at: '2026-10-02T15:00:00Z', notes: 'Assessment: Hypertension, above target.\nPlan: Ramipril 5 mg daily. Recheck in 4 weeks.', sections: null },
      { created_at: '2026-09-01T15:00:00Z', notes: 'Subjective: Headaches.\nAssessment: New hypertension.\nPlan: Start ramipril 2.5 mg.', sections: null },
      { created_at: '2026-06-01T15:00:00Z', notes: 'Assessment: Well adult.\nPlan: Routine follow-up.', sections: null },
    ];
    const generate = async () => {
      await act(async () => {
        fireEvent.change(screen.getByPlaceholderText(/speak or type/i), { target: { value: 'Patient: the same dose is fine. Blood pressure 132 over 84 today.' } });
      });
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /generate .* note/i })); });
      await waitFor(() => expect(invoke).toHaveBeenCalledWith('voice-to-note', expect.anything()));
      const call = invoke.mock.calls.find(([name]) => name === 'voice-to-note');
      return (call?.[1] as { body: Record<string, unknown> }).body;
    };

    it('sends the assessment and plan of the last two, and nothing else from them', async () => {
      signedNoteRows = SIGNED;
      render(<VoiceNoteGenerator {...ENCOUNTER} />);
      await acceptConsent();
      expect(await screen.findByLabelText('Use the last signed visits as background (2026-10-02, 2026-09-01)')).toBeTruthy();
      const body = await generate();
      expect(body.previousVisits).toEqual([
        { date: '2026-10-02', assessment: 'Hypertension, above target.', plan: 'Ramipril 5 mg daily. Recheck in 4 weeks.' },
        { date: '2026-09-01', assessment: 'New hypertension.', plan: 'Start ramipril 2.5 mg.' },
      ]);
      expect(JSON.stringify(body.previousVisits)).not.toContain('Headaches');
    });

    it('sends none when the clinician turns it off, and remembers that for the next visit', async () => {
      signedNoteRows = SIGNED;
      render(<VoiceNoteGenerator {...ENCOUNTER} />);
      await acceptConsent();
      fireEvent.click(await screen.findByRole('switch', { name: /Use the last signed visits as background/ }));
      const body = await generate();
      expect(body).not.toHaveProperty('previousVisits');
      expect(localStorage.getItem('gptdoc-scribe-previous-visits')).toBe('off');
      cleanup();
      invoke.mockClear();
      render(<VoiceNoteGenerator {...ENCOUNTER} />);
      await acceptConsent();
      expect((await screen.findByRole('switch', { name: /Use the last signed visits as background/ })).getAttribute('aria-checked')).toBe('false');
    });

    it('offers none while a consent directive is in force, and says why', async () => {
      signedNoteRows = SIGNED;
      directiveRows = [{ effective_on: '2026-01-01', withdrawn_on: null }];
      render(<VoiceNoteGenerator {...ENCOUNTER} />);
      await acceptConsent();
      expect(await screen.findByText(/Previous visits are not used as background for this note: a consent directive is in force/)).toBeTruthy();
      expect(screen.queryByRole('switch', { name: /Use the last signed visits as background/ })).toBeNull();
      const body = await generate();
      expect(body).not.toHaveProperty('previousVisits');
    });

    it('says nothing for a patient with no signed note, and one that was withdrawn no longer counts', async () => {
      directiveRows = [{ effective_on: '2026-01-01', withdrawn_on: '2026-02-01' }];
      render(<VoiceNoteGenerator {...ENCOUNTER} />);
      await acceptConsent();
      const body = await generate();
      expect(body).not.toHaveProperty('previousVisits');
      expect(screen.queryByText(/Previous visits/)).toBeNull();
      expect(screen.queryByRole('switch', { name: /Use the last signed visits as background/ })).toBeNull();
    });
  });

  it('generates in the shape the saved organisation asks for', async () => {
    // Problem-oriented is a different set of headings, and the section list is
    // what the server renders into the prompt. If the preference did not reach
    // the request, generation would come back SOAP with nothing saying so.
    profileRow = { note_style_organization: 'problem-oriented' };
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();

    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/speak or type/i), {
        target: { value: 'Ten day cough, no fever. Chest clear. Ramipril 5 mg daily.' },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /generate .* note/i }));
    });

    await waitFor(() => expect(invoke).toHaveBeenCalledWith('voice-to-note', expect.anything()));
    const call = invoke.mock.calls.find(([name]) => name === 'voice-to-note');
    const body = (call?.[1] as { body: Record<string, unknown> }).body;
    expect((body.sections as Array<{ heading: string }>).map((s) => s.heading)).toEqual([
      'Reason for Visit',
      'Findings',
      'Problems and Plans',
      'Follow-up and Safety-netting',
    ]);
  });

  it('sends the saved length and format with the generation', async () => {
    profileRow = { note_style_length: 'brief', note_style_format: 'bullets' };
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();

    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/speak or type/i), {
        target: { value: 'Ten day cough, no fever.' },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /generate .* note/i }));
    });

    await waitFor(() => expect(invoke).toHaveBeenCalledWith('voice-to-note', expect.anything()));
    const call = invoke.mock.calls.find(([name]) => name === 'voice-to-note');
    const body = (call?.[1] as { body: Record<string, unknown> }).body;
    expect(body.noteLength).toBe('brief');
    expect(body.noteFormat).toBe('bullets');
  });

  it('offers the shape’s own order back after a stored one has been applied', async () => {
    // The wiring bug this exists for: the panel used to be handed the ordered
    // section list rather than the shape, so clearing the order redisplayed the
    // order it had just cleared, and the reset looked broken until a save and a
    // reload.
    profileRow = { note_section_order: ['Plan', 'Assessment'] };
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await openStylePanel();

    expect(order()).toEqual(['Plan', 'Assessment', 'Subjective', 'Objective']);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Use the order this shape defines/ }));
    });
    expect(order()).toEqual(['Subjective', 'Objective', 'Assessment', 'Plan']);
  });
});

describe('VoiceNoteGenerator — recording controls', () => {
  const mount = () => {
    const { rerender } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    return () => rerender(<VoiceNoteGenerator {...ENCOUNTER} />);
  };

  it('says "Recording" only while audio is actually being captured', async () => {
    // The safety property, at the screen. Every other state has to say what is
    // really happening, because a clinician who reads "Recording" while capture
    // has stopped is being told their consultation is safe when it is not.
    const rerender = mount();
    await acceptConsent();

    await applyDictation({ recordingState: 'recording', isListening: true }, rerender);
    expect(screen.getByText(/^Recording…$/)).toBeTruthy();

    for (const [state, label] of [
      ['paused', /Paused — not recording/],
      ['interrupted', /Stopped — not recording/],
      ['pausing', /Pausing — saving audio/],
      ['starting', /Opening the microphone/],
    ] as const) {
      await applyDictation({ recordingState: state, isListening: false }, rerender);
      expect(screen.queryByText(/^Recording…$/)).toBeNull();
      expect(screen.getByText(label)).toBeTruthy();
    }
  });

  it('offers Pause while recording and Resume while paused, never both', async () => {
    const rerender = mount();
    await acceptConsent();

    await applyDictation({ recordingState: 'recording', isListening: true }, rerender);
    expect(screen.getByRole('button', { name: /^Pause$/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Resume$/ })).toBeNull();

    await applyDictation({ recordingState: 'paused', isListening: false }, rerender);
    expect(screen.getByRole('button', { name: /^Resume$/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Pause$/ })).toBeNull();
  });

  it('can finish an encounter that is paused', async () => {
    // Audio already captured is worth transcribing. Requiring a resume first
    // would mean re-opening a microphone purely to close it again — and would
    // fail outright if it had been unplugged in the meantime.
    const rerender = mount();
    await acceptConsent();
    await applyDictation({ recordingState: 'paused', isListening: false }, rerender);

    const finish = screen.getByRole('button', { name: /Finish Recording/i });
    expect((finish as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { fireEvent.click(finish); });
    expect(dictation.toggleListening).toHaveBeenCalled();
  });

  it('keeps the patient locked while paused', async () => {
    // A paused encounter holds audio that belongs to the patient it was
    // captured for. Repointing the session would file their words to someone
    // else's chart — the hazard arriving through the new pause button, since
    // pausing also clears isListening and the lock used to be keyed on that.
    const props = { ...ENCOUNTER, onReleaseEncounter: vi.fn() };
    const { rerender } = render(<VoiceNoteGenerator {...props} />);
    const update = () => rerender(<VoiceNoteGenerator {...props} />);

    // Free before anything is captured.
    expect(screen.getByRole('button', { name: /different patient/i })).toBeTruthy();

    await applyDictation({ recordingState: 'recording', isListening: true }, update);
    expect(screen.queryByRole('button', { name: /different patient/i })).toBeNull();

    // Still locked once paused: the audio has not gone anywhere.
    await applyDictation({ recordingState: 'paused', isListening: false }, update);
    expect(screen.queryByRole('button', { name: /different patient/i })).toBeNull();

    // And released again only when the encounter is genuinely over.
    await applyDictation({ recordingState: 'ready', isListening: false }, update);
    expect(screen.getByRole('button', { name: /different patient/i })).toBeTruthy();
  });

  it('explains an interruption and what survived it, without resuming by itself', async () => {
    const rerender = mount();
    await acceptConsent();
    await applyDictation(
      {
        recordingState: 'interrupted',
        isListening: false,
        interruption: 'device-disconnected',
        capturedSeconds: 125,
      },
      rerender,
    );

    expect(screen.getByText(/microphone was disconnected/i)).toBeTruthy();
    // Says what was preserved, in the units the clinician is watching.
    expect(screen.getByText(/2:05 recorded so far is kept/i)).toBeTruthy();
    // And offers the deliberate action rather than taking it.
    expect(screen.getByRole('button', { name: /^Resume$/ })).toBeTruthy();
    expect(dictation.resumeListening).not.toHaveBeenCalled();
  });

  it('keeps a quiet room visibly distinct from a capture failure', async () => {
    // Same screen, different claim: one says the recording is still running.
    const rerender = mount();
    await acceptConsent();
    await applyDictation(
      { recordingState: 'recording', isListening: true, lowInput: true },
      rerender,
    );

    expect(screen.getByText(/Recording is still\s+running/i)).toBeTruthy();
    expect(screen.queryByText(/not recording/i)).toBeNull();
  });

  it('shows captured time apart from elapsed time once they diverge', async () => {
    const rerender = mount();
    await acceptConsent();
    await applyDictation(
      { recordingState: 'paused', isListening: false, capturedSeconds: 65, elapsedSeconds: 185 },
      rerender,
    );

    expect(screen.getByText(/1:05 captured/)).toBeTruthy();
    expect(screen.getByText(/3:05 elapsed/)).toBeTruthy();
  });

  it('does not draft a note when the encounter is merely paused', async () => {
    // Pausing clears isListening exactly as stopping does. Keyed on that, the
    // ambient pipeline would generate a note from half a consultation because
    // the clinician stepped out to take a call.
    dictation.mode = 'server' as never;
    const rerender = mount();
    await acceptConsent();
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: /ambient scribe mode/i })); });

    await applyDictation(
      { recordingState: 'recording', isListening: true, transcript: 'chest tightness on exertion' },
      rerender,
    );
    await applyDictation({ recordingState: 'paused', isListening: false }, rerender);

    expect(invoke.mock.calls.map(([name]) => name)).not.toContain('voice-to-note');

    // The same transition, but ending the encounter, still generates.
    await applyDictation({ recordingState: 'ready', isListening: false }, rerender);
    await waitFor(() =>
      expect(invoke.mock.calls.map(([name]) => name)).toContain('voice-to-note'),
    );
  });

  it('says why live words are missing on a chosen microphone', async () => {
    // Otherwise the absence of a preview reads exactly like a failed recording.
    const rerender = mount();
    await acceptConsent();
    await applyDictation(
      { recordingState: 'recording', isListening: true, previewUnavailableForDevice: true },
      rerender,
    );

    expect(screen.getByText(/only listen to the system default/i)).toBeTruthy();
  });

  it('keeps a failed recovery save visible after capture ends and offers a deliberate retry', async () => {
    const rerender = mount();
    await acceptConsent();
    await applyDictation({ recordingState: 'ready', isListening: false, flushFailed: true }, rerender);
    expect(screen.getByRole('alert').textContent).toContain('Some recovery audio is only in this tab');
    expect(screen.getByRole('button', { name: /Start Recording/i }).hasAttribute('disabled')).toBe(true);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry recovery save' })); });
    expect(dictation.retryRecoverySave).toHaveBeenCalledOnce();
  });

  it('blocks Clear and another retry while a recovery save is in flight', async () => {
    const rerender = mount();
    await applyDictation({ recordingState: 'ready', flushFailed: true, isSavingRecovery: true }, rerender);
    expect(screen.getByText('Saving recovery audio…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry recovery save' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Clear' }).hasAttribute('disabled')).toBe(true);
  });
});


describe('VoiceNoteGenerator — the saved-visit service', () => {
  it('leaves recording usable, and says what is not saved, when the service cannot be loaded', async () => {
    workspaceLoad = { data: null, error: { status: 503, message: 'Workspace service unavailable' } };
    const { container } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await waitFor(() => expect(screen.getByText(/Saved visits are not available right now/i)).toBeTruthy());
    expect(screen.getByText('Workspace service unavailable')).toBeTruthy();
    await acceptConsent();

    // The scribe is not locked: the microphone, the transcript box and Clear all work.
    const record = screen.getByRole('button', { name: /start recording/i }) as HTMLButtonElement;
    expect(record.disabled).toBe(false);
    expect((container.querySelector('#transcript') as HTMLTextAreaElement).disabled).toBe(false);
    expect(container.querySelector('fieldset')?.hasAttribute('disabled')).toBe(false);
    fireEvent.click(record);
    expect(dictation.toggleListening).toHaveBeenCalled();

    // ...but it cannot pretend to save: attaching waits for the reconnect.
    fireEvent.change(container.querySelector('#transcript')!, { target: { value: 'Chest tightness on exertion for two weeks.' } });
    workspaceLoad = { data: null, error: null };
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /retry saved visits/i })); });
    await waitFor(() => expect(screen.queryByText(/Saved visits are not available right now/i)).toBeNull());
  });

  it('offers the note of a visit that was already attached, rather than an empty editor', async () => {
    workspaceLoad = { data: { id: 'workspace-9', patient_id: 'pat-pipeline', appointment_id: null, owner_session: 'x', version: 3, payload: {}, state: 'attached', note_id: 'note-77', updated_at: '2026-09-27' }, error: null };
    const onOpenNote = vi.fn();
    render(<VoiceNoteGenerator {...ENCOUNTER} onOpenNote={onOpenNote} />);
    await waitFor(() => expect(screen.getByText(/Already attached/i)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /open the note/i }));
    expect(onOpenNote).toHaveBeenCalledWith('note-77');
  });
});


describe('VoiceNoteGenerator — the visit a note documents', () => {
  const visit = (id: string, status: string, at = '2026-09-29T15:00:00Z') =>
    ({ id, patient_id: 'pat-pipeline', scheduled_at: at, status, appointment_type: 'follow-up' });

  it('links a session started outside the schedule to the only visit under way, and says so', async () => {
    appointmentRows = [visit('appt-live', 'in-room')];
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await screen.findByText(/Linked to today's visit at/);
    await waitFor(() => expect(workspaceRequests.some(r => r.path.endsWith('/load') && r.body.appointmentId === 'appt-live')).toBe(true));
    // Never scoped to the un-linked session first and moved later.
    expect(workspaceRequests.filter(r => r.path.endsWith('/load')).every(r => r.body.appointmentId === null || r.body.appointmentId === 'appt-live')).toBe(true);
  });

  it('files the attached note against the linked visit', async () => {
    appointmentRows = [visit('appt-live', 'in-room')];
    const { container } = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await screen.findByText(/Linked to today's visit at/);
    await acceptConsent();
    fireEvent.change(container.querySelector('#transcript')!, { target: { value: 'Doctor: any chest pain. Patient: none. Ongoing cough for three weeks.' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Generate .* Note/ })); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /attach to encounter/i })); });
    await waitFor(() => expect(workspaceRequests.some(r => r.path.endsWith('/attach'))).toBe(true));
    const attach = workspaceRequests.find(r => r.path.endsWith('/attach'))!;
    expect(attach.body.appointmentId).toBe('appt-live');
    // No new recording or workspace was ever scoped to anything else.
    expect(workspaceRequests.filter(r => !r.path.endsWith('/load')).every(r => r.body.appointmentId === 'appt-live')).toBe(true);
  });

  it('keeps the microphone waiting for the answer, so the visit cannot change under a recording', async () => {
    let release!: () => void;
    appointmentGate = new Promise<void>(resolve => { release = resolve; });
    appointmentRows = [visit('appt-live', 'in-room')];
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await acceptConsent();
    await screen.findByText(/Checking today's visits/);
    expect((screen.getByRole('button', { name: /start recording/i }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { release(); });
    await screen.findByText(/Linked to today's visit at/);
    expect((screen.getByRole('button', { name: /start recording/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('does not guess between two visits under way, or link a visit that is already over', async () => {
    appointmentRows = [visit('appt-1', 'in-room'), visit('appt-2', 'checked-in')];
    const view = render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await waitFor(() => expect(appointmentReads).toBeGreaterThan(0));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(screen.queryByText(/Linked to today's visit/)).toBeNull();
    view.unmount();
    appointmentRows = [visit('appt-3', 'completed')];
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await waitFor(() => expect(appointmentReads).toBeGreaterThanOrEqual(2));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(screen.queryByText(/Linked to today's visit/)).toBeNull();
  });

  it('lets the clinician decline the link before anything is recorded', async () => {
    appointmentRows = [visit('appt-live', 'in-room')];
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    await screen.findByText(/Linked to today's visit at/);
    fireEvent.click(screen.getByRole('button', { name: 'Do not link' }));
    await waitFor(() => expect(screen.queryByText(/Linked to today's visit/)).toBeNull());
    await waitFor(() => expect(workspaceRequests.filter(r => r.path.endsWith('/load')).at(-1)?.body.appointmentId).toBeNull());
  });

  it('does not look for a visit when the encounter was started from the schedule', async () => {
    appointmentRows = [visit('appt-live', 'in-room')];
    render(<VoiceNoteGenerator {...ENCOUNTER} appointmentId="appt-scheduled" />);
    await waitFor(() => expect(templateFetches).toBe(1));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(appointmentReads).toBe(0);
    expect(screen.queryByText(/Linked to today's visit/)).toBeNull();
    expect(workspaceRequests.find(r => r.path.endsWith('/load'))?.body.appointmentId).toBe('appt-scheduled');
  });
});

describe('VoiceNoteGenerator — a virtual visit', () => {
  const source = () => screen.getByRole('combobox', { name: 'Recording source' }) as HTMLSelectElement;
  /** A desktop browser, which can be asked for a call's audio. jsdom, like a phone, cannot. */
  const canShareCalls = () =>
    Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia: vi.fn() }, configurable: true });
  afterEach(() => {
    // Unmount first: the microphone picker stops listening for device changes on the way out.
    cleanup();
    delete (navigator as { mediaDevices?: unknown }).mediaDevices;
  });

  it('listens to the call from the start of a video visit', () => {
    canShareCalls();
    render(<VoiceNoteGenerator {...ENCOUNTER} appointmentId="appt-scheduled" appointmentType="telehealth" />);
    expect(source().value).toBe('telehealth');
    expect(screen.getByRole('checkbox', { name: /all call participants/i })).toBeTruthy();
  });

  it('records the room on a browser that cannot capture a call', () => {
    render(<VoiceNoteGenerator {...ENCOUNTER} appointmentId="appt-scheduled" appointmentType="telehealth" />);
    expect(source().value).toBe('microphone');
  });

  it('starts a phone visit on the microphone and says how either kind of phone is heard', () => {
    canShareCalls();
    render(<VoiceNoteGenerator {...ENCOUNTER} appointmentId="appt-scheduled" appointmentType="phone" />);
    expect(source().value).toBe('microphone');
    expect(screen.getByText(/put the call on speaker/)).toBeTruthy();
  });

  it('follows a video visit it linked by itself, until the link is declined', async () => {
    canShareCalls();
    appointmentRows = [{ id: 'appt-live', patient_id: 'pat-pipeline', scheduled_at: '2026-09-29T15:00:00Z', status: 'in-room', appointment_type: 'telehealth' }];
    render(<VoiceNoteGenerator {...ENCOUNTER} />);
    expect(source().value).toBe('microphone');
    await screen.findByText(/Linked to today's visit at/);
    await waitFor(() => expect(source().value).toBe('telehealth'));
    fireEvent.click(screen.getByRole('button', { name: 'Do not link' }));
    await waitFor(() => expect(source().value).toBe('microphone'));
  });
});
