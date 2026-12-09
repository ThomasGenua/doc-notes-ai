import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { parseHL7 } from './hl7.js';

/**
 * Inbound ORU^R01: parsed for the identifiers a human needs, matched only on
 * health number + surname + date of birth, and held rather than filed.
 *
 * The message helper builds synthetic identifiers and values only. The database
 * cases are skipped when DATABASE_URL is absent, like the rest of the suite.
 */

function message(controlId: string, patient: {
  healthNumber?: string;
  family?: string;
  given?: string;
  dob?: string;
  /** Distinct result value; the clinical duplicate hash ignores the control id. */
  value?: string;
} = {}): string {
  const msh = ['MSH', '^~\\&', 'SYNTHLAB', 'SYNTHLAB', 'GPTDOC', 'CLINIC', '20261126120000', '', 'ORU^R01', controlId, 'P', '2.5'];
  const pid = ['PID', '', '', `${patient.healthNumber ?? '1234567890'}^^^ON^HC`, '', `${patient.family ?? 'Synthetic'}^${patient.given ?? 'Alpha'}`, '', patient.dob ?? '19800102', 'F'];
  const obr = [
    'OBR', '1', '', '', 'GLU^Synthetic Panel', '', '', '20261126120000', '',
    '', '', '', '', '', '', '', '1234^Synthetic^Pathologist', '', '', '', '', '', '', '', '', 'F',
  ];
  const obx = ['OBX', '1', 'NM', 'GLU^Glucose', '', `${patient.value ?? '5.4'}`, 'mmol/L', '3.5-11', 'N', '', '', 'F'];
  return [msh, pid, obr, obx].map((segments) => segments.join('|')).join('\r');
}

