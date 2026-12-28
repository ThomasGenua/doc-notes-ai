import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Actor, Executor } from '../../db.js';
import { regionalPractice } from '../../account/workspace-region.js';
import { authorizeProfile } from '../../interop/profile-access.js';
import { fhirConnection, FhirTransport, fhirId } from '../../interop/fhir-r4.js';
import { digest, id, parse, WorkflowError } from './shared.js';
import { practiceTransaction } from './practice-work.js';

const target = z.object({ noteId: id, patientRef: fhirId, encounterRef: fhirId }).strict();
async function source(actor: Actor, noteId: string, executor?: Executor) {
  const load = async (tx: Executor) => {
    const clinic = await regionalPractice(tx, actor);
    if (!clinic || !['owner', 'admin', 'provider'].includes(clinic.role))
      throw new WorkflowError(403, 'A clinical practice membership is required.');
    const n = (
      await tx.query(
        `SELECT n.id,n.notes,n.signed_at,n.patient_id,p.first_name,p.last_name,p.date_of_birth::text AS dob,p.external_reference,
      current_setting('app.clinic_time_zone') AS zone,(coalesce(a.scheduled_at,n.created_at) AT TIME ZONE current_setting('app.clinic_time_zone'))::date::text AS day
      FROM public.patient_notes n JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=n.physician_id
      LEFT JOIN public.appointments a ON a.id=n.appointment_id AND a.patient_id=n.patient_id AND a.physician_id=n.physician_id
      WHERE n.id=$1 AND n.physician_id=$2 AND n.signed_at IS NOT NULL AND p.archived_at IS NULL`,
        [noteId, actor.userId],
      )
    ).rows[0];
    if (!n || !n.notes?.trim() || !n.dob)
      throw new WorkflowError(409, 'A signed note and an active chart with a date of birth are required.');
    if (
      (
        await tx.query(
          `SELECT 1 FROM public.consent_directives WHERE patient_id=$1 AND physician_id=$2 AND effective_on<=public.clinic_today()
      AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today()) LIMIT 1`,
          [n.patient_id, actor.userId],
        )
      ).rowCount
    )
      throw new WorkflowError(409, 'Review the active chart consent directive before filing.');
    const addenda = (
      await tx.query(
        'SELECT reason,body,created_at FROM public.note_addenda WHERE note_id=$1 AND physician_id=$2 ORDER BY created_at,id',
        [noteId, actor.userId],
      )
    ).rows;
    const signedAt = new Date(n.signed_at).toISOString();
    const parts: string[] = [
      n.notes,
      ...addenda.map(
        (a) => 'Addendum · ' + new Date(a.created_at).toISOString() + ' · ' + a.reason + '\n' + a.body,
      ),
    ];
    const text = parts.join('\n\n');
    if (Buffer.byteLength(text) > 1024 * 1024)
      throw new WorkflowError(422, 'This note exceeds the connector document limit.');
    const local = {
      first: n.first_name,
      last: n.last_name,
      dob: n.dob,
      external: n.external_reference,
      day: n.day,
      timeZone: n.zone,
    };
    return {
      clinic,
      text,
      parts,
      signedAt,
      local,
      patientId: n.patient_id,
      hash: digest({ noteId, patientId: n.patient_id, local, signedAt, text }),
    };
  };
  return executor ? load(executor) : practiceTransaction(actor, load);
}
// Addenda are append-only. Reconstruct the exact previously approved bytes after a lost
// write, without storing a second copy of the clinical note in the filing ledger.
function previousSignedText(parts: string[], expectedHash: string) {
  const hash = createHash('sha256');
  for (const [index, part] of parts.entries()) {
    if (index) hash.update('\n\n');
    hash.update(part);
    if (hash.copy().digest('hex') === expectedHash) return parts.slice(0, index + 1).join('\n\n');
  }
  throw new WorkflowError(
    409,
    'The original signed copy could not be reconstructed. Check the EMR receipt before filing.',
  );
}
export async function fhirFiling(actor: Actor, action: string, raw: unknown) {
  if (action === 'reconcile') {
    const b = parse(z.object({ noteId: id, filingId: id }).strict(), raw);
    const s = await source(actor, b.noteId);
    const conf = await fhirConnection(s.clinic.id, s.clinic.country);
    const previous = await practiceTransaction(
      actor,
      async (tx) =>
        (
          await tx.query(
            `SELECT * FROM private.fhir_filings
      WHERE id=$1 AND physician_id=$2 AND note_id=$3 AND practice_id=$4`,
            [b.filingId, actor.userId, b.noteId, s.clinic.id],
          )
        ).rows[0],
    );
    if (!conf || !previous?.payload_sha256 || previous.destination !== conf.baseUrl)
      throw new WorkflowError(409, 'The original filing destination is unavailable.');
    const transport = new FhirTransport(conf, process.env[conf.tokenEnv]!);
    await authorizeProfile(conf, actor, s.patientId, s.local.external, b.noteId);
    const remoteId = await transport.find(
      previous.id,
      previous.patient_ref,
      previous.encounter_ref,
      previous.payload_sha256,
    );
    if (!remoteId)
      throw new WorkflowError(
        409,
        'The EMR has not returned a matching document. The original reservation has been retained.',
      );
    await saveReceipt(actor, previous.id, remoteId, s.patientId, previous.source_hash);
    return { remoteId };
  }
  if (action === 'status') {
    const b = parse(z.object({ noteId: id }).strict(), raw);
    return practiceTransaction(
      actor,
      async (tx) => {
        const c = await regionalPractice(tx, actor);
        if (!c || !['owner', 'provider', 'admin'].includes(c.role)) return { enabled: false };
        const conf = await fhirConnection(c.id, c.country);
        if (!conf) return { enabled: false };
        const current = await source(actor, b.noteId, tx);
        await authorizeProfile(conf, actor, current.patientId, current.local.external, b.noteId);
        const records = (
          await tx.query(
            `SELECT id,remote_id AS "remoteId",verified_at AS "verifiedAt",
        (remote_id IS NOT NULL AND verified_at IS NOT NULL AND source_hash=$5) AS "matchesCurrent"
        FROM private.fhir_filings WHERE physician_id=$1 AND
        practice_id=$2 AND note_id=$3 AND destination=$4 ORDER BY verified_at DESC NULLS FIRST,id`,
            [actor.userId, c.id, b.noteId, conf.baseUrl, current.hash],
          )
        ).rows;
        return { enabled: true, name: conf.name, records };
      },
      { repeatableRead: true },
    );
  }
  if (action !== 'preview' && action !== 'file') throw new WorkflowError(404, 'Unknown FHIR action.');
  const b =
    action === 'file'
      ? parse(target.extend({ reviewHash: z.string().length(64), confirmed: z.literal(true) }).strict(), raw)
      : parse(target, raw);
  const s = await source(actor, b.noteId);
  const conf = await fhirConnection(s.clinic.id, s.clinic.country);
  if (!conf) throw new WorkflowError(409, 'No approved FHIR connection is configured for this practice.');
  await authorizeProfile(conf, actor, s.patientId, s.local.external, b.noteId);
  const remote = new FhirTransport(conf, process.env[conf.tokenEnv]!);
  await remote.match(b.patientRef, b.encounterRef, s.local);
  const pending = await practiceTransaction(
    actor,
    async (tx) =>
      (
        await tx.query(
          'SELECT source_hash,payload_sha256,destination,patient_ref,encounter_ref FROM private.fhir_filings WHERE practice_id=$1 AND note_id=$2 AND physician_id=$3 AND remote_id IS NULL',
          [s.clinic.id, b.noteId, actor.userId],
        )
      ).rows[0],
  );
  if (
    pending &&
    (pending.destination !== conf.baseUrl ||
      pending.patient_ref !== b.patientRef ||
      pending.encounter_ref !== b.encounterRef)
  )
    throw new WorkflowError(409, 'The earlier filing belongs to another EMR destination.');
  const earlierCopy = !!pending && pending.source_hash !== s.hash;
  const selectedHash = earlierCopy ? (pending!.source_hash as string) : s.hash;
  const selectedText = earlierCopy ? previousSignedText(s.parts, pending!.payload_sha256) : s.text;
  const reviewHash = digest([
    s.hash,
    selectedHash,
    conf.baseUrl,
    conf.approvalReference,
    b.patientRef,
    b.encounterRef,
  ]);
  if (action === 'preview')
    return {
      reviewHash,
      destination: conf.name,
      patient: s.local.first + ' ' + s.local.last,
      birthDate: s.local.dob,
      day: s.local.day,
      text: selectedText,
      earlierCopy,
    };
  if (!('reviewHash' in b) || b.reviewHash !== reviewHash)
    throw new WorkflowError(409, 'The note or target changed. Preview it again.');
  // Commit the destination before sending. An ambiguous network result must reuse this reservation.
  const row = await practiceTransaction(actor, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [b.noteId]);
    const prior = (
      await tx.query(
        `SELECT * FROM private.fhir_filings WHERE practice_id=$1 AND note_id=$2 AND physician_id=$3
      ORDER BY verified_at DESC NULLS FIRST`,
        [s.clinic.id, b.noteId, actor.userId],
      )
    ).rows;
    if (
      prior.some(
        (r) =>
          r.destination !== conf.baseUrl ||
          r.patient_ref !== b.patientRef ||
          r.encounter_ref !== b.encounterRef,
      )
    )
      throw new WorkflowError(409, 'This note already has a reservation for another EMR destination.');
    if (prior.some((r) => !r.remote_id && r.source_hash !== selectedHash))
      throw new WorkflowError(409, 'An earlier filing needs reconciliation before sending an amendment.');
    const current =
      prior.find((r) => r.source_hash === selectedHash) ??
      (
        await tx.query(
          `INSERT INTO private.fhir_filings
      (practice_id,note_id,physician_id,source_hash,destination,patient_ref,encounter_ref,payload_sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [
            s.clinic.id,
            b.noteId,
            actor.userId,
            selectedHash,
            conf.baseUrl,
            b.patientRef,
            b.encounterRef,
            digest(selectedText),
          ],
        )
      ).rows[0];
    return {
      id: current.id as string,
      replaces: prior.find((r) => r.id !== current.id && r.remote_id)?.remote_id ?? null,
    };
  });
  const current = await source(actor, b.noteId);
  if (current.hash !== s.hash || current.clinic.id !== s.clinic.id)
    throw new WorkflowError(409, 'The signed copy changed before transmission.');
  await authorizeProfile(conf, actor, current.patientId, current.local.external, b.noteId);
  const remoteId = await remote.file(
    row.id,
    b.patientRef,
    b.encounterRef,
    selectedText,
    s.signedAt,
    row.replaces,
  );
  await saveReceipt(actor, row.id, remoteId, s.patientId, selectedHash);
  return { remoteId };
}
async function saveReceipt(
  actor: Actor,
  filingId: string,
  remoteId: string,
  patientId: string,
  sourceHash: string,
) {
  await practiceTransaction(actor, async (tx) => {
    const updated = await tx.query(
      'UPDATE private.fhir_filings SET remote_id=$2,verified_at=coalesce(verified_at,now()) WHERE id=$1 AND physician_id=$3 AND (remote_id IS NULL OR remote_id=$2) RETURNING id',
      [filingId, remoteId, actor.userId],
    );
    if (!updated.rowCount) throw new WorkflowError(409, 'The saved EMR receipt has changed.');
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
      VALUES($1,$1,'update','fhir_filings',$2,$3,$4::jsonb)`,
      [actor.userId, filingId, patientId, JSON.stringify({ operation: 'document_verified', sourceHash })],
    );
  });
}

