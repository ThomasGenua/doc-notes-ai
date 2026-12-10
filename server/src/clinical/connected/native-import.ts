import { z } from 'zod';
import type { Actor } from '../../db.js';
import { practiceTransaction } from './practice-work.js';
import { confirmedPatientIdentity, id, parse, patientIdentityHash, WorkflowError } from './shared.js';

export async function nativeImport(actor: Actor, action: string, raw: unknown) {
  return practiceTransaction(actor, async (tx) => {
    if (action === 'locate') {
      const b = parse(
        z.object({ family: z.string().trim().min(1).max(160), dob: z.iso.date() }).strict(),
        raw,
      );
      const rows = (
        await tx.query(
          `SELECT id,first_name,last_name,date_of_birth::text FROM public.patients WHERE physician_id=$1
        AND archived_at IS NULL AND lower(last_name)=lower($2) AND date_of_birth=$3 ORDER BY first_name,id LIMIT 10`,
          [actor.userId, b.family, b.dob],
        )
      ).rows;
      return {
        items: rows.map((p) => ({
          id: p.id,
          name: p.first_name + ' ' + p.last_name,
          dob: p.date_of_birth,
          identity: patientIdentityHash({
            id: p.id,
            first_name: p.first_name,
            last_name: p.last_name,
            date_of_birth: p.date_of_birth,
          }),
        })),
      };
    }
    if (action !== 'begin') throw new WorkflowError(404, 'Unknown recording transfer.');
    const b = parse(
      z
        .object({
          recordingId: id,
          patientId: id,
          identity: z.string().length(64),
          sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
          segments: z.number().int().min(1).max(120),
          consented: z.literal(true),
        })
        .strict(),
      raw,
    );
    await confirmedPatientIdentity(tx, actor, b.patientId, b.identity);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [b.recordingId]);
    const existing = (
      await tx.query(
        'SELECT * FROM private.native_capture_imports WHERE recording_id=$1 AND physician_id=$2',
        [b.recordingId, actor.userId],
      )
    ).rows[0];
    if (existing) {
      if (
        existing.source_hash !== b.sourceHash ||
        existing.patient_id !== b.patientId ||
        existing.segments !== b.segments
      )
        throw new WorkflowError(409, 'This recording is already bound to a different transfer.');
      return { verified: !!existing.verified_at };
    }
    const inserted = await tx.query(
      `INSERT INTO public.encounter_recordings(id,physician_id,patient_id) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING RETURNING id`,
      [b.recordingId, actor.userId, b.patientId],
    );
    if (!inserted.rowCount) throw new WorkflowError(409, 'This recording reference is already in use.');
    await tx.query(
      `INSERT INTO private.native_capture_imports(recording_id,physician_id,patient_id,source_hash,segments) VALUES($1,$2,$3,$4,$5)`,
      [b.recordingId, actor.userId, b.patientId, b.sourceHash, b.segments],
    );
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
      VALUES($1,$1,'insert','native_capture_imports',$2,$3,'{"confirmedRecordingConsent":true}'::jsonb)`,
      [actor.userId, b.recordingId, b.patientId],
    );
    return { verified: false };
  });
}
