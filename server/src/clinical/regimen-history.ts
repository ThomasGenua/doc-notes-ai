import type { Express } from 'express';
import { z } from 'zod';
import { withActor } from '../db.js';
import { authenticate, limiter } from '../middleware.js';

const chart = z.object({ prescriptionId: z.uuid(), patientId: z.uuid() }).strict();
const change = chart.extend({
  expectedEvent: z.uuid().nullable(), expectedName: z.string().min(1),
  expectedDose: z.string().nullable(), expectedFrequency: z.string().nullable(),
  dose: z.string().trim().min(1).max(200), frequency: z.string().trim().min(1).max(200),
  confirmed: z.literal(true),
}).strict();

export function regimenHistoryRoutes(app: Express) {
  app.post('/clinical/regimen/read', authenticate, limiter(60,60_000), async (req,res) => {
    const result=chart.safeParse(req.body);
    if (!result.success) return res.status(400).json({error:'Invalid prescription reference.'});
    const {prescriptionId,patientId}=result.data;
    const snapshot=await withActor(req.actor,async tx=>(await tx.query(
      `SELECT r.id AS "prescriptionId",r.patient_id AS "patientId",r.medication_name AS name,
              h.id AS event,CASE WHEN h.id IS NULL THEN r.dosage ELSE h.new_dose END AS dose,
              CASE WHEN h.id IS NULL THEN r.frequency ELSE h.new_frequency END AS frequency
         FROM public.prescriptions r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id
         LEFT JOIN LATERAL (SELECT id,new_dose,new_frequency FROM private.prescription_regimen_history
           WHERE prescription_id=r.id AND patient_id=p.id AND physician_id=r.physician_id AND origin<>'initial-record' ORDER BY seq DESC LIMIT 1) h ON true
        WHERE r.id=$1 AND p.id=$2 AND r.physician_id=$3 AND p.archived_at IS NULL AND r.status='active'`,
      [prescriptionId,patientId,req.actor.userId])).rows[0]);
    return snapshot ? res.json(snapshot) : res.status(404).json({error:'Prescription unavailable on this chart.'});
  });
  app.post('/clinical/regimen/record', authenticate, limiter(60,60_000), async (req,res) => {
    const result=change.safeParse(req.body);
    if (!result.success) return res.status(400).json({error:'Review and confirm both regimen fields.'});
    const v=result.data;
    const saved=await withActor(req.actor,async tx=>{
      // Also bind the verified actor on development installs with optional
      // RLS mode disabled. The writer always checks auth.uid() itself.
      await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:req.actor.userId,role:'authenticated'})]);
      return (await tx.query('SELECT private.record_regimen_change($1,$2,$3,$4,$5,$6,$7,$8) AS saved',
        [v.prescriptionId,v.patientId,v.expectedEvent,v.expectedName,v.expectedDose,v.expectedFrequency,v.dose,v.frequency])).rows[0].saved;
    });
    return saved ? res.status(201).json({saved:true}) : res.status(409).json({error:'The record changed or is unavailable. Reopen it and review before retrying.'});
  });
}