// Reuse the exact filing source, consent and profile checks on a bounded page.
// This is a local receipt check. It never retries an outstanding external write.
export async function filingChecks(tx:Executor,actor:Actor,clinic:{id:string;country:string},notes:string[]){
 const conf=await fhirConnection(clinic.id,clinic.country);
 const results=new Map<string,'restricted'|'pending'|'verified'|'changed'|'missing'>();
 if(!conf)return {name:null,results};
 for(const note of notes){
  try{
   const current=await source(actor,note,tx);
   if(current.clinic.id!==clinic.id)throw new WorkflowError(403,'Clinic changed.');
   await authorizeProfile(conf,actor,current.patientId,current.local.external,note);
   const {rows}=await tx.query(`SELECT remote_id IS NULL AS pending,
    (remote_id IS NOT NULL AND verified_at IS NOT NULL AND source_hash=$4 AND destination=$5) AS verified
    FROM private.fhir_filings WHERE physician_id=$1 AND practice_id=$2 AND note_id=$3`,
    [actor.userId,clinic.id,note,current.hash,conf.baseUrl]);
   results.set(note,rows.some(r=>r.pending)?'pending':rows.some(r=>r.verified)?'verified':rows.length?'changed':'missing');
  }catch(err){
   if(!(err instanceof WorkflowError)||err.status>=500)throw err;
   results.set(note,'restricted');
  }
 }
 return {name:conf.name,results};
}
