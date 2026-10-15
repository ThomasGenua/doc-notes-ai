import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { audit, chart, digest, id, parse, WorkflowError, writing } from './shared.js';

export const exceptionReasons = ['declined','missing_information','wrong_specialty','patient_unreachable','other'] as const;
export const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v);
const base = z.object({ patientId: id, referralId: id });
export async function referralExceptionAction(actor: Actor, action: string, raw: unknown) {
  if (action === 'read') {
    const body = parse(base.strict(), raw);
    return withActor(actor, async tx => {
      await chart(tx,actor,body.patientId);
      const referral = (await tx.query(`SELECT id,specialist_name,status,acknowledged_at,chart_letter_id,updated_at::text AS stamp FROM public.referrals
        WHERE id=$1 AND patient_id=$2 AND physician_id=$3`,[body.referralId,body.patientId,actor.userId])).rows[0];
      if (!referral) throw new WorkflowError(404,'Referral not found.');
      return { referral, item: (await tx.query('SELECT *,due_date::text FROM public.referral_exceptions WHERE id=$1 AND physician_id=$2',[body.referralId,actor.userId])).rows[0] ?? null,
        events: (await tx.query('SELECT version,snapshot,created_at FROM public.referral_exception_events WHERE referral_id=$1 AND physician_id=$2 ORDER BY version DESC',[body.referralId,actor.userId])).rows,
        letters: (await tx.query(`SELECT id,title,recipient,created_at FROM public.chart_letters WHERE patient_id=$1 AND physician_id=$2 AND kind='referral_letter' AND id IS DISTINCT FROM $3 ORDER BY created_at DESC LIMIT 50`,[body.patientId,actor.userId,referral.chart_letter_id])).rows };
    });
  }
  if (!['save','resolve','reroute'].includes(action)) throw new WorkflowError(400,'Unknown referral exception action.');
  const body = parse(base.extend({ version:z.number().int().nonnegative(), mutationId:id, sourceStamp:z.string().min(1).max(100),
    reason:z.enum(exceptionReasons), nextAction:z.string().trim().min(1).max(3000), dueDate:calendarDay,
    replacementLetterId:id.optional(), confirmed:z.literal(true) }).strict(),raw);
  if (action==='reroute' && !body.replacementLetterId) throw new WorkflowError(400,'Choose a newly saved replacement referral letter.');
  return withActor(actor,async tx => {
    await chart(tx,actor,body.patientId); await writing(tx);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`referral-exception:${body.referralId}`]);
    const referral=(await tx.query(`SELECT *,updated_at::text AS stamp FROM public.referrals WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR UPDATE`,[body.referralId,body.patientId,actor.userId])).rows[0];
    if (!referral) throw new WorkflowError(404,'Referral not found.');
    const hash=digest({action,body});
    const replay=(await tx.query('SELECT request_hash FROM public.referral_exception_events WHERE id=$1 AND physician_id=$2',[body.mutationId,actor.userId])).rows[0];
    if(replay){if(replay.request_hash!==hash)throw new WorkflowError(409,'This retry ID names different content.');return {saved:true};}
    const prior=(await tx.query('SELECT * FROM public.referral_exceptions WHERE id=$1 AND physician_id=$2 FOR UPDATE',[body.referralId,actor.userId])).rows[0];
    if((prior?.version ?? 0)!==body.version || referral.stamp!==body.sourceStamp)throw new WorkflowError(409,'The referral changed. Reload before recording this decision.');
    if(prior?.state==='rerouted' || (action!=='resolve' && (referral.status==='cancelled' || referral.acknowledged_at)))throw new WorkflowError(409,'This referral is closed. Review the replacement or create a new referral.');
    if(action!=='save' && prior?.state!=='open')throw new WorkflowError(409,'Record an open exception before resolving or redirecting it.');
    let replacement: string|null=null;
    if(action==='reroute'){
      const letter=(await tx.query(`SELECT * FROM public.chart_letters WHERE id=$1 AND patient_id=$2 AND physician_id=$3 AND kind='referral_letter'`,[body.replacementLetterId,body.patientId,actor.userId])).rows[0];
      if(!letter || letter.id===referral.chart_letter_id)throw new WorkflowError(400,'Choose a different saved referral letter on this chart.');
      if((await tx.query('SELECT id FROM public.referrals WHERE chart_letter_id=$1 AND physician_id=$2',[letter.id,actor.userId])).rowCount)throw new WorkflowError(409,'That letter already has a referral. Open it instead of creating another.');
      const fields=letter.fields ?? {}, urgency:Record<string,string>={routine:'routine',soon:'urgent',urgent:'stat'};
      replacement=(await tx.query(`INSERT INTO public.referrals(physician_id,patient_id,patient_name,referring_provider,specialist_name,specialty,reason,urgency,status,chart_letter_id,contact_id,idempotency_key)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10,$11) RETURNING id`,[actor.userId,body.patientId,letter.patient_name,referral.referring_provider,
        String(letter.contact_snapshot?.name || letter.recipient || 'Specialist').slice(0,300),String(fields.specialty || letter.recipient || 'Specialty').slice(0,120),
        String(fields.reason || letter.title).slice(0,2000),urgency[String(fields.urgency)] ?? 'routine',letter.id,letter.contact_id,body.mutationId])).rows[0]!.id;
      // Preserve the old letter, recipient, transmission evidence and report history.
      await tx.query("UPDATE public.referrals SET status='cancelled' WHERE id=$1 AND physician_id=$2",[body.referralId,actor.userId]);
    }
    const state=action==='reroute'?'rerouted':action==='resolve'?'resolved':'open';
    const item=(await tx.query(`INSERT INTO public.referral_exceptions(id,physician_id,patient_id,reason,next_action,due_date,state,replacement_referral_id,version,mutation_id,mutation_hash)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,1,$9,$10) ON CONFLICT(id) DO UPDATE SET reason=$4,next_action=$5,due_date=$6,state=$7,replacement_referral_id=$8,
      version=referral_exceptions.version+1,mutation_id=$9,mutation_hash=$10,updated_at=now() RETURNING *`,[body.referralId,actor.userId,body.patientId,body.reason,body.nextAction,body.dueDate,state,replacement,body.mutationId,hash])).rows[0]!;
    await tx.query('UPDATE public.referrals SET updated_at=now() WHERE id=$1 AND physician_id=$2',[body.referralId,actor.userId]);
    await tx.query(`INSERT INTO public.referral_exception_events(id,physician_id,patient_id,referral_id,version,snapshot,request_hash) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7)`,
      [body.mutationId,actor.userId,body.patientId,body.referralId,item.version,JSON.stringify({reason:body.reason,nextAction:body.nextAction,dueDate:body.dueDate,state,replacementReferralId:replacement}),hash]);
    await audit(tx,actor,body.patientId,'referral_exception_changed',body.referralId,{state,version:item.version});
    return {saved:true};
  });
}
