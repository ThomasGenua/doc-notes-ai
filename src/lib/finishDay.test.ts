import { describe, it, expect } from 'vitest';
import {
  ACTIVE_RECORDING_MINUTES,
  buildFinishDay,
  countByStage,
  recordingStage,
  recoveryExpiry,
  type FinishDayAppointment,
  type FinishDayDraft,
  type FinishDayEncounter,
  type FinishDayNote,
  type FinishDayRecording,
  STAGE_LABELS,
  STAGE_ACTIONS,
  STAGE_HINTS,
} from './finishDay';
import { RECOVERY_WINDOW_HOURS } from './recordingRecovery';

/**
 * The classifier decides what a clinician is told is left at the end of a day.
 * Every case here is one where being wrong is quiet: the screen says less than
 * the truth, and going home is the action taken on it.
 *
 * Times are written as instants in the clinic zone (America/Toronto) so the
 * clinic-day boundaries are the ones the product uses, not the runner's.
 */

// Toronto is UTC-4 in September, so 09:00 local is 13:00Z.
const DAY = new Date('2026-09-15T12:00:00'); // local-fields Date, as clinicToday returns
const NOW = new Date('2026-09-15T22:00:00Z'); // 18:00 Toronto, end of clinic day
const at = (iso: string) => iso;

function appointment(over: Partial<FinishDayAppointment> = {}): FinishDayAppointment {
  return {
    id: 'appt-1',
    patient_id: 'pat-1',
    patient_name: 'Ada Okoye',
    scheduled_at: at('2026-09-15T13:00:00Z'),
    status: 'completed',
    ...over,
  };
}

function note(over: Partial<FinishDayNote> = {}): FinishDayNote {
  return {
    id: 'note-1',
    patient_id: 'pat-1',
    patient_name: 'Ada Okoye',
    appointment_id: 'appt-1',
    status: 'draft',
    created_at: at('2026-09-15T13:30:00Z'),
    updated_at: at('2026-09-15T13:30:00Z'),
    version: 1,
    ...over,
  };
}

function recording(over: Partial<FinishDayRecording> = {}): FinishDayRecording {
  return {
    id: 'rec-1',
    patient_id: 'pat-1',
    appointment_id: 'appt-1',
    segment_count: 4,
    duration_seconds: 120,
    status: 'recording',
    started_at: at('2026-09-15T13:05:00Z'),
    updated_at: at('2026-09-15T13:20:00Z'),
    ...over,
  };
}

function build(over: Partial<Parameters<typeof buildFinishDay>[0]> = {}): FinishDayEncounter[] {
  return buildFinishDay({
    appointments: [],
    notes: [],
    drafts: [],
    recordings: [],
    handoffs: [],
    day: DAY,
    now: NOW,
    ...over,
  });
}

const stages = (rows: FinishDayEncounter[]) => rows.map((r) => r.stage);
const keys = (rows: FinishDayEncounter[]) => rows.map((r) => r.key);

describe('a visit the patient attended', () => {
  it('is outstanding when nothing documents it', () => {
    const rows = build({ appointments: [appointment()] });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.stage).toBe('not-documented');
    expect(rows[0]!.appointmentId).toBe('appt-1');
    expect(rows[0]!.noteId).toBeNull();
  });

  it('is not outstanding once a note is linked to it', () => {
    expect(build({ appointments: [appointment()], notes: [note({ status: 'approved' })], handoffs: [{ note_id: 'note-1', status: 'export_confirmed' }] })).toEqual([]);
  });

  it.each(['cancelled', 'no-show', 'scheduled', 'confirmed'])(
    'is not chased when the appointment is %s',
    (status) => {
      expect(build({ appointments: [appointment({ status })] })).toEqual([]);
    },
  );

  it('carries over when it happened before the day being finished', () => {
    // Yesterday's visit, still undocumented. The reason this screen exists.
    const rows = build({
      appointments: [appointment({ scheduled_at: at('2026-09-14T13:00:00Z') })],
    });
    expect(rows[0]!.carriedOver).toBe(true);
    expect(rows[0]!.stage).toBe('not-documented');
  });

  it('is documented again after its note was rejected', () => {
    // A rejected note is not documentation, and the visit it came from has to
    // come back rather than disappearing with it.
    const rows = build({
      appointments: [appointment()],
      notes: [note({ status: 'rejected' })],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.stage).toBe('not-documented');
    expect(rows[0]!.hadRejectedNote).toBe(true);
  });
});

