import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { adminPool, type Actor, type Executor } from '../../db.js';
import { accountAccess } from '../../billing/access.js';
import { digest, id, parse, WorkflowError, writing } from './shared.js';
import { practiceTransaction } from './practice-work.js';

const target = z.object({ patientId: id, noteId: id }).strict();
const approve = target.extend({
  snapshot: z.string().length(64),
  questions: z.string().trim().min(10).max(1800),
  delay: z.int().min(1).max(30),
  wait: z.int().min(1).max(30),
  confirmed: z.literal(true),
});
export const subject = 'Visit follow-up';
export const footer =
  'Please reply to these questions in your portal. This inbox is not monitored for emergencies. For urgent help contact local emergency services.';
async function recipient(tx: Executor, user: string, patient: string, note: string) {
  const p = (
    await tx.query(
      `SELECT p.id,p.first_name,p.last_name,p.date_of_birth,n.signed_at,
 (SELECT count(*)::int FROM public.note_addenda a WHERE a.physician_id=$1 AND a.note_id=n.id) AS amendments
 FROM public.patients p JOIN public.patient_notes n ON n.patient_id=p.id AND n.physician_id=$1 AND n.signed_at IS NOT NULL
 WHERE p.id=$2 AND n.id=$3 AND p.physician_id=$1 AND p.archived_at IS NULL
 AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.patient_id=p.id AND d.physician_id=$1 AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
 FOR SHARE OF p,n`,
      [user, patient, note],
    )
  ).rows[0];
  if (!p) return null;
  const accounts = (
    await tx.query(
      'SELECT id,email FROM public.patient_portal_accounts WHERE patient_id=$1 AND is_active ORDER BY id FOR SHARE',
      [patient],
    )
  ).rows;
  return {
    patient: p,
    accounts,
    snapshot: digest([user, note, p, accounts, subject, footer]),
    subject,
    footer,
  };
}
async function audit(tx: Executor, user: string, patient: string, record: string, event: string) {
  await tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
 VALUES($1,$1,$2,'postvisit_checks',$3,$4,$5::jsonb)`,
    [user, event === 'preview' ? 'view' : 'update', record, patient, JSON.stringify({ event })],
  );
}

export async function postvisitAction(actor: Actor, action: string, raw: unknown) {
  const user = actor.userId;
  return practiceTransaction(actor, async (tx) => {
    if (action === 'cancel' || action === 'review') {
      const b = parse(
        z.object({ id, confirmed: z.literal(true), snapshot: z.string().length(64) }).strict(),
        raw,
      );
      const row = (
        await tx.query('SELECT * FROM private.postvisit_checks WHERE id=$1 AND physician_id=$2 FOR UPDATE', [
          b.id,
          user,
        ])
      ).rows[0];
      if (
        !row ||
        (await checkList(tx, user, b.id)).items[0]?.snapshot !== b.snapshot ||
        !(action === 'cancel' ? row.state === 'pending' : ['sent', 'blocked'].includes(row.state))
      )
        throw new WorkflowError(409, 'Refresh the current check-in.');
      await tx.query('UPDATE private.postvisit_checks SET state=$2,reviewed_at=now() WHERE id=$1', [
        b.id,
        action === 'cancel' ? 'cancelled' : 'reviewed',
      ]);
      await audit(tx, user, row.patient_id, b.id, action);
      return { saved: true };
    }
    if (!['preview', 'approve'].includes(action)) throw new WorkflowError(400, 'Unknown check-in action.');
    const b = action === 'approve' ? parse(approve, raw) : parse(target, raw);
    const review = await recipient(tx, user, b.patientId, b.noteId);
    if (!review) throw new WorkflowError(409, 'Check chart access and the signed visit.');
    if (!('questions' in b)) {
      await audit(tx, user, b.patientId, b.noteId, 'preview');
      return review;
    }
    const approved = parse(approve, raw);
    if (review.snapshot !== approved.snapshot || !review.accounts.length)
      throw new WorkflowError(409, 'Review the current portal recipients again.');
    const saved = (
      await tx.query(
        `INSERT INTO private.postvisit_checks(physician_id,patient_id,note_id,snapshot,questions,scheduled_at,wait_days)
 VALUES($1,$2,$3,$4,$5,now()+make_interval(days=>$6),$7) ON CONFLICT(note_id) DO NOTHING RETURNING id`,
        [user, b.patientId, b.noteId, review.snapshot, approved.questions, approved.delay, approved.wait],
      )
    ).rows[0];
    if (!saved) throw new WorkflowError(409, 'A questionnaire already exists for this visit.');
    await audit(tx, user, b.patientId, saved.id, 'approve');
    return { saved: true };
  });
}

export async function sendDueChecks(
  access = async (user: string) => (await accountAccess(user)).level === 'full',
) {
  const due =
    await adminPool.query(`SELECT c.id,c.physician_id AS "userId",u.email,u.is_active FROM private.postvisit_checks c JOIN public.users u ON u.id=c.physician_id
 WHERE c.state='pending' AND c.scheduled_at<=now() ORDER BY c.scheduled_at LIMIT 100`);
  let sent = 0,
    blocked = 0,
    failed = 0;
  for (const job of due.rows) {
    try {
      const eligible = job.is_active && (await access(job.userId));
      const result = await practiceTransaction({ userId: job.userId, email: job.email }, async (tx) => {
        const plan = (
          await tx.query(
            `SELECT *,scheduled_at<now()-interval '24 hours' AS stale FROM private.postvisit_checks WHERE id=$1 AND physician_id=$2 AND state='pending' AND scheduled_at<=now() FOR UPDATE SKIP LOCKED`,
            [job.id, job.userId],
          )
        ).rows[0];
        if (!plan) return;
        const current =
          eligible && !plan.stale ? await recipient(tx, job.userId, plan.patient_id, plan.note_id) : null;
        if (!current || !current.accounts.length || current.snapshot !== plan.snapshot) {
          await tx.query("UPDATE private.postvisit_checks SET state='blocked' WHERE id=$1", [plan.id]);
          await audit(tx, job.userId, plan.patient_id, plan.id, 'blocked');
          return 'blocked';
        }
        const message = randomUUID();
        await writing(tx);
        await tx.query(
          `INSERT INTO public.portal_messages(id,physician_id,patient_id,sender_type,subject,content) VALUES($1,$2,$3,'physician',$4,$5)`,
          [message, job.userId, plan.patient_id, subject, plan.questions + '\n\n' + footer],
        );
        await tx.query(
          `UPDATE private.postvisit_checks SET state='sent',message_id=$2,due_at=now()+make_interval(days=>wait_days) WHERE id=$1`,
          [plan.id, message],
        );
        await audit(tx, job.userId, plan.patient_id, plan.id, 'sent');
        return 'sent';
      });
      if (result === 'sent') sent++;
      if (result === 'blocked') blocked++;
    } catch {
      failed++;
    }
  }
  return { sent, blocked, failed };
}

export const replyFlag = `(coalesce(m.urgency IN ('urgent','high'),false) OR m.content ~* '\\m(worse|worsening|urgent|emergency|severe)\\M')`;
export async function checkList(tx: Executor, user: string, only?: string) {
  const rows = (
    await tx.query(
      `SELECT c.id,c.snapshot,c.questions,c.state,c.scheduled_at AS "scheduled",c.due_at AS due,c.patient_id AS "patientId",
 concat_ws(' ',p.first_name,p.last_name) AS name,
 (c.due_at<now() AND reply.id IS NULL) AS overdue,reply.id AS "replyId",reply.content AS reply,reply.urgent,reply.replies::int AS replies
 FROM private.postvisit_checks c JOIN public.patients p ON p.id=c.patient_id AND p.physician_id=c.physician_id AND p.archived_at IS NULL
 LEFT JOIN LATERAL(SELECT m.id,m.content,bool_or(${replyFlag}) OVER() AS urgent,count(*) OVER() AS replies
 FROM public.portal_messages m WHERE m.thread_root_id=c.message_id AND m.sender_type='patient' AND m.physician_id=c.physician_id AND m.patient_id=c.patient_id
 AND NOT public.portal_message_withdrawn(m.thread_root_id) ORDER BY m.created_at DESC,m.id DESC LIMIT 1) reply ON true
 WHERE c.physician_id=$1 AND ($2::uuid IS NULL OR c.id=$2) AND c.state IN ('pending','blocked','sent') AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.patient_id=p.id AND d.physician_id=$1 AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
 ORDER BY (reply.urgent IS TRUE) DESC,(c.state='blocked') DESC,overdue DESC NULLS LAST,reply.id IS NOT NULL DESC,c.scheduled_at,c.id LIMIT 101`,
      [user, only ?? null],
    )
  ).rows;
  return {
    items: rows.slice(0, 100).map((r) =>
      Object.assign(r, {
        snapshot: digest([r.snapshot, r.id, r.state, r.replyId, r.replies, r.urgent, r.overdue]),
      }),
    ),
    more: rows.length > 100,
  };
}
