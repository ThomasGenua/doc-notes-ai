import { createHash } from 'node:crypto';
import type { Express } from 'express';
import { withActor, type Actor, type Executor } from '../db.js';
import { authenticate, limiter } from '../middleware.js';
import { uuid } from '../instructions/shared.js';

import { ReconciliationError, reconciliationInput } from './medication-reconciliation-input.js';
function fail(status: number, code: string): never { throw new ReconciliationError(status, code); }
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
interface Chart { id: string; first_name: string; last_name: string; current_medications: string[] | null }
interface Prescription { id: string; medication_name: string; dosage: string | null; frequency: string | null; instructions: string | null }

async function source(tx: Executor, actor: Actor, patientId: string, writing: boolean) {
  const patient = (await tx.query<Chart>(`SELECT id,first_name,last_name,current_medications FROM public.patients
    WHERE id=$1 AND physician_id=$2 AND archived_at IS NULL ${writing ? 'FOR UPDATE' : 'FOR SHARE'}`, [patientId, actor.userId])).rows[0];
  if (!patient) fail(404, 'reconciliation_chart_unavailable');
  // Prescriptions deliberately have no authenticated UPDATE policy. A locking
  // SELECT would also apply that policy and incorrectly return no prescriptions.
  const prescriptions = (await tx.query<Prescription>(`SELECT id,medication_name,dosage,frequency,instructions FROM public.prescriptions
    WHERE patient_id=$1 AND physician_id=$2 AND status='active' ORDER BY id`, [patientId, actor.userId])).rows;
  const medications = patient.current_medications ?? [];
  return { patient: { id: patient.id, firstName: patient.first_name, lastName: patient.last_name }, medications, prescriptions,
    version: hash({ medications, prescriptions }) };
}

export async function readReconciliation(actor: Actor, patientId: unknown) {
  if (!uuid(patientId)) fail(400, 'reconciliation_invalid');
  return withActor(actor, tx => source(tx, actor, patientId as string, false));
}

export async function saveReconciliation(actor: Actor, body: Record<string, unknown>) {
  const input = reconciliationInput(body);
  const requestHash = hash(input);
  return withActor(actor, async tx => {
    // Serialize saves for this chart; generic chart edits take the same row lock.
    const current = await source(tx, actor, input.patientId, true);
    const receipt = (await tx.query<{ snapshot: { requestHash?: string } }>(`SELECT snapshot FROM public.medication_reconciliations
      WHERE id=$1 AND patient_id=$2 AND physician_id=$3`, [input.requestId, input.patientId, actor.userId])).rows[0];
    if (receipt) {
      if (receipt.snapshot.requestHash !== requestHash) fail(409, 'reconciliation_request_changed');
      return { id: input.requestId, replayed: true };
    }
    if (current.version !== input.version) fail(409, 'reconciliation_stale');
    const updated = await tx.query(`UPDATE public.patients SET current_medications=$3
      WHERE id=$1 AND physician_id=$2 AND archived_at IS NULL RETURNING id`, [input.patientId, actor.userId, input.medications]);
    if (updated.rowCount !== 1) fail(409, 'reconciliation_stale');
    // Both the list and its review receipt commit, or neither does. No
    // prescribing actions, clinical matching or external service calls occur.
    await tx.query(`INSERT INTO public.medication_reconciliations(id,physician_id,patient_id,reconciled_by,snapshot)
      VALUES($1,$2,$3,$2,$4::jsonb)`, [input.requestId, actor.userId, input.patientId, JSON.stringify({
      schemaVersion: 1, requestHash, sourceVersion: input.version,
      before: current.medications, after: input.medications, prescriptions: current.prescriptions,
    })]);
    await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
      VALUES($1,$1,'update','medication_reconciliations',$2,$3,$4::jsonb)`, [actor.userId, input.requestId, input.patientId,
      JSON.stringify({ event: 'medication-list-reviewed', count: input.medications.length })]);
    return { id: input.requestId, replayed: false };
  });
}

export function medicationReconciliationRoutes(app: Express) {
  app.post('/clinical/medication-reconciliation/:action', authenticate, limiter(60, 60_000), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (req.params.action === 'read') return res.json(await readReconciliation(req.actor, req.body?.patientId));
      if (req.params.action === 'save') return res.json(await saveReconciliation(req.actor, req.body ?? {}));
      return res.status(404).json({ error: 'Unknown reconciliation action' });
    } catch (error) {
      if (error instanceof ReconciliationError) return res.status(error.status).json({ error: error.code, code: error.code });
      // Never log the request, SQL details or medication contents.
      req.log.error('Medication reconciliation could not be confirmed');
      return res.status(503).json({ error: 'reconciliation_unconfirmed', code: 'reconciliation_unconfirmed' });
    }
  });
}