describe('a visit whose documenting note was not among the rows', () => {
  // Finish-my-day reads only unfinished work, so a documented visit arrives
  // as context — with the database's record of its note, not the note itself.
  it('is not called undocumented', () => {
    const rows = build({ appointments: [appointment({ documenting_note_id: 'note-elsewhere' })] });
    expect(rows).toEqual([]);
  });

  it('is undocumented when the column is null and no note is present', () => {
    expect(stages(build({ appointments: [appointment({ documenting_note_id: null })] }))).toEqual(['not-documented']);
  });

  it('opens the note the database says documents it', () => {
    const rows = build({
      appointments: [appointment({ documenting_note_id: 'note-elsewhere' })],
      recordings: [recording({ updated_at: '2026-09-15T13:20:00Z' })],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.noteId).toBe('note-elsewhere');
  });

  it('is not a candidate for an unlinked note to be linked to', () => {
    // A documented visit has nothing to be linked; flagging the note as a
    // link to resolve would send the clinician looking for a problem.
    const rows = build({
      appointments: [appointment({ documenting_note_id: 'note-elsewhere' })],
      notes: [note({ id: 'note-2', appointment_id: null, status: 'approved' })],
      handoffs: [{ note_id: 'note-2', status: 'export_confirmed' }],
    });
    expect(rows).toEqual([]);
  });
});

describe('two visits by one patient on the same day', () => {
  const morning = appointment({ id: 'appt-am', scheduled_at: at('2026-09-15T13:00:00Z') });
  const afternoon = appointment({ id: 'appt-pm', scheduled_at: at('2026-09-15T19:00:00Z') });

  it('leaves the undocumented one outstanding when the other has a note', () => {
    const rows = build({
      appointments: [morning, afternoon],
      notes: [note({ appointment_id: 'appt-am', status: 'approved' })],
      handoffs: [{ note_id: 'note-1', status: 'export_confirmed' }],
    });
    expect(keys(rows)).toEqual(['appointment:appt-pm']);
  });

  it('never merges them into one row', () => {
    const rows = build({ appointments: [morning, afternoon] });
    expect(keys(rows)).toEqual(['appointment:appt-am', 'appointment:appt-pm']);
  });

  it('does not let one unlinked note clear both', () => {
    // The predecessor matched an unlinked note to a visit by patient and day.
    // With two visits that silently cleared the wrong one. Here the note is a
    // link to resolve and both visits stay outstanding.
    const rows = build({
      appointments: [morning, afternoon],
      notes: [note({ id: 'note-loose', appointment_id: null, status: 'approved' })],
      handoffs: [{ note_id: 'note-loose', status: 'export_confirmed' }],
    });
    expect(keys(rows).sort()).toEqual(['appointment:appt-am', 'appointment:appt-pm', 'note:note-loose']);
    expect(rows.find((r) => r.key === 'note:note-loose')!.stage).toBe('needs-link');
  });
});

describe('encounters without an appointment', () => {
  it('treats a note with no candidate visit as a walk-in, not an error', () => {
    const rows = build({
      notes: [note({ appointment_id: null, patient_id: 'pat-walkin', status: 'draft' })],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.walkIn).toBe(true);
    expect(rows[0]!.stage).toBe('not-signed');
    expect(rows[0]!.outstanding).not.toContain('needs-link');
  });

  it('flags a link to resolve when the same patient has an undocumented visit that day', () => {
    const rows = build({
      appointments: [appointment()],
      notes: [note({ id: 'note-loose', appointment_id: null, status: 'draft' })],
    });
    const loose = rows.find((r) => r.key === 'note:note-loose')!;
    expect(loose.stage).toBe('needs-link');
    // The visit is still reported. Two true rows rather than one guess.
    expect(rows.find((r) => r.key === 'appointment:appt-1')!.stage).toBe('not-documented');
  });

  it('does not flag a link when the candidate visit is on another day', () => {
    const rows = build({
      appointments: [appointment({ scheduled_at: at('2026-09-14T13:00:00Z') })],
      notes: [note({ id: 'note-loose', appointment_id: null, status: 'draft' })],
    });
    expect(rows.find((r) => r.key === 'note:note-loose')!.outstanding).not.toContain('needs-link');
  });

  it('does not flag a link when the patient is unknown', () => {
    const rows = build({
      appointments: [appointment()],
      notes: [note({ id: 'note-loose', appointment_id: null, patient_id: null, status: 'draft' })],
    });
    expect(rows.find((r) => r.key === 'note:note-loose')!.outstanding).not.toContain('needs-link');
  });
});

describe('notes', () => {
  it('reports an unsigned note far older than any day window', () => {
    // Status-based, not date-based: an unsigned note from three months ago is
    // the one most likely to be forgotten, and a 30-day window loses it.
    const rows = build({
      notes: [
        note({
          appointment_id: null,
          patient_id: 'pat-old',
          created_at: at('2026-05-02T13:00:00Z'),
          updated_at: at('2026-05-02T13:00:00Z'),
          status: 'draft',
        }),
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.stage).toBe('not-signed');
    expect(rows[0]!.carriedOver).toBe(true);
  });

  it.each(['draft', 'transcript_pending', 'soap_pending'])('treats %s as unsigned', (status) => {
    expect(stages(build({ notes: [note({ appointment_id: null, status })] }))).toEqual(['not-signed']);
  });

  it('reports a signed note whose handoff was never confirmed', () => {
    const rows = build({ notes: [note({ appointment_id: null, status: 'approved' })] });
    expect(rows[0]!.stage).toBe('not-in-emr');
  });

  it('does not chase a note the ledger says arrived', () => {
    expect(
      build({
        notes: [note({ appointment_id: null, status: 'approved' })],
        handoffs: [{ note_id: 'note-1', status: 'export_confirmed' }],
      }),
    ).toEqual([]);
  });

  it('still chases a note whose export was only attempted', () => {
    // Attempting an export is copying or downloading. It is not filing.
    const rows = build({
      notes: [note({ appointment_id: null, status: 'approved' })],
      handoffs: [{ note_id: 'note-1', status: 'export_attempted' }],
    });
    expect(rows[0]!.stage).toBe('not-in-emr');
  });
});

describe('autosaved edits', () => {
  const draft: FinishDayDraft = { note_id: 'note-1', base_version: 1, updated_at: at('2026-09-15T14:00:00Z') };

  it('is outstanding when a draft row exists for a note that can still be edited', () => {
    for (const status of ['draft', 'transcript_pending', 'soap_pending']) {
      const rows = build({ notes: [note({ appointment_id: null, status })], drafts: [draft] });
      expect(rows, status).toHaveLength(1);
      expect(rows[0]!.stage, status).toBe('draft-unreconciled');
    }
  });

  it('is ignored when the note it belonged to has since been signed', () => {
    // Autosaved edits to a note that no longer accepts any are stale, not
    // unfinished. Old ones remain in the table after signing.
    const rows = build({
      notes: [note({ appointment_id: null, status: 'approved' })],
      drafts: [draft],
      handoffs: [{ note_id: 'note-1', status: 'export_confirmed' }],
    });
    expect(rows).toEqual([]);
  });

  it('still leaves a signed note with a stale draft outstanding for its handoff, and only that', () => {
    const rows = build({ notes: [note({ appointment_id: null, status: 'approved' })], drafts: [draft] });
    expect(rows[0]!.outstanding).toEqual(['not-in-emr']);
  });

  it('outranks signing, because unreviewed edits are the thing that gets lost', () => {
    const rows = build({ notes: [note({ appointment_id: null })], drafts: [draft] });
    expect(rows[0]!.stage).toBe('draft-unreconciled');
    expect(rows[0]!.outstanding).toEqual(['draft-unreconciled', 'not-signed']);
  });

  it('is not invented for a note with no draft row', () => {
    expect(build({ notes: [note({ appointment_id: null })] })[0]!.outstanding).toEqual(['not-signed']);
  });
});

describe('recordings', () => {
  const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();
  const hoursAgo = (n: number) => new Date(NOW.getTime() - n * 3_600_000).toISOString();

  it('treats a row written moments ago as possibly still running elsewhere', () => {
    const r = recording({ updated_at: minutesAgo(ACTIVE_RECORDING_MINUTES - 1) });
    expect(recordingStage(r, NOW)).toBe('recording-active');
  });

  it('offers recovery once it has gone quiet, while audio is still held', () => {
    const r = recording({ updated_at: minutesAgo(ACTIVE_RECORDING_MINUTES + 1) });
    expect(recordingStage(r, NOW)).toBe('recording-recoverable');
  });

  it('says nothing was captured rather than offering an empty recovery', () => {
    const r = recording({ segment_count: 0, updated_at: hoursAgo(1) });
    expect(recordingStage(r, NOW)).toBe('recording-empty');
  });

  it('does not call a just-started recording empty', () => {
    // The recorder flushes every 30 seconds, so a recording that began moments
    // ago has no segment yet. Reporting it as "captured nothing" would put a
    // live encounter on the screen as an abandoned one.
    const r = recording({ segment_count: 0, updated_at: minutesAgo(1) });
    expect(recordingStage(r, NOW)).toBe('recording-active');
  });

  it('reports audio past the recovery window as no longer available', () => {
    const r = recording({ updated_at: hoursAgo(RECOVERY_WINDOW_HOURS + 1) });
    expect(recordingStage(r, NOW)).toBe('recording-expired');
  });

  it('reports a row the retention purge marked expired', () => {
    expect(recordingStage(recording({ status: 'expired' }), NOW)).toBe('recording-expired');
  });

  describe('one the retention purge removed', () => {
    const expired = (over: Partial<FinishDayRecording> = {}) =>
      recording({ status: 'expired', segment_count: 0, ...over });

    it('has nothing outstanding once the clinician has acknowledged it', () => {
      const r = expired({ expiry_acknowledged_at: minutesAgo(5) });
      expect(recordingStage(r, NOW)).toBeNull();
      expect(build({ recordings: [r] })).toEqual([]);
    });

    it('names the recordings that can be acknowledged', () => {
      const rows = build({ recordings: [expired({ id: 'rec-a', appointment_id: null }), expired({ id: 'rec-b', appointment_id: null })] });
      expect(rows).toHaveLength(2);
      expect(rows.map((r) => r.expiredRecordingIds).sort()).toEqual([['rec-a'], ['rec-b']]);
    });

    it('has nothing to acknowledge for a recording that is not expired', () => {
      const rows = build({ recordings: [recording({ updated_at: hoursAgo(1) })] });
      expect(rows[0]!.expiredRecordingIds).toEqual([]);
    });

    it('drops off once its visit has a note', () => {
      const viaNote = build({
        appointments: [appointment()],
        notes: [note({ status: 'approved' })],
        handoffs: [{ note_id: 'note-1', status: 'export_confirmed' }],
        recordings: [expired()],
      });
      expect(viaNote).toEqual([]);
      const viaColumn = build({
        appointments: [appointment({ documenting_note_id: 'note-1' })],
        recordings: [expired()],
      });
      expect(viaColumn).toEqual([]);
    });

    it('stays, beside the missing note, while its visit has none', () => {
      const rows = build({ appointments: [appointment()], recordings: [expired()] });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.outstanding).toEqual(['not-documented', 'recording-expired']);
      expect(rows[0]!.expiredRecordingIds).toEqual(['rec-1']);
    });

    it('stays when it is linked to no visit', () => {
      const rows = build({ recordings: [expired({ appointment_id: null })] });
      expect(stages(rows)).toEqual(['recording-expired']);
    });

    it('does not hide a recoverable recording on a documented visit', () => {
      // Only the loss of audio is dropped once the visit has a note. Audio that
      // can still be recovered is still worth saying.
      const rows = build({
        appointments: [appointment({ documenting_note_id: 'note-1' })],
        recordings: [recording({ updated_at: hoursAgo(1) })],
      });
      expect(stages(rows)).toEqual(['recording-recoverable']);
    });
  });

  it.each(['claimed', 'discarded'])('has nothing outstanding once %s', (status) => {
    expect(recordingStage(recording({ status }), NOW)).toBeNull();
    expect(build({ recordings: [recording({ status })] })).toEqual([]);
  });

  it('does not claim a row whose timestamp is unusable', () => {
    // A future or unparseable timestamp is not evidence of abandonment, and
    // treating it as recoverable would offer audio that may still be live.
    expect(recordingStage(recording({ updated_at: 'not a date' }), NOW)).toBe('recording-active');
    expect(recordingStage(recording({ updated_at: new Date(NOW.getTime() + 60_000).toISOString() }), NOW)).toBe('recording-active');
  });

  it('publishes when recovery stops being offered', () => {
    const r = recording({ updated_at: at('2026-09-15T13:20:00Z') });
    expect(recoveryExpiry(r)!.toISOString()).toBe(
      new Date(Date.parse(r.updated_at) + RECOVERY_WINDOW_HOURS * 3_600_000).toISOString(),
    );
  });

  it('surfaces recoverable audio that never became a note', () => {
    const rows = build({
      recordings: [recording({ appointment_id: null, updated_at: minutesAgo(30) })],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.stage).toBe('recording-recoverable');
    expect(rows[0]!.recordingId).toBe('rec-1');
    expect(rows[0]!.recoveryExpiresAt).not.toBeNull();
    expect(rows[0]!.recordedSeconds).toBe(120);
  });

  it('joins a recording to its visit through the appointment it carries', () => {
    const rows = build({
      appointments: [appointment()],
      recordings: [recording({ updated_at: minutesAgo(30) })],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.key).toBe('appointment:appt-1');
    expect(rows[0]!.outstanding).toEqual(['recording-recoverable', 'not-documented']);
    // Recoverable audio expires; an undocumented visit does not.
    expect(rows[0]!.stage).toBe('recording-recoverable');
  });

  it('reports recoverable audio rather than an empty attempt when both exist', () => {
    const rows = build({
      recordings: [
        recording({ id: 'rec-empty', appointment_id: 'appt-1', segment_count: 0 }),
        recording({ id: 'rec-good', appointment_id: 'appt-1', updated_at: minutesAgo(30) }),
      ],
      appointments: [appointment()],
    });
    expect(rows[0]!.outstanding).toContain('recording-recoverable');
    expect(rows[0]!.outstanding).not.toContain('recording-empty');
  });
});

describe('ordering and counting', () => {
  it('puts the most urgent stage first and the oldest first within it', () => {
    const rows = build({
      appointments: [
        appointment({ id: 'a-late', scheduled_at: at('2026-09-15T19:00:00Z') }),
        appointment({ id: 'a-early', scheduled_at: at('2026-09-15T13:00:00Z') }),
      ],
      notes: [note({ id: 'n', appointment_id: null, patient_id: 'pat-other', status: 'approved' })],
    });
    expect(stages(rows)).toEqual(['not-documented', 'not-documented', 'not-in-emr']);
    expect(keys(rows).slice(0, 2)).toEqual(['appointment:a-early', 'appointment:a-late']);
  });

  it('counts each encounter once, under the action it is waiting for', () => {
    const rows = build({
      appointments: [appointment()],
      notes: [note({ id: 'n2', appointment_id: null, patient_id: 'pat-2', status: 'approved' })],
    });
    const counts = countByStage(rows);
    expect(counts['not-documented']).toBe(1);
    expect(counts['not-in-emr']).toBe(1);
    expect(counts['not-signed']).toBe(0);
  });

  it('reports last activity from the artefacts, not from the appointment time', () => {
    const rows = build({
      appointments: [appointment()],
      notes: [note({ updated_at: at('2026-09-15T16:45:00Z') })],
    });
    expect(rows[0]!.lastActivityAt.toISOString()).toBe('2026-09-15T16:45:00.000Z');
  });
});

describe('stage copy and the interface catalog', () => {
  it('has every label, action and hint in the catalog, in six languages', async () => {
    // The day close-out renders these through ui() from a map, which the
    // catalog-coverage test cannot see through; they are checked here by name.
    const { UI_MESSAGES } = await import('./uiMessages');
    const { SOURCE_LABELS } = await import('@/hooks/useFinishDay');
    for (const source of [
      ...Object.values(STAGE_LABELS),
      ...Object.values(STAGE_ACTIONS),
      ...Object.values(STAGE_HINTS),
      ...Object.values(SOURCE_LABELS),
    ]) {
      expect(Object.prototype.hasOwnProperty.call(UI_MESSAGES, source), source).toBe(true);
      expect(UI_MESSAGES[source as keyof typeof UI_MESSAGES]).toHaveLength(6);
    }
  });
});
