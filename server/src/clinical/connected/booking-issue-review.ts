import { z } from 'zod';
import type { Actor } from '../../db.js';
import { audit, id, WorkflowError, type Tx } from './shared.js';

export const bookingIssueInput = z.object({
  id, patientId:id, noteId:id, revision:z.number().int().positive(), sequence:z.number().int().nonnegative(),
  addressed:z.boolean(), confirmed:z.literal(true),
}).strict();

// Only join this to the clinician's projection, never to the staff queue.
export const latestIssueReviewJoin = `LEFT JOIN LATERAL (
  SELECT json_build_object('sequence',e.sequence,'addressed',e.addressed,'recordedAt',e.recorded_at) AS summary
  FROM private.booking_issue_reviews e WHERE e.request_id=r.id AND e.booking_revision=link.revision
  ORDER BY e.sequence DESC LIMIT 1
) issue ON true`;

export async function recordBookingIssueReview(tx:Tx, actor:Actor, b:z.infer<typeof bookingIssueInput>) {
  // Serialize with rebooking and withdrawal on the same request. Bind the
  // review to the current linked appointment and its actual (locked) status.
  const req = await tx.query(`SELECT id FROM private.visit_booking_requests
    WHERE id=$1 AND patient_id=$2 AND note_id=$3 AND physician_id=$4 AND withdrawn_at IS NULL FOR UPDATE`,
    [b.id,b.patientId,b.noteId,actor.userId]);
  if (!req.rowCount) throw new WorkflowError(404,'Active follow-up request not found.');
  const appt = await tx.query(`SELECT a.status FROM private.visit_booking_links l JOIN public.appointments a
    ON a.id=l.appointment_id AND a.patient_id=$3 AND a.physician_id=$4
    WHERE l.request_id=$1 AND l.revision=$2 AND NOT EXISTS (
      SELECT 1 FROM private.visit_booking_links newer WHERE newer.request_id=$1 AND newer.revision>$2) FOR SHARE OF a`,
    [b.id,b.revision,b.patientId,actor.userId]);
  if (appt.rows[0]?.status!=='completed') throw new WorkflowError(409,'Refresh the linked visit before recording a clinical review.');
  const previous = (await tx.query<{sequence:number;addressed:boolean}>(`SELECT sequence,addressed FROM private.booking_issue_reviews
    WHERE request_id=$1 AND booking_revision=$2 ORDER BY sequence DESC LIMIT 1`,[b.id,b.revision])).rows[0];
  if (previous?.sequence===b.sequence+1 && previous.addressed===b.addressed) return {recorded:true};
  if ((previous?.sequence??0)!==b.sequence || (previous?.addressed??false)===b.addressed)
    throw new WorkflowError(409,'The clinical confirmation changed. Refresh before retrying.');
  await tx.query(`INSERT INTO private.booking_issue_reviews(request_id,booking_revision,sequence,actor_id,addressed)
    VALUES($1,$2,$3,$4,$5)`,[b.id,b.revision,b.sequence+1,actor.userId,b.addressed]);
  await audit(tx,actor,b.patientId,'visit_booking_issue_review',b.id,{revision:b.revision,sequence:b.sequence+1,addressed:b.addressed});
  return {recorded:true};
}
