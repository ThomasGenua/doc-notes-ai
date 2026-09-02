import { describe, it, expect } from 'vitest';
import {
  FLUSH_SECONDS,
  RECOVERY_WINDOW_HOURS,
  describeDuration,
  isRecoverable,
  pendingSeconds,
  pickRecoverable,
  shouldFlush,
  type OpenRecording,
} from './recordingRecovery';
import { BYTES_PER_SECOND } from './audio';

/** A chunk holding exactly this many seconds of 16 kHz mono Int16 PCM. */
function seconds(count: number): Int16Array {
  return new Int16Array((BYTES_PER_SECOND / 2) * count);
}

const NOW = new Date('2026-09-02T12:00:00Z');

function row(over: Partial<OpenRecording> = {}): OpenRecording {
  return {
    id: 'rec-1',
    patient_id: 'pat-1',
    appointment_id: null,
    segment_keys: ['user-1/a.wav', 'user-1/b.wav', 'user-1/c.wav'],
    duration_seconds: 90,
    status: 'recording',
    started_at: '2026-09-02T11:00:00Z',
    updated_at: '2026-09-02T11:30:00Z',
    ...over,
  };
}

describe('when audio is written', () => {
  it('measures the buffer in seconds of speech', () => {
    expect(pendingSeconds([seconds(5), seconds(7)])).toBe(12);
  });

  it('holds a short buffer rather than uploading every fragment', () => {
    expect(shouldFlush([seconds(FLUSH_SECONDS - 1)])).toBe(false);
  });

  it('writes once the interval is reached', () => {
    expect(shouldFlush([seconds(FLUSH_SECONDS)])).toBe(true);
  });

  it('writes the last partial segment when the recording stops', () => {
    // Otherwise the closing minute of every encounter — often the plan — is
    // the one stretch that never became durable.
    expect(shouldFlush([seconds(2)], true)).toBe(true);
  });

  it('writes nothing when there is nothing buffered', () => {
    expect(shouldFlush([], true)).toBe(false);
  });
});

describe('what is worth offering back', () => {
  it('offers a recording that was left open', () => {
    expect(isRecoverable(row(), NOW)).toBe(true);
  });

  it('does not offer one whose transcript already reached a note', () => {
    expect(isRecoverable(row({ status: 'claimed' }), NOW)).toBe(false);
  });

  it('does not offer one the clinician already declined', () => {
    expect(isRecoverable(row({ status: 'discarded' }), NOW)).toBe(false);
  });

  it('does not offer a microphone that was opened and closed', () => {
    // Nothing was captured. Prompting here teaches the clinician to dismiss
    // the prompt unread, which is how the real one gets missed.
    expect(isRecoverable(row({ segment_keys: [] }), NOW)).toBe(false);
  });

  it('stops offering after the recovery window', () => {
    const stale = new Date(NOW.getTime() - (RECOVERY_WINDOW_HOURS + 1) * 3600_000);
    expect(isRecoverable(row({ updated_at: stale.toISOString() }), NOW)).toBe(false);
  });

  it('still offers one from just inside the window', () => {
    const old = new Date(NOW.getTime() - (RECOVERY_WINDOW_HOURS - 1) * 3600_000);
    expect(isRecoverable(row({ updated_at: old.toISOString() }), NOW)).toBe(true);
  });

  it('ignores a row with an unreadable timestamp rather than guessing', () => {
    expect(isRecoverable(row({ updated_at: 'not a date' }), NOW)).toBe(false);
  });

  it('picks the most recent when several were left open', () => {
    const picked = pickRecoverable(
      [
        row({ id: 'older', updated_at: '2026-09-02T09:00:00Z' }),
        row({ id: 'newest', updated_at: '2026-09-02T11:45:00Z' }),
        row({ id: 'claimed', status: 'claimed', updated_at: '2026-09-02T11:59:00Z' }),
      ],
      'pat-1',
      NOW,
    );
    expect(picked?.id).toBe('newest');
  });

  it('picks nothing when nothing qualifies', () => {
    expect(pickRecoverable([row({ segment_keys: [] })], 'pat-1', NOW)).toBeNull();
  });

  it('never offers another patient’s recording to this encounter', () => {
    // Taking it would drop one patient's words into another's transcript, and
    // the note is filed where the session is bound. That is the wrong-patient
    // hazard the scribe binding closes, arriving through the back door.
    const other = row({ id: 'bens', patient_id: 'pat-2' });
    expect(pickRecoverable([other], 'pat-1', NOW)).toBeNull();
    expect(pickRecoverable([other], 'pat-2', NOW)?.id).toBe('bens');
  });

  it('offers nothing at all when the session has no patient', () => {
    // With nobody to match against, any choice is a guess.
    expect(pickRecoverable([row()], null, NOW)).toBeNull();
  });
});

describe('describing it to a clinician', () => {
  it.each([
    [20, 'under a minute'],
    [60, 'about a minute'],
    [95, 'about 2 minutes'],
    [900, 'about 15 minutes'],
  ])('renders %i seconds as "%s"', (input, expected) => {
    expect(describeDuration(input)).toBe(expected);
  });
});
