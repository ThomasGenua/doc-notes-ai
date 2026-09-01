import { describe, it, expect } from 'vitest';
import {
  buildCloseout,
  countByStage,
  type CloseoutAppointment,
  type CloseoutHandoff,
  type CloseoutNote,
} from './dayCloseout';

/**
 * The day being closed out. A calendar-date carrier, the shape `clinicToday`
 * produces, because that is what the view passes.
 */
const DAY = new Date('2026-09-01T12:00:00');

/** 09:00 in Toronto on that day, expressed as the UTC instant it is. */
const NINE_AM = '2026-09-01T13:00:00.000Z';
const TEN_AM = '2026-09-01T14:00:00.000Z';

/** 21:00 in Toronto — already the next calendar day in UTC. */
const NINE_PM = '2026-09-02T01:00:00.000Z';

function appointment(over: Partial<CloseoutAppointment> = {}): CloseoutAppointment {
  return {
    id: 'appt-1',
    patient_id: 'pat-1',
    patient_name: 'Jordan Avery',
    scheduled_at: NINE_AM,
    status: 'completed',
    ...over,
  };
}

function note(over: Partial<CloseoutNote> = {}): CloseoutNote {
  return {
    id: 'note-1',
    patient_id: 'pat-1',
    patient_name: 'Jordan Avery',
    appointment_id: 'appt-1',
    status: 'approved',
    created_at: NINE_AM,
    ...over,
  };
}

const confirmed = (noteId: string): CloseoutHandoff => ({
  note_id: noteId,
  status: 'export_confirmed',
});

function build(input: {
  appointments?: CloseoutAppointment[];
  notes?: CloseoutNote[];
  handoffs?: CloseoutHandoff[];
  day?: Date;
}) {
  return buildCloseout({
    appointments: input.appointments ?? [],
    notes: input.notes ?? [],
    handoffs: input.handoffs ?? [],
    day: input.day ?? DAY,
  });
}

describe('a visit with no note', () => {
  it('is reported when the patient was seen', () => {
    const items = build({ appointments: [appointment()] });
    expect(items.map((i) => i.stage)).toEqual(['not-documented']);
    expect(items[0].appointmentId).toBe('appt-1');
  });

  it.each(['checked-in', 'in-room', 'with-provider', 'checkout', 'completed'])(
    'counts %s as a visit that happened',
    (status) => {
      expect(build({ appointments: [appointment({ status })] })).toHaveLength(1);
    },
  );

  it.each(['scheduled', 'confirmed', 'cancelled', 'no-show'])(
    'does not chase %s',
    (status) => {
      // Not yet arrived, or nothing to write. Either way it is not unfinished
      // work at the end of the day.
      expect(build({ appointments: [appointment({ status })] })).toEqual([]);
    },
  );

  it('is cleared by a note linked to the appointment', () => {
    // The note is signed and its handoff confirmed, so nothing about this
    // encounter is outstanding. Without the handoff the note would still be
    // listed — at a later stage — which is the point of the third rule.
    const items = build({
      appointments: [appointment()],
      notes: [note()],
      handoffs: [confirmed('note-1')],
    });
    expect(items).toEqual([]);
  });

  it('is NOT cleared by a rejected note', () => {
    // A rejected note is not the record of the visit. If it cleared the
    // appointment the encounter would vanish from the queue with nothing
    // written about it anywhere.
    const items = build({
      appointments: [appointment()],
      notes: [note({ status: 'rejected' })],
    });
    expect(items.map((i) => i.stage)).toEqual(['not-documented']);
  });

  it('is cleared by an unlinked note for the same patient the same day', () => {
    // The scribe allows recording without picking an appointment, so a note
    // with no appointment_id still documents the visit.
    const items = build({
      appointments: [appointment()],
      notes: [note({ appointment_id: null, created_at: TEN_AM })],
      handoffs: [confirmed('note-1')],
    });
    expect(items).toEqual([]);
  });

  it('is not cleared by an unlinked note from a different day', () => {
    const items = build({
      appointments: [appointment()],
      notes: [note({ appointment_id: null, created_at: '2026-08-31T14:00:00.000Z' })],
    });
    expect(items.map((i) => i.stage)).toContain('not-documented');
  });

  it('leaves one visit open when a patient is seen twice and one note exists', () => {
    // The direction of error that matters. Matching by patient alone would
    // clear both appointments and hide a visit nobody documented.
    const items = build({
      appointments: [
        appointment({ id: 'appt-1', scheduled_at: NINE_AM }),
        appointment({ id: 'appt-2', scheduled_at: TEN_AM }),
      ],
      notes: [note({ appointment_id: null, created_at: NINE_AM })],
      handoffs: [confirmed('note-1')],
    });
    expect(items.map((i) => i.appointmentId)).toEqual(['appt-2']);
  });

  it('buckets a late-evening note by the clinic day, not the UTC day', () => {
    // 21:00 in Toronto is 01:00 UTC tomorrow. Reading the calendar date off
    // the instant would put this note on the wrong day and report the visit
    // as undocumented.
    const items = build({
      appointments: [appointment({ scheduled_at: NINE_PM })],
      notes: [note({ appointment_id: null, created_at: NINE_PM })],
      handoffs: [confirmed('note-1')],
    });
    expect(items).toEqual([]);
  });
});

