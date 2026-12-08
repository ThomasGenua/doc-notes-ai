import { z } from 'zod';
import type { Actor } from '../../db.js';
import { regionalPractice } from '../../account/workspace-region.js';
import { calendarDay } from './daily-shared.js';
import { practiceTransaction } from './practice-work.js';
import { digest, id, parse, WorkflowError } from './shared.js';

const record = z.object({
  id, practiceId: id, country: z.enum(['CA','GB','US']), previousVersion: z.number().int().nonnegative(),
  decision: z.enum(['pending','declined','approved','withdrawn']),
  partner: z.string().trim().min(1).max(160), program: z.string().trim().min(1).max(180),
  reference: z.string().trim().min(1).max(240), conditions: z.string().trim().min(1).max(2000),
  startsOn: calendarDay.nullable(), endsOn: calendarDay.nullable(), confirmed: z.literal(true),
}).strict().refine(v => v.decision === 'approved'
  ? v.startsOn !== null && v.endsOn !== null && v.startsOn <= v.endsOn
  : v.startsOn === null && v.endsOn === null);

export async function learningPartnerAction(actor: Actor, action: string, raw: unknown) {
  if (action !== 'current' && action !== 'record') throw new WorkflowError(404,'Unknown partner review action.');
  const body = action === 'record' ? parse(record, raw) : null;
  if (!body) parse(z.object({}).strict(), raw);
  return practiceTransaction(actor, async tx => {
    const clinic = await regionalPractice(tx, actor);
    const canRecord = clinic?.role === 'owner' || clinic?.role === 'admin';
    if (!clinic || (!canRecord && clinic.role !== 'provider')) {
      if (body) throw new WorkflowError(403,'A clinic administrator must record the partner decision.');
      return { practiceId: null, country: null, canRecord: false, current: null };
    }
    const args = [clinic.id, clinic.country];
    if (body) {
      if (!canRecord || body.practiceId !== clinic.id || body.country !== clinic.country) {
        throw new WorkflowError(403, 'A clinic administrator must record the decision for their current practice.');
      }
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',['learning-partner:'+clinic.id]);
      const hash = digest(body);
      const previous = (await tx.query(
        'SELECT request_hash FROM private.learning_partner_reviews WHERE id=$1 AND practice_id=$2 AND recorded_by=$3',
        [body.id, clinic.id, actor.userId],
      )).rows[0];
      if (previous && previous.request_hash !== hash) throw new WorkflowError(409,'The retry contains a different decision.');
      if (!previous) {
        const {rows} = await tx.query('SELECT coalesce(max(version),0) AS version FROM private.learning_partner_reviews WHERE practice_id=$1 AND country=$2', args);
        if (rows[0].version !== body.previousVersion) throw new WorkflowError(409,'The partner decision changed. Reload before recording a revision.');
        await tx.query(`INSERT INTO private.learning_partner_reviews
          (id,practice_id,country,version,recorded_by,decision,partner,program,reference,conditions,starts_on,ends_on,request_hash)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [body.id,clinic.id,clinic.country,body.previousVersion+1,actor.userId,body.decision,body.partner,
            body.program,body.reference,body.conditions,body.startsOn,body.endsOn,hash]);
      }
    }
    const { rows } = await tx.query(`SELECT version,decision,partner,program,reference,conditions,starts_on,ends_on,recorded_at,
      CASE WHEN decision <> 'approved' THEN decision WHEN starts_on > public.clinic_today() THEN 'scheduled'
           WHEN ends_on < public.clinic_today() THEN 'expired' ELSE 'current' END AS status
      FROM private.learning_partner_reviews WHERE practice_id=$1 AND country=$2 ORDER BY version DESC LIMIT 1`, args);
    return { practiceId: clinic.id, country: clinic.country, canRecord, current: rows[0] ?? null };
  });
}
