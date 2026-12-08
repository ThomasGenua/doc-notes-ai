import { createHash, randomUUID } from 'node:crypto';
import { withActor, type Actor } from '../db.js';
import { auditSystem, writing, type Tx } from '../clinical/connected/shared.js';
import { buildMsaAck, parseHL7 } from './hl7.js';

/**
 * Inbound HL7 v2 results enter the same holding queue as faxes.
 *
 * The only accepted message is ORU^R01 (a result). It is never filed and never
 * written to lab_results: the row goes into public.document_intakes with
 * source 'hl7' and no patient, and the raw message is kept insert-only in
 * inbound_hl7_messages as the feed's evidence.
 *
 * Patient matching is deliberately strict: health number + surname + date of
 * birth, all three. A name alone, or a name and a date, is not enough to decide
 * whose chart this result belongs to. No match (or more than one) leaves the
 * item flagged for a human; it does not reject the message and it does not
 * guess.
 */

export class Hl7InboundError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const MAX_HL7_CHARS = 1_000_000;

export function normalizeHealthNumber(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Legacy candidate bucket, retained for existing indexed rows and transaction
 * locks. It omits order dates and cannot establish that two reports are equal.
 */
export function legacyClinicalSourceHash(message: ReturnType<typeof parseHL7>): string {
  if (!message) throw new Hl7InboundError(400, 'Unparseable HL7 payload.');
  const canonical = [
    'ORU^R01',
    normalizeHealthNumber(message.pid.healthNumber),
    message.pid.familyName.trim().toLowerCase(),
    message.pid.givenName.trim().toLowerCase(),
    message.pid.dateOfBirth,
    message.obr.testCode,
    message.obr.testName,
    message.obr.resultStatus,
    ...message.obx.map((obx) => [
      obx.testName, obx.value, obx.unit, obx.referenceRange, obx.abnormalFlag,
    ].join('|')),
  ].join('\n');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

// Use the same expression for a new delivery and (only on an indexed legacy
// candidate) its immutable original. Ignore only the transport timestamp,
// control ID and segment terminators. Orders, specimen identifiers, all
// observation timestamps and statuses, sender identity, NTEs and extensions
// remain evidence. No existing source hash or duplicate flag is overwritten.
function evidenceHashSql(source: '$1::text' | 'h.raw_message') {
  return `(SELECT encode(sha256(convert_to(jsonb_build_array('hl7-evidence-v2',
    CASE WHEN fields[1]='MSH' AND cardinality(fields)>=10
      THEN jsonb_build_array(fields[1:6],fields[8:9],fields[11:cardinality(fields)],substr(wire,length(header)+1))
      ELSE to_jsonb(wire) END)::text,'UTF8')),'hex')
    FROM (SELECT rtrim(replace(replace(${source},chr(13)||chr(10),chr(10)),chr(13),chr(10)),chr(10)) AS wire) normalized
    CROSS JOIN LATERAL (SELECT split_part(wire,chr(10),1) AS header) first_line
    CROSS JOIN LATERAL (SELECT string_to_array(header,'|') AS fields) envelope)`;
}

interface Match {
  patientId: string | null;
  reason: string | null;
}

async function matchPatient(
  tx: Tx,
  physicianId: string,
  healthNumber: string,
  surname: string,
  dateOfBirth: string,
  givenName: string,
): Promise<Match> {
  const health = normalizeHealthNumber(healthNumber);
  if (!health || !surname.trim() || !dateOfBirth) {
    return {
      patientId: null,
      reason: 'One explicit health card identifier, surname and date of birth are all required before a chart can be suggested.',
    };
  }
  const { rows } = await tx.query(
    `SELECT id
       FROM public.patients
      WHERE physician_id = $1
        AND archived_at IS NULL
        AND upper(regexp_replace(coalesce(health_card_number, ''), '[^A-Za-z0-9]', '', 'g')) = $2
        AND lower(last_name) = lower($3)
        AND date_of_birth = $4::date
        AND ($5::text='' OR lower(first_name)=lower($5))
      ORDER BY id
      LIMIT 2`,
    [physicianId, health, surname.trim(), dateOfBirth, givenName.trim()],
  );
  if (rows.length === 1) return { patientId: rows[0]!.id, reason: null };
  if (rows.length === 0) {
    return {
      patientId: null,
      reason: 'No patient matched health number, surname and date of birth together.',
    };
  }
  return {
    patientId: null,
    reason: 'More than one patient matched; a human must choose the chart.',
  };
}

export interface Hl7IngestResult {
  intakeId: string;
  idempotent: boolean;
  duplicate: boolean;
  duplicateOf: string | null;
  matchedPatientId: string | null;
  unmatchedReason: string | null;
  ack: string;
}

export function lockHl7Delivery(tx:Tx, owner:string, control:string) {
  return tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['hl7-delivery:'+owner+':'+control]);
}

export async function ingestHl7Inbound(actor: Actor, rawValue: unknown, existingTx?:Tx): Promise<Hl7IngestResult> {
  const raw = typeof rawValue === 'string'
    ? rawValue
    : typeof (rawValue as { payload?: unknown } | null)?.payload === 'string'
      ? (rawValue as { payload: string }).payload
      : '';
  if (!raw.trim()) throw new Hl7InboundError(400, 'HL7 payload is required.');
  if (raw.length > MAX_HL7_CHARS) throw new Hl7InboundError(413, 'HL7 message exceeds 1 MB.');

  const parsed = parseHL7(raw);
  if (!parsed) throw new Hl7InboundError(400, 'Unparseable HL7 payload.');
  if (!/^ORU\^R01(?:$|\^)/.test(parsed.msh.messageType)) {
    throw new Hl7InboundError(415, 'Only ORU^R01 result messages are accepted here.');
  }
  const controlId = parsed.msh.messageId.trim();
  if (!controlId || controlId.length > 128) {
    throw new Hl7InboundError(400, 'HL7 message control id is missing or too long.');
  }

  const legacyBucket = legacyClinicalSourceHash(parsed);
  // A lab MRN may contain exactly the same digits as a real health card.
  // Neither that coincidence nor an ambiguous/repeated PID is identity proof.
  const segments=raw.split(/\r\n|\r|\n/);
  const identities=segments.filter(s=>s.startsWith('PID|'));
  const pidFields=identities.length===1?identities[0]!.split('|'):[];
  const explicitCard=identities.length===1 && segments.filter(s=>s.startsWith('MSH|')).length===1 &&
    parsed.pid.identifierType==='HC' && !pidFields[3]?.includes('~') && !pidFields[5]?.includes('~') ? parsed.pid.healthNumber : '';
  const rawHash = createHash('sha256').update(raw, 'utf8').digest('hex');
  const ack = buildMsaAck(controlId, 'AA', 'Accepted and held for review');

  const hold = async (tx:Tx):Promise<Hl7IngestResult> => {
      await lockHl7Delivery(tx,actor.userId,controlId);
      await writing(tx);
      const prior = await tx.query<{ intake_id: string | null; matched_patient_id: string | null; unmatched_reason: string | null;raw_hash:string }>(
        `SELECT intake_id, matched_patient_id, unmatched_reason,raw_hash
           FROM public.inbound_hl7_messages
          WHERE physician_id = $1 AND control_id = $2
`,
        [actor.userId, controlId],
      );
      if (prior.rows[0]?.intake_id) {
        if(prior.rows[0].raw_hash!==rawHash)throw new Hl7InboundError(409,'Control ID already used for different content; contact the sender.');
        return {
          intakeId: prior.rows[0].intake_id,
          idempotent: true,
          duplicate: false,
          duplicateOf: null,
          matchedPatientId: prior.rows[0].matched_patient_id,
          unmatchedReason: prior.rows[0].unmatched_reason,
          ack,
        };
      }
      if((await tx.query("SELECT 1 FROM public.interop_messages WHERE physician_id=$1 AND kind='hl7_oru' AND control_id=$2",[actor.userId,controlId])).rowCount)
        throw new Hl7InboundError(409,'This delivery was already processed by the original lab interface.');

      const intakeId = randomUUID();
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`intake-inbound:${actor.userId}:${legacyBucket}`]);
      const {rows:[fingerprint]}=await tx.query<{hash:string}>(`SELECT ${evidenceHashSql('$1::text')} AS hash`,[raw]);
      const clinicalHash=fingerprint!.hash;
      const duplicate = await tx.query<{ id: string }>(
        `SELECT i.id FROM public.inbound_hl7_messages h JOIN public.document_intakes i ON i.id=h.intake_id AND i.physician_id=h.physician_id
          WHERE h.physician_id=$1 AND i.source='hl7' AND i.duplicate_of_intake_id IS NULL
            AND h.source_hash IN ($2,$3)
            AND CASE WHEN h.source_hash=$2 THEN true ELSE ${evidenceHashSql('h.raw_message')}=$2 END
          ORDER BY i.created_at,i.id
          LIMIT 1`,
        [actor.userId, clinicalHash, legacyBucket],
      );
      const duplicateOf = duplicate.rows[0]?.id ?? null;
      const match = await matchPatient(
        tx,
        actor.userId,
        explicitCard,
        parsed.pid.familyName,
        parsed.pid.dateOfBirth,
        parsed.pid.givenName,
      );

      const meta = {
        source: 'hl7',
        messageType: parsed.msh.messageType,
        sendingApp: parsed.msh.sendingApp,
        sendingFacility: parsed.msh.sendingFacility,
        orderingProvider: parsed.obr.orderingProvider,
        resultStatus: parsed.obr.resultStatus,
        suggestedPatientId: match.patientId,
        verification: match.patientId ? 'suggested_match' : 'unmatched',
        unmatchedReason: match.reason,
        verificationRequirement: 'single explicit health card + surname + date of birth; supplied given name must agree',
        duplicateOf,
        receivedAt: new Date().toISOString(),
      };

      await tx.query(
        `INSERT INTO public.document_intakes
           (id, physician_id, file_name, source_path, source_etag, source_hash, page_count,
            source, source_ref, sender_fax, received_at, source_meta, duplicate_of_intake_id)
         VALUES ($1, $2, $3, $4, $5, $6, NULL, 'hl7', $7, NULL, now(), $8::jsonb, $9)`,
        [
          intakeId,
          actor.userId,
          `inbound-hl7-${controlId}.hl7`,
          `hl7://${controlId}`,
          rawHash,
          clinicalHash,
          controlId,
          JSON.stringify(meta),
          duplicateOf,
        ],
      );
      await tx.query(
        `INSERT INTO public.inbound_hl7_messages
           (id, physician_id, control_id, message_type, source_hash, raw_hash, raw_message,
            ordering_provider, result_status, patient_health_number, patient_surname,
            patient_date_of_birth, matched_patient_id, unmatched_reason, intake_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          randomUUID(),
          actor.userId,
          controlId,
          parsed.msh.messageType,
          clinicalHash,
          rawHash,
          raw,
          parsed.obr.orderingProvider || null,
          parsed.obr.resultStatus || null,
          normalizeHealthNumber(explicitCard) || null,
          parsed.pid.familyName || null,
          parsed.pid.dateOfBirth || null,
          match.patientId,
          match.reason,
          intakeId,
        ],
      );
      await auditSystem(tx, actor.userId, 'document_intakes', 'document_intake_received', intakeId, {
        source: 'hl7',
        control_id: controlId,
        result_status: parsed.obr.resultStatus || null,
        matched_patient: Boolean(match.patientId),
        duplicate_of: duplicateOf,
      });

      return {
        intakeId,
        idempotent: false,
        duplicate: Boolean(duplicateOf),
        duplicateOf,
        matchedPatientId: match.patientId,
        unmatchedReason: match.reason,
        ack,
      };
  };
  return existingTx ? hold(existingTx) : withActor(actor,hold);
}
