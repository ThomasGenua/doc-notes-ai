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
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    from: () => ({
      insert: () => ({ select: () => ({ single: async () => ({ data: { id: 'note-1' }, error: null }) }) }),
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

const { VoiceNoteGenerator } = await import('./VoiceNoteGenerator');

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
