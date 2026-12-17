import { z } from 'zod';
import type { Actor, Executor } from '../../db.js';
import { practiceTransaction } from './practice-work.js';
import { digest, id, parse, WorkflowError } from './shared.js';
import { regionalPractice } from '../../account/workspace-region.js';
import { authorizeProfile } from '../../interop/profile-access.js';
import { fhirId, fhirConnection, FhirTransport } from '../../interop/fhir-r4.js';

const input = z.object({ patientId: id, patientRef: fhirId, confirmed: z.literal(true) }).strict();
const confirm = input.extend({
  appointment: fhirId,
  review: z.string().length(64),
  type: z.enum(['new-patient', 'follow-up', 'urgent', 'telehealth', 'annual-physical']),
});

const link = input.extend({ external: z.string().trim().min(1).max(120), identity: z.string().length(64) });
async function local(tx: Executor, actor: Actor, patientId: string, linking?: z.infer<typeof link>) {
  const p = await regionalPractice(tx, actor);
  if (!p || !['owner', 'admin', 'provider'].includes(p.role))
    throw new WorkflowError(403, 'A clinician membership is required.');
  const conn = await fhirConnection(p.id, p.country);
  const practitioner = conn?.schedulePractitioners?.[actor.userId];
  if (!conn || !practitioner || !conn.identifierSystem)
    throw new WorkflowError(409, 'The clinic has no approved schedule connection for this practitioner.');
  const patient = (
    await tx.query<{ first: string; last: string; dob: string; external: string }>(
      `SELECT first_name AS first,last_name AS last,date_of_birth AS dob,external_reference AS external FROM public.patients
 WHERE id=$1 AND physician_id=$2 AND archived_at IS NULL AND NOT EXISTS(SELECT 1 FROM public.consent_directives
 WHERE patient_id=$1 AND physician_id=$2 AND effective_on<=public.clinic_today() AND (withdrawn_on IS NULL OR withdrawn_on>public.clinic_today())) FOR SHARE`,
      [patientId, actor.userId],
    )
  ).rows[0];
  if (linking) {
    if (
      !patient?.dob ||
      !conn.profile ||
      linking.identity !== digest([patientId, patient.first, patient.last, patient.dob]) ||
      (patient.external && patient.external !== linking.external)
    )
      throw new WorkflowError(
        409,
        'Check the clinic connector, local identity and existing chart reference.',
      );
    patient.external = linking.external;
  }
  if (!patient?.external || !patient.dob)
    throw new WorkflowError(409, 'Check consent, date of birth and external chart ID.');
  await authorizeProfile(conn, actor, patientId, patient.external);
  return { patient, conn, practitioner };
}

export async function emrContext(actor: Actor, action: string, raw: unknown) {
  if (!['list', 'import', 'chart', 'link'].includes(action))
    throw new WorkflowError(400, 'Unknown appointment action.');
  const commit = action === 'import' ? parse(confirm, raw) : null;
  const linking = action === 'link' ? parse(link, raw) : undefined;
  const b = commit ?? linking ?? parse(input, raw);
  const scope = await practiceTransaction(actor, async (tx) => {
    const s = await local(tx, actor, b.patientId, linking);
    await tx.query('SELECT public.log_phi_disclosure($1,$2,$3,$4)', [
      actor.userId,
      b.patientId,
      linking ? 'emr:link' : action === 'chart' ? 'emr:chart' : 'emr:schedule',
      JSON.stringify({ destination: s.conn.name }),
    ]);
    return s;
  });
  const { conn, patient, practitioner } = scope;
  if (linking) {
    await new FhirTransport(conn, process.env[conn.tokenEnv]!).matchedPatient(b.patientRef, patient);
    return practiceTransaction(actor, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['emr-link:' + actor.userId]);
      if (digest(scope) !== digest(await local(tx, actor, b.patientId, linking)))
        throw new WorkflowError(409, 'The clinician or chart changed during verification.');
      const updated = await tx.query(
        `UPDATE public.patients p SET external_reference=$3 WHERE id=$1 AND physician_id=$2
        AND archived_at IS NULL AND (nullif(external_reference,'') IS NULL OR external_reference=$3)
        AND NOT EXISTS(SELECT FROM public.patients q WHERE q.physician_id=$2 AND q.id<>$1 AND q.external_reference=$3)`,
        [b.patientId, actor.userId, linking.external],
      );
      if (!updated.rowCount)
        throw new WorkflowError(409, 'This chart or external identifier is already linked elsewhere.');
      await tx.query(
        `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
        VALUES($1,$1,'update','patients',$2,$2,$3::jsonb)`,
        [
          actor.userId,
          b.patientId,
          JSON.stringify({ operation: 'verified_emr_link', clinic: conn.practiceId }),
        ],
      );
      return { linked: true };
    });
  }
  if (action === 'chart') {
    const chart = await new FhirTransport(conn, process.env[conn.tokenEnv]!).chart(b.patientRef, patient);
    return practiceTransaction(actor, async (tx) => {
      if (digest(scope) !== digest(await local(tx, actor, b.patientId)))
        throw new WorkflowError(409, 'Refresh the local chart and clinic.');
      return { ...chart, name: conn.name };
    });
  }
  const data = await new FhirTransport(conn, process.env[conn.tokenEnv]!).schedule(
    b.patientRef,
    practitioner,
    patient,
  );
  return practiceTransaction(actor, async (tx) => {
    if (digest(scope) !== digest(await local(tx, actor, b.patientId)))
      throw new WorkflowError(409, 'The selected chart or clinic changed.');
    const items = data.items.map((item) => ({
      ...item,
      review: digest({ scope, item, patientRef: b.patientRef }),
    }));
    if (!commit) return { items, more: data.more, name: conn.name };
    const chosen = items.find((i) => i.id === commit.appointment && i.review === commit.review);
    if (!chosen || !Number.isInteger(chosen.minutes) || Date.parse(chosen.start) % 60000 !== 0)
      throw new WorkflowError(409, 'Check the booked time and duration again.');
    const name = (patient.first + ' ' + patient.last).trim();
    const row = {
      row_number: 1,
      external_id: 'fhir:' + digest([conn.baseUrl, chosen.id]),
      patient_id: b.patientId,
      patient_name: name,
      duration_minutes: String(chosen.minutes),
      appointment_type: commit.type,
      notes: '',
    };
    const { rows } = await tx.query(
      `WITH zone AS (SELECT current_setting('app.clinic_time_zone') AS tz,$1::timestamptz AS t),
   stamp AS (SELECT tz,to_char(t AT TIME ZONE tz,'YYYY-MM-DD"T"HH24:MI:SS') AS wall,extract(epoch FROM ((t AT TIME ZONE tz)-(t AT TIME ZONE 'UTC')))::int/60 AS mins FROM zone)
   SELECT public.review_appointment_import(jsonb_build_array($2::jsonb || jsonb_build_object('scheduled_at',
    wall || CASE WHEN mins<0 THEN '-' ELSE '+' END || lpad((abs(mins)/60)::text,2,'0') || ':' || lpad((abs(mins)%60)::text,2,'0'))),tz,true) AS result FROM stamp`,
      [chosen.start, JSON.stringify(row)],
    );
    const result = rows[0].result[0];
    if (!['imported', 'duplicate'].includes(result?.status))
      throw new WorkflowError(
        409,
        'Check the appointment date, supported duration, patient name and schedule conflicts.',
      );
    return { status: result.status };
  });
}
