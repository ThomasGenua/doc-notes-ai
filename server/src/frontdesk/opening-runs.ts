import type { Executor } from '../db.js';
import { config } from '../config.js';
import { patientNumber } from './clinic-dial-provider.js';
import { configured, recipient, textQueue } from './clinic-texts.js';
import { callingHours } from './automated-reminders.js';
import { NOT_SHARED } from './access.js';

export function smsTarget(practice: string, number: string | null) {
  const s = configured(),
    phone = patientNumber(number);
  return s && s.practice === practice && phone && phone !== s.from && phone !== s.desk
    ? recipient(s, phone)
    : null;
}
type Slot = {
  id: string;
  scheduled_at: Date;
  duration_minutes: number;
  appointment_type: string;
  future: boolean;
};
type Who = { practiceId: string; clinicianId: string };
type Candidate = { entryId: string; name: string; sms_recipient: string | null; phone: string };
export function candidatesForTexts(practice: string, items: Candidate[]) {
  return items
    .filter((c) => c.sms_recipient && smsTarget(practice, c.phone) === c.sms_recipient)
    .map((c) => c.entryId);
}
export async function startRun(tx: Executor, staff: string, b: Who, slot: Slot, entries: string[]) {
  if (!entries.length || !slot.future || !configured()) throw NOT_SHARED;
  const result = await tx.query(
    `INSERT INTO private.opening_runs AS r(slot_id,practice_id,clinician_id,staff_id,starts_at,minutes,visit_type,entries)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)
 ON CONFLICT(slot_id) DO UPDATE SET entries=excluded.entries,staff_id=excluded.staff_id,starts_at=excluded.starts_at,minutes=excluded.minutes,
 visit_type=excluded.visit_type,approved_at=now(),checked_at=now(),state='active',offer_id=NULL WHERE r.state<>'active'`,
    [
      slot.id,
      b.practiceId,
      b.clinicianId,
      staff,
      slot.scheduled_at,
      slot.duration_minutes,
      slot.appointment_type,
      entries,
    ],
  );
  if (!result.rowCount) throw NOT_SHARED;
}

export async function advance(
  tx: Executor,
  staff: string,
  b: Who,
  slot: Slot,
  taken: boolean,
  activeId: string | undefined,
  candidateSql: string,
  args: unknown[],
  now: Date,
) {
  const run = (
    await tx.query(
      `SELECT * FROM private.opening_runs WHERE slot_id=$1 AND clinician_id=$2 AND practice_id=$3 AND staff_id=$4 AND state='active' FOR UPDATE`,
      [slot.id, b.clinicianId, b.practiceId, staff],
    )
  ).rows[0];
  if (!run) return {};
  const stop = async (state: string) => {
    await tx.query('UPDATE private.opening_runs SET state=$2,checked_at=now() WHERE slot_id=$1', [
      slot.id,
      state,
    ]);
    return {};
  };
  if (
    taken ||
    !slot.future ||
    slot.scheduled_at.getTime() !== run.starts_at.getTime() ||
    run.minutes !== slot.duration_minutes ||
    run.visit_type !== slot.appointment_type ||
    (activeId && activeId !== run.offer_id)
  )
    return stop('ended');
  await tx.query('UPDATE private.opening_runs SET checked_at=now() WHERE slot_id=$1', [slot.id]);
  if (run.offer_id) {
    const last = (
      await tx.query(
        `SELECT o.outcome,t.state,d.outcome AS delivery FROM private.short_notice_offers o
 LEFT JOIN private.clinic_texts t ON t.source_id=o.id AND t.kind='opening' AND t.practice_id=$2 AND t.physician_id=$3
 LEFT JOIN private.clinic_delivery d ON d.channel='sms' AND d.provider_id=t.provider_id
 WHERE o.id=$1 FOR UPDATE OF o`,
        [run.offer_id, b.practiceId, b.clinicianId],
      )
    ).rows[0];
    if (!last || last.outcome === 'booked') return stop('ended');
    if (last.state === 'interested' || last.state === 'callback') return stop(last.state);
    if (last.outcome === 'released' || last.delivery === 'failed' || last.state === 'unknown')
      return stop('paused');
    if (last.outcome === 'calling') {
      if (!['declined', 'stopped'].includes(last.state)) return {};
      await tx.query(
        "UPDATE private.short_notice_offers SET outcome='declined',recorded_at=clock_timestamp() WHERE id=$1 AND outcome='calling'",
        [run.offer_id],
      );
    } else if (!['expired', 'declined', 'no-answer'].includes(last.outcome)) return stop('paused');
    if (!last.state || last.state === 'reserved') return stop('paused');
  }
  const s = configured();
  if (!s || s.practice !== b.practiceId) return stop('paused');
  if (!callingHours(now, config.CLINIC_TIME_ZONE)) return {};
  const people = (await tx.query(candidateSql, [...args, slot.id, run.entries])).rows;
  for (const person of people) {
    if (!person.sms_recipient || person.sms_recipient !== smsTarget(b.practiceId, person.phone)) continue;
    const offer = (
      await tx.query(
        `INSERT INTO private.short_notice_offers(slot_id,entry_id,clinician_id,staff_id,starts_at,ends_at,expires_at)
 VALUES($1,$2,$3,$4,$5,$5::timestamptz+make_interval(mins=>$6),least($5::timestamptz,clock_timestamp()+interval '10 minutes')) RETURNING id`,
        [slot.id, person.id, b.clinicianId, staff, slot.scheduled_at, slot.duration_minutes],
      )
    ).rows[0]!;
    const q = await textQueue(tx, staff, b.practiceId, b.clinicianId, offer.id, s, now);
    const item = q?.items.find((r) => r.id === offer.id && r.kind === 'opening' && !r.state);
    if (!item) {
      await tx.query(
        "UPDATE private.short_notice_offers SET outcome='released',recorded_at=clock_timestamp() WHERE id=$1",
        [offer.id],
      );
      continue;
    }
    await tx.query(
      'UPDATE private.opening_runs SET offer_id=$2,entries=array_remove(entries,$3) WHERE slot_id=$1',
      [slot.id, offer.id, person.id],
    );
    return { sms: { ...b, source: offer.id, kind: 'opening', consent: true, snapshot: item.snapshot } };
  }
  return stop('ended');
}