describe('HL7 result parsing', () => {
  it('keeps the identifiers and result status the matcher needs', () => {
    const parsed = parseHL7(message('CTRL-PARSE'));
    assert.ok(parsed);
    assert.equal(parsed.msh.messageType, 'ORU^R01');
    assert.equal(parsed.pid.healthNumber, '1234567890');
    assert.equal(parsed.pid.familyName, 'Synthetic');
    assert.equal(parsed.pid.givenName, 'Alpha');
    assert.equal(parsed.pid.dateOfBirth, '1980-01-02');
    assert.equal(parsed.obr.orderingProvider, 'Pathologist Synthetic');
    assert.equal(parsed.obr.resultStatus, 'F');
    assert.equal(parsed.obx[0]?.value, '5.4');
  });

  it('does not turn an invalid date into a date', () => {
    const parsed = parseHL7(message('CTRL-BAD-DATE', { dob: '20260230' }));
    assert.equal(parsed?.pid.dateOfBirth, '');
  });
});

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('HL7 inbound holding queue', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let inbound: typeof import('./hl7-inbound.js');
  let intakes: typeof import('../clinical/connected/document-intake.js');
  const owner = { userId: randomUUID(), email: `hl7-${randomUUID()}@test.local` };
  const other = { userId: randomUUID(), email: `hl7-${randomUUID()}@test.local` };
  const patient = randomUUID();
  const suffix = randomUUID().slice(0, 8);

  before(async () => {
    db = await import('../db.js');
    inbound = await import('./hl7-inbound.js');
    intakes = await import('../clinical/connected/document-intake.js');
    await db.withoutActor(async (tx) => {
      for (const actor of [owner, other]) {
        await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [actor.userId, actor.email]);
      }
      await tx.query(
        `INSERT INTO public.patients(id,physician_id,first_name,last_name,date_of_birth,health_card_number,health_card_province)
         VALUES($1,$2,'Alpha','Synthetic','1980-01-02','1234567890','ON')`,
        [patient, owner.userId],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM public.patients WHERE physician_id=ANY($1::uuid[])', [[owner.userId, other.userId]]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[owner.userId, other.userId]]);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  it('holds a matched result without filing it', async () => {
    const result = await inbound.ingestHl7Inbound(owner, message(`CTRL-MATCH-${suffix}`));
    assert.equal(result.matchedPatientId, patient);
    assert.equal(result.unmatchedReason, null);
    assert.equal(result.idempotent, false);
    assert.match(result.ack, /MSA\|AA\|/);

    const row = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{
        source: string; page_count: number | null; source_ref: string;
        source_meta: { verification: string }; state: string;
      }>(`SELECT source,page_count,source_ref,source_meta,state FROM public.document_intakes WHERE id=$1`, [result.intakeId]);
      return rows[0]!;
    });
    assert.equal(row.source, 'hl7');
    assert.equal(row.page_count, null);
    assert.equal(row.source_ref, `CTRL-MATCH-${suffix}`);
    assert.equal(row.source_meta.verification, 'suggested_match');
    assert.equal(row.state, 'held');

    // Never a chart document.
    const filed = await db.withoutActor(async (tx) =>
      tx.query('SELECT id FROM public.patient_documents WHERE physician_id=$1 AND patient_id=$2', [owner.userId, patient]),
    );
    assert.equal(filed.rowCount, 0);
  });

  it('flags an unmatched patient and does not match on name alone', async () => {
    const wrongHealth = await inbound.ingestHl7Inbound(owner, message(`CTRL-WRONG-HEALTH-${suffix}`, { healthNumber: '9999999999' }));
    assert.equal(wrongHealth.matchedPatientId, null);
    assert.match(wrongHealth.unmatchedReason ?? '', /health number, surname and date of birth/);
    assert.equal(wrongHealth.duplicate, false);

    const missingDob = await inbound.ingestHl7Inbound(owner, message(`CTRL-NO-DOB-${suffix}`, { dob: '' }));
    assert.equal(missingDob.matchedPatientId, null);
    assert.match(missingDob.unmatchedReason ?? '', /all required/);

    const flagged = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ source_meta: { verification: string; unmatchedReason: string | null } }>(
        `SELECT source_meta FROM public.document_intakes WHERE id=$1`,
        [wrongHealth.intakeId],
      );
      return rows[0]!;
    });
    assert.equal(flagged.source_meta.verification, 'unmatched');
    assert.ok(flagged.source_meta.unmatchedReason);

    // The raw evidence is kept separately and is not the same as a chart row.
    const raw = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ raw_message: string; matched_patient_id: string | null; unmatched_reason: string | null }>(
        `SELECT raw_message,matched_patient_id,unmatched_reason FROM public.inbound_hl7_messages WHERE intake_id=$1`,
        [wrongHealth.intakeId],
      );
      return rows[0]!;
    });
    assert.match(raw.raw_message, /CTRL-WRONG-HEALTH-/);
    assert.equal(raw.matched_patient_id, null);
    assert.ok(raw.unmatched_reason);
  });

  it('does not store a lab MRN as a health card or suggest a chart for a repeated or conflicting patient identity', async () => {
    const wire=()=>message('IDTYPE-'+randomUUID());
    for(const report of [wire().replace('^^^ON^HC','^^^LAB^MR'),wire().replace('^^^ON^HC','^^^ON^HC~1234567890^^^LAB^MR'),
      wire()+'\rPID|||1234567890^^^ON^HC||Synthetic^Alpha||19800102']){
      const receipt=await inbound.ingestHl7Inbound(owner,report);assert.equal(receipt.matchedPatientId,null);
      const stored=await db.withActor(owner,tx=>tx.query('SELECT patient_health_number,matched_patient_id FROM public.inbound_hl7_messages WHERE intake_id=$1',[receipt.intakeId]));
      assert.deepEqual(stored.rows,[{patient_health_number:null,matched_patient_id:null}]);
    }
    const differentGiven=await inbound.ingestHl7Inbound(owner,message('GIVEN-'+randomUUID(),{given:'Different'}));
    assert.equal(differentGiven.matchedPatientId,null);
  });

  it('is idempotent by control id and links a clinically duplicate message', async () => {
    // A clinically distinct result value, so this case owns its own content
    // hash: the duplicate index ignores the control id by design, and reusing
    // the earlier tests' values would make this assertion depend on their order.
    const raw = message(`CTRL-IDEMPOTENT-${suffix}`, { value: '6.1' });
    const first = await inbound.ingestHl7Inbound(owner, raw);
    const replay = await inbound.ingestHl7Inbound(owner, raw);
    assert.equal(replay.idempotent, true);
    assert.equal(replay.intakeId, first.intakeId);

    const duplicate = await inbound.ingestHl7Inbound(owner, message(`CTRL-DUPLICATE-${suffix}`, { value: '6.1' }));
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.duplicateOf, first.intakeId);
    assert.notEqual(duplicate.intakeId, first.intakeId);

    const count = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.document_intakes
          WHERE physician_id=$1 AND source_ref=ANY($2::text[])`,
        [owner.userId, [`CTRL-IDEMPOTENT-${suffix}`, `CTRL-DUPLICATE-${suffix}`]],
      );
      return Number(rows[0]!.n);
    });
    assert.equal(count, 2, 'a retry creates nothing; a linked duplicate is one held row');
  });

  it('does not let a clinician in another practice see the held item', async () => {
    const result = await inbound.ingestHl7Inbound(owner, message(`CTRL-ACCESS-${suffix}`));
    await assert.rejects(
      intakes.documentIntakeAction(other, 'read', { id: result.intakeId }),
      { status: 404 },
    );
    const listed = await intakes.documentIntakeAction(other, 'list', {}) as { items: Array<{ id: string }> };
    assert.equal(listed.items.some((item) => item.id === result.intakeId), false);
  });

  it('distinguishes repeat specimens, senders and amended observations from transport retries, including pre-upgrade receipts', async () => {
    const control='LEGACY-'+randomUUID(), intakeId=randomUUID();
    const wire=message(control,{value:'6.721'});
    const legacy=inbound.legacyClinicalSourceHash(parseHL7(wire)), rawHash=createHash('sha256').update(wire).digest('hex');
    // Insert a synthetic old-format receipt as it was originally stored. Its
    // checksum and duplicate decision are immutable and must remain untouched.
    await db.withActor(owner, async tx=>{
      await tx.query("SET LOCAL app.connected_workflow_write='on'");
      await tx.query(`INSERT INTO public.document_intakes(id,physician_id,file_name,source_path,source_etag,source_hash,page_count,source,source_ref)
        VALUES($1,$2,'synthetic.hl7',$3,$4,$5,NULL,'hl7',$6)`,[intakeId,owner.userId,'hl7://'+control,rawHash,legacy,control]);
      await tx.query(`INSERT INTO public.inbound_hl7_messages(id,physician_id,control_id,message_type,source_hash,raw_hash,raw_message,intake_id)
        VALUES($1,$2,$3,'ORU^R01',$4,$5,$6,$7)`,[randomUUID(),owner.userId,control,legacy,rawHash,wire,intakeId]);
    });
    const next=()=>wire.replace(control,'NEW-'+randomUUID());
    // Change only MSH transport time, control ID and line endings.
    const resend=await inbound.ingestHl7Inbound(owner,next().replace('20261126120000','20261204080000').replaceAll('\r','\n')+'\n');
    assert.equal(resend.duplicateOf,intakeId);
    // Change the OBR collection, not just MSH, despite an identical numeric result.
    const later=next().replace('Panel|||20261126120000','Panel|||20261127120000');
    assert.equal(inbound.legacyClinicalSourceHash(parseHL7(later)),legacy);
    const collected=await inbound.ingestHl7Inbound(owner,later);assert.equal(collected.duplicate,false);
    const replay=await inbound.ingestHl7Inbound(owner,later.replace(/NEW-[\da-f-]+/,'RETRY-'+randomUUID()));
    assert.equal(replay.duplicateOf,collected.intakeId);
    for(const change of [next().replace('SYNTHLAB|SYNTHLAB','OTHER|SYNTHLAB'),next()+'\rNTE|1||Amended interpretation',next().replace('N|||F','N|||C')]){
      assert.equal((await inbound.ingestHl7Inbound(owner,change)).duplicate,false);
    }
    const original=await db.withActor(owner,tx=>tx.query('SELECT raw_hash,source_hash FROM public.inbound_hl7_messages WHERE physician_id=$1 AND control_id=$2',[owner.userId,control]));
    assert.deepEqual(original.rows,[{raw_hash:rawHash,source_hash:legacy}]);
  });
});

