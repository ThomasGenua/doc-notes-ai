import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * Which visit the brief compares against, and what it is allowed to read.
 *
 * Two things a clinician relies on without checking:
 *
 *   The default prior encounter is the most recent COMPLETED visit before
 *   this one. Not a booked-but-never-happened one, not one that comes after.
 *
 *   Choosing a different prior visit cannot reach another patient's chart.
 *   The picker is a convenience; the route validates the chosen id against
 *   the same patient and clinician, and a wrong one falls back to "no prior
 *   encounter" rather than to someone else's.
 *
 * Runs as the physician through withActor, so the reads here go through the
 * same row policies the route's do. Requires a database.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('buildVisitBrief', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let visit: typeof import('./visit-brief.js');
  const physician = randomUUID();
  const email = `visit-${physician}@test.local`;
  const ada = randomUUID();
  const ben = randomUUID();
  const adaOld = randomUUID(); // completed, 60 days ago
  const adaRecent = randomUUID(); // completed, 10 days ago — the default
  const adaSkipped = randomUUID(); // booked 5 days ago, never completed
  const adaNext = randomUUID(); // the appointment being briefed, tomorrow
  const benRecent = randomUUID(); // completed, 3 days ago — Ben's, not Ada's
  const adaNote = randomUUID();
  const actor = () => ({ userId: physician, email });
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
  const tomorrow = new Date(Date.now() + 86_400_000);

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    visit = await import('./visit-brief.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
        [physician, email],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $3, 'Ada', 'Okoye'), ($2, $3, 'Ben', 'Larsson')`,
        [ada, ben, physician],
      );
      // Booked first, then completed: the appointments table refuses a row
      // that is born completed, as it should.
      await tx.query(
        `INSERT INTO public.appointments (id, physician_id, patient_id, patient_name, scheduled_at, status)
         VALUES ($1, $7, $8, 'Ada Okoye', $9, 'scheduled'),
                ($2, $7, $8, 'Ada Okoye', $10, 'scheduled'),
                ($3, $7, $8, 'Ada Okoye', $11, 'scheduled'),
                ($4, $7, $8, 'Ada Okoye', $12, 'scheduled'),
                ($5, $7, $6, 'Ben Larsson', $13, 'scheduled')`,
        [adaOld, adaRecent, adaSkipped, adaNext, benRecent, ben, physician, ada,
          daysAgo(60), daysAgo(10), daysAgo(5), tomorrow, daysAgo(3)],
      );
      // The status machine allows scheduled → checked-in → completed, and
      // nothing shorter.
      await tx.query(
        `UPDATE public.appointments SET status = 'checked-in', checked_in_at = scheduled_at
          WHERE id = ANY($1::uuid[])`,
        [[adaOld, adaRecent, benRecent]],
      );
      await tx.query(
        `UPDATE public.appointments SET status = 'completed', last_event_reason = 'test fixture'
          WHERE id = ANY($1::uuid[])`,
        [[adaOld, adaRecent, benRecent]],
      );
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, appointment_id, notes, diagnosis, treatment_plan)
         VALUES ($1, $2, $3, 'Ada Okoye', $4, 'Subjective:\nRoutine review.\n\nAssessment:\nWell-controlled hypertension.\n\nPlan:\nContinue ramipril.',
                 'AI draft: uncontrolled hypertension.', 'AI draft: start amlodipine.')`,
        [adaNote, physician, ada, adaRecent],
      );
      // Prescribed after the recent visit — inside the default window.
      await tx.query(
        `INSERT INTO public.prescriptions (physician_id, patient_id, patient_name, medication_name, dosage, frequency, status, created_at)
         VALUES ($1, $2, 'Ada Okoye', 'Metformin', '500 mg', 'twice daily', 'active', $3)`,
        [physician, ada, daysAgo(4)],
      );
    });
  });

  after(async () => {
    if (!db) return;
    await db.withoutActor(async (tx) => {
      await tx.query(`SET LOCAL app.allow_destructive_purge = 'on'`);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.prescriptions WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.appointments WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = $1`, [physician]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [physician]);
    });
    await db.pool.end();
  });

  const build = (chosen: string | null) =>
    db.withActor(actor(), (tx) => visit.buildVisitBrief(tx, ada, physician, tomorrow, chosen));

  it('captures dose edits without a status change and chart-only entries without rewriting an order', async () => {
    const rx=randomUUID();
    await db.withoutActor(tx=>tx.query(`INSERT INTO public.prescriptions
      (id,physician_id,patient_id,patient_name,medication_name,dosage,frequency,status,created_at)
      VALUES($1,$2,$3,'Test chart','Fixture drug','1 unit','daily','active',now()-interval '1 day')`,[rx,physician,ada]));
    try {
      const baseline=await build(null);
      const args=[rx,ada,null,'Fixture drug','1 unit','daily','2 units','daily'];
      const record=(owner:ReturnType<typeof actor>,values:unknown[])=>db.withActor(owner,async tx=>
        (await tx.query('SELECT private.record_regimen_change($1,$2,$3,$4,$5,$6,$7,$8) AS ok',values)).rows[0].ok);
      assert.equal(await record({...actor(),userId:randomUUID()},args),false);
      assert.equal(await record(actor(),[rx,ben,...args.slice(2)]),false);
      assert.deepEqual((await Promise.all([record(actor(),args),record(actor(),args)])).sort(),[false,true]);
      const changed=await build(null);
      const edit=changed.changes.find(c=>c.summary.startsWith('Charted regimen: Fixture drug'));
      assert.ok(edit);assert.match(edit.summary,/1 unit · daily → Fixture drug · 2 units · daily/);
      assert.equal(edit.sources[0]?.clinicalDate,null);assert.equal(edit.sources[0]?.recorder,physician);
      const {compareFingerprints}=await import('./brief-freshness.js');
      assert.equal(compareFingerprints(baseline.fingerprint,changed.fingerprint).stale,true);
      const order=await db.withoutActor(tx=>tx.query('SELECT dosage,status FROM public.prescriptions WHERE id=$1',[rx]));
      assert.deepEqual(order.rows[0],{dosage:'1 unit',status:'active'});
      await db.withoutActor(tx=>tx.query("UPDATE public.prescriptions SET dosage='3 units' WHERE id=$1",[rx]));
      const edited=await build(null),raw=edited.changes.find(c=>c.summary.startsWith('Prescription record edited: Fixture drug'));
      assert.ok(raw);assert.match(raw.summary,/1 unit · daily → Fixture drug · 3 units · daily/);
      assert.equal(raw.sources[0]?.recorder,'Recorder not available');
      assert.ok(edited.changes.some(c=>c.summary==='Fixture drug 1 unit prescribed'));
      await db.withoutActor(tx=>tx.query('UPDATE public.prescriptions SET dosage=dosage WHERE id=$1',[rx]));
      assert.equal((await build(null)).changes.filter(c=>c.summary.startsWith('Prescription record edited: Fixture drug')).length,1);
      await assert.rejects(db.withActor(actor(),tx=>tx.query('DELETE FROM private.prescription_regimen_history WHERE prescription_id=$1',[rx])),{code:'42501'});
      await db.withoutActor(tx=>tx.query('UPDATE public.prescriptions SET patient_id=$1 WHERE id=$2',[ben,rx]));
      assert.equal((await build(null)).changes.some(c=>c.sources.some(s=>s.id===edit.sources[0]!.id)),false);
      const hidden=await db.withActor(actor(),tx=>tx.query('SELECT id FROM private.prescription_regimen_history WHERE prescription_id=$1',[rx]));
      assert.equal(hidden.rowCount,0,'old history must not travel to a different chart');
    } finally {await db.withoutActor(tx=>tx.query('DELETE FROM public.prescriptions WHERE id=$1',[rx]));}
  });

  it('defaults to the most recent completed visit, not a booked one and not an older one', async () => {
    const built = await build(null);
    assert.equal(built.prior?.id, adaRecent);
    assert.equal(built.window.fromEncounterId, adaRecent);
    assert.equal(built.window.from, daysAgo(10).toISOString().slice(0, 10) + built.window.from!.slice(10));
    // The note attached to that visit rides along, with its assessment and plan.
    assert.equal(built.prior?.note?.id, adaNote);
    assert.equal(built.prior?.note?.assessment, 'Well-controlled hypertension.');
    assert.equal(built.prior?.note?.plan, 'Continue ramipril.');
  });

  it('reads the assessment and plan from the edited note, not from the frozen AI-draft columns', async () => {
    // diagnosis / treatment_plan are set once when the scribe attaches and never
    // follow the clinician's edits. The fixture's still say "start amlodipine";
    // an edit to the note's plan must be what the brief (and the model) sees.
    const edit = (notes: string) =>
      db.withoutActor((tx) => tx.query(`UPDATE public.patient_notes SET notes = $2 WHERE id = $1`, [adaNote, notes]));
    try {
      await edit('Subjective:\nRoutine review.\n\nAssessment:\nWell-controlled hypertension. Suspects plantar fasciitis.\n\nPlan:\nStop ramipril; start lisinopril.');
      const built = await build(null);
      assert.equal(built.prior?.note?.assessment, 'Well-controlled hypertension. Suspects plantar fasciitis.');
      assert.equal(built.prior?.note?.plan, 'Stop ramipril; start lisinopril.');
      assert.ok(!JSON.stringify(built.prior).includes('amlodipine'), 'the AI draft never reaches the brief');

      // A note with no recognisable heading reports nothing rather than the AI draft.
      await edit('Seen for routine review. Plan to continue current medication.');
      const flat = await build(null);
      assert.equal(flat.prior?.note?.assessment, null);
      assert.equal(flat.prior?.note?.plan, null);
    } finally {
      await edit('Subjective:\nRoutine review.\n\nAssessment:\nWell-controlled hypertension.\n\nPlan:\nContinue ramipril.');
    }
  });

  it('reports the prescription written after that visit, as prescribed and undated', async () => {
    const built = await build(null);
    const started = built.changes.find((c) => c.kind === 'medication-started');
    assert.ok(started, 'the new prescription is a change');
    assert.equal(started.summary, 'Metformin 500 mg prescribed');
    assert.equal(started.sources[0]?.clinicalDate, null, 'prescriptions carry no clinical date');
    assert.equal(started.sources[0]?.type, 'prescription');
    // The fingerprint covers the prescription AND the prior note, so editing
    // either makes a cached brief stale.
    assert.ok(built.fingerprint.some((f) => f.type === 'prescription'));
    assert.ok(built.fingerprint.some((f) => f.type === 'clinical-note' && f.id === adaNote));
  });

  it('honours a chosen earlier visit of the same patient', async () => {
    const built = await build(adaOld);
    assert.equal(built.prior?.id, adaOld);
    assert.equal(built.window.fromEncounterId, adaOld);
    assert.equal(built.prior?.note, null, 'that visit has no note');
  });

  it("refuses another patient's visit as the comparison point", async () => {
    // Ben's completed visit is more recent than any of Ada's. Chosen by id —
    // by a stale picker, a guessed id, anything — it must not become Ada's
    // comparison point, and must not leak Ben's note or dates into her brief.
    const built = await build(benRecent);
    assert.equal(built.prior, null);
    assert.equal(built.window.from, null);
    assert.equal(built.window.fromEncounterId, null);
    assert.equal(
      built.coverage.find((c) => c.category === 'Previous encounter note')?.available,
      false,
    );
  });

  it("recognises only this patient's own visits as a comparison point", async () => {
    // The route asks this before building anything, and answers 400 when it is
    // false — because "no prior visit" is read by the brief as "first visit".
    const own = (id: unknown, patient = ada) =>
      db.withActor(actor(), (tx) => visit.isPatientsOwnVisit(tx, patient, physician, id));
    assert.equal(await own(adaOld), true);
    assert.equal(await own(adaRecent), true);
    // Choosing a booked-but-missed visit is allowed; it is just never the default.
    assert.equal(await own(adaSkipped), true);
    // Ben's, though it is Ada's clinician's and more recent than any of hers.
    assert.equal(await own(benRecent), false);
    assert.equal(await own(benRecent, ben), true);
    // Unknown, malformed, and not a string at all.
    assert.equal(await own(randomUUID()), false);
    assert.equal(await own('not-a-uuid'), false);
    assert.equal(await own(''), false);
    assert.equal(await own(null), false);
    assert.equal(await own({ id: adaOld }), false);
    assert.equal(await own(`${adaOld}' OR '1'='1`), false);
  });

  it("does not recognise another clinician's visit, even for the same patient id", async () => {
    const stranger = { userId: randomUUID(), email: 'stranger@test.local' };
    const seen = await db.withActor(stranger, (tx) => visit.isPatientsOwnVisit(tx, ada, stranger.userId, adaOld));
    assert.equal(seen, false);
    const asOwner = await db.withActor(actor(), (tx) => visit.isPatientsOwnVisit(tx, ada, stranger.userId, adaOld));
    assert.equal(asOwner, false);
  });

  it('never treats a scheduled visit as the prior encounter', async () => {
    // Booked 5 days ago and never completed. Choosing it explicitly is allowed
    // (it is the same patient's), but it is never the default.
    const built = await build(null);
    assert.notEqual(built.prior?.id, adaSkipped);
  });

  it('names what it did not read', async () => {
    const built = await build(null);
    const docs = built.coverage.find((c) => c.category === 'Imported documents and reports');
    assert.equal(docs?.available, true);
    assert.match(docs?.reason ?? '', /approved text.*1,200/);
    for (const category of ['Problem list', 'Prescriptions', 'Results', 'Tasks']) {
      const c = built.coverage.find((x) => x.category === category);
      assert.equal(c?.available, true, category);
      assert.equal(c?.truncated, false, `${category} is not truncated`);
    }
  });
  it('includes only current reviewed intake, attributes patient replies and fingerprints corrections',async()=>{
    const intake=randomUUID(),hash='a'.repeat(64),answers={concerns:'Synthetic patient-reported concern',timeline:'Two days',medications:'',allergies:'',changes:'',questions:''};
    await db.withoutActor(async tx=>{await tx.query("SET LOCAL app.connected_workflow_write='on'");await tx.query('INSERT INTO public.patient_portal_accounts(patient_id,email,is_active) VALUES($1,$2,true)',[ada,email]);await tx.query('INSERT INTO public.visit_intakes(id,physician_id,patient_id,appointment_id,submitted_by,language,answers,content_hash) VALUES($1,$2,$3,$4,$2,\'en\',$5::jsonb,$6)',[intake,physician,ada,adaNext,JSON.stringify(answers),hash]);});
    const unreviewed=await build(null);assert.equal(unreviewed.changes.some(c=>c.sources.some(s=>s.id===intake)),false);
    await db.withActor(actor(),async tx=>{await tx.query("SET LOCAL app.connected_workflow_write='on'");await tx.query('INSERT INTO public.visit_intake_reviews(id,intake_id,physician_id,patient_id,content_hash) VALUES($1,$2,$3,$4,$5)',[randomUUID(),intake,physician,ada,hash]);
      await tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content) VALUES($1,$2,$3,'patient','Synthetic reply','Patient reports a new concern.')",[randomUUID(),ada,physician]);});
    const reviewed=await build(null),source=reviewed.changes.find(c=>c.sources.some(s=>s.id===intake));assert.match(source?.summary??'',/patient-reported/);assert.match(source?.sources[0]?.excerpt??'',/Synthetic patient-reported concern/);assert.ok(reviewed.changes.some(c=>c.sources[0]?.type==='patient-message'));
    const {intakeAction}=await import('./connected/intake.js');await intakeAction(actor(),'amend',{id:randomUUID(),patientId:ada,intakeId:intake,expectedHash:hash,language:'en',answers:{...answers,concerns:'Corrected patient account'},confirmed:true});
    const corrected=await build(null);assert.equal(corrected.changes.some(c=>c.sources.some(s=>s.id===intake)),false);
    const {compareFingerprints}=await import('./brief-freshness.js');assert.equal(compareFingerprints(reviewed.fingerprint,corrected.fingerprint).stale,true);
  });
});
