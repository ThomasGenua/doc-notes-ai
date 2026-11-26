import type {Executor} from '../../db.js';

// Used by both the staff projection and the owner-only schedule; never returns notes, phone numbers or identifiers of staff accounts.
export const callbackJson = `jsonb_build_object('sequence',c.sequence,'bookingRevision',c.booking_revision,
  'actorName',c.actor_name,'calledAt',c.called_at,'recordedAt',c.recorded_at,'outcome',c.outcome,
  'nextDay',c.next_day,'ownerName',c.owner_name)`;
export const latestCallbackJoin = `LEFT JOIN LATERAL (SELECT ${callbackJson} AS summary,c.sequence,c.booking_revision,c.next_day,c.owner_id,c.owner_name,c.outcome
  FROM private.booking_callbacks c WHERE c.request_id=r.id ORDER BY c.sequence DESC LIMIT 1) cb ON true`;
export async function callbackHistory(tx:Executor, requestId:string, before?:number) {
  const {rows}=await tx.query(`SELECT ${callbackJson} AS event FROM private.booking_callbacks c
    WHERE request_id=$1 AND ($2::int IS NULL OR sequence<$2) ORDER BY sequence DESC LIMIT 21`,[requestId,before??null]);
  const dialAttempts=before?[]:(await tx.query('SELECT requested_at AS "requestedAt",state FROM private.clinic_dial_attempts WHERE request_id=$1 ORDER BY requested_at DESC LIMIT 5',[requestId])).rows;
  return {items:rows.slice(0,20).map(r=>r.event),before:rows.length>20?rows[19].event.sequence:null,dialAttempts};
}