describe('a draft that was never signed', () => {
  it.each(['draft', 'transcript_pending', 'soap_pending'])(
    'reports a note in %s',
    (status) => {
      const items = build({ notes: [note({ status })] });
      expect(items.map((i) => i.stage)).toEqual(['not-signed']);
      expect(items[0].noteId).toBe('note-1');
    },
  );

  it('does not report a rejected note as awaiting signature', () => {
    // It was acted on. It resurfaces as an undocumented visit instead.
    expect(build({ notes: [note({ status: 'rejected' })] })).toEqual([]);
  });

  it('does not use the treatment plan as the signal', () => {
    // WorklistView defines an unsigned note as `treatment_plan IS NULL`, which
    // is a different question entirely. Status is the signal here, and this
    // note carries no plan field at all.
    const items = build({ notes: [note({ status: 'approved' })], handoffs: [confirmed('note-1')] });
    expect(items).toEqual([]);
  });
});

describe('a signed note that never reached the EMR', () => {
  it('is reported when no handoff row exists', () => {
    const items = build({ notes: [note({ status: 'approved' })] });
    expect(items.map((i) => i.stage)).toEqual(['not-in-emr']);
  });

  it('is reported when the export was attempted but not confirmed', () => {
    const items = build({
      notes: [note({ status: 'approved' })],
      handoffs: [{ note_id: 'note-1', status: 'export_attempted' }],
    });
    expect(items.map((i) => i.stage)).toEqual(['not-in-emr']);
  });

  it('is cleared only by a confirmed handoff', () => {
    const items = build({
      notes: [note({ status: 'approved' })],
      handoffs: [confirmed('note-1')],
    });
    expect(items).toEqual([]);
  });

  it('does not chase a note that is not signed yet', () => {
    // An unsigned draft has one problem, not two.
    const items = build({ notes: [note({ status: 'draft' })] });
    expect(items.map((i) => i.stage)).toEqual(['not-signed']);
  });
});

describe('ordering and carry-over', () => {
  it('marks work from an earlier day as carried over', () => {
    const items = build({
      notes: [note({ status: 'draft', created_at: '2026-08-28T14:00:00.000Z' })],
    });
    expect(items[0].carriedOver).toBe(true);
  });

  it('does not mark today as carried over', () => {
    const items = build({ notes: [note({ status: 'draft' })] });
    expect(items[0].carriedOver).toBe(false);
  });

  it('orders by workflow stage, then oldest first', () => {
    const items = build({
      appointments: [appointment({ id: 'appt-9', patient_id: 'pat-9', scheduled_at: TEN_AM })],
      notes: [
        note({ id: 'note-a', patient_id: 'pat-a', appointment_id: null, status: 'approved' }),
        note({
          id: 'note-b',
          patient_id: 'pat-b',
          appointment_id: null,
          status: 'draft',
          created_at: TEN_AM,
        }),
        note({
          id: 'note-c',
          patient_id: 'pat-c',
          appointment_id: null,
          status: 'draft',
          created_at: '2026-08-30T14:00:00.000Z',
        }),
      ],
    });
    expect(items.map((i) => [i.stage, i.noteId ?? i.appointmentId])).toEqual([
      ['not-documented', 'appt-9'],
      ['not-signed', 'note-c'],
      ['not-signed', 'note-b'],
      ['not-in-emr', 'note-a'],
    ]);
  });

  it('counts each stage', () => {
    const items = build({
      appointments: [appointment({ id: 'appt-9', patient_id: 'pat-9' })],
      notes: [note({ id: 'note-b', patient_id: 'pat-b', appointment_id: null, status: 'draft' })],
    });
    expect(countByStage(items)).toEqual({
      'not-documented': 1,
      'not-signed': 1,
      'not-in-emr': 0,
    });
  });

  it('reports nothing when the day is closed out', () => {
    const items = build({
      appointments: [appointment()],
      notes: [note({ status: 'approved' })],
      handoffs: [confirmed('note-1')],
    });
    expect(items).toEqual([]);
    expect(countByStage(items)).toEqual({
      'not-documented': 0,
      'not-signed': 0,
      'not-in-emr': 0,
    });
  });
});
