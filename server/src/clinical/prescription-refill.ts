import type { Express } from 'express';
import { z } from 'zod';
import { withActor } from '../db.js';
import { authenticate, limiter } from '../middleware.js';

const chart = z.object({ prescriptionId: z.uuid(), patientId: z.uuid() }).strict();
const record = chart.extend({
  expectedEvent: z.uuid().nullable(), expectedRemaining: z.number().int().nonnegative(),
  confirmed: z.literal(true),
}).strict();

export function prescriptionRefillRoutes(app: Express) {
  app.post('/clinical/prescriptions/refill/read', authenticate, limiter(60,60_000), async (req,res) => {
    const result=chart.safeParse(req.body);
    if (!result.success) return res.status(400).json({error:'Invalid prescription reference.'});
    const {prescriptionId,patientId}=result.data;
    const snapshot=await withActor(req.actor,async tx=>(await tx.query(
      `SELECT r.id AS "prescriptionId",r.patient_id AS "patientId",r.medication_name AS name,
              r.dosage,r.frequency,h.id AS event,
              CASE WHEN h.id IS NULL THEN CASE WHEN r.last_refill_date IS NULL THEN COALESCE(r.refills,0) ELSE COALESCE(r.refills_remaining,0) END ELSE h.new_remaining END AS remaining,
              r.last_refill_date AS "lastRefillDate"
         FROM public.prescriptions r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id
         LEFT JOIN LATERAL (SELECT id,new_remaining FROM private.prescription_refill_history
           WHERE prescription_id=r.id AND patient_id=p.id AND physician_id=r.physician_id ORDER BY seq DESC LIMIT 1) h ON true
        WHERE r.id=$1 AND p.id=$2 AND r.physician_id=$3 AND p.archived_at IS NULL AND r.status='active'`,
      [prescriptionId,patientId,req.actor.userId])).rows[0]);
    return snapshot ? res.json(snapshot) : res.status(404).json({error:'Prescription unavailable on this chart.'});
  });
  app.post('/clinical/prescriptions/refill', authenticate, limiter(60,60_000), async (req,res) => {
    const result=record.safeParse(req.body);
    if (!result.success) return res.status(400).json({error:'Review and confirm this refill before recording it.'});
    const v=result.data;
    const saved=await withActor(req.actor,async tx=>{
      // Also bind the verified actor on development installs with optional
      // RLS mode disabled. The writer always checks auth.uid() itself.
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:req.actor.userId,role:'authenticated'})]);
      const ok=(await tx.query('SELECT private.record_refill($1,$2,$3,$4) AS saved',
        [v.prescriptionId,v.patientId,v.expectedEvent,v.expectedRemaining])).rows[0].saved;
      if (ok) await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
        VALUES($1,$1,'prescription_refill_recorded','prescriptions',$2,$3,$4::jsonb)`,
        [req.actor.userId,v.prescriptionId,v.patientId,JSON.stringify({event:v.expectedEvent,remainingBefore:v.expectedRemaining,remainingAfter:v.expectedRemaining-1})]);
      return ok;
    });
    return saved ? res.status(201).json({saved:true}) : res.status(409).json({error:'The record changed or is unavailable. Reopen it and review before retrying.'});
  });
}
