import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Actor } from '../../db.js';

describe('clinic centre with real RLS', { skip: !process.env.DATABASE_URL }, () => {
  let db: typeof import('../../db.js'),
    operations: typeof import('./clinic-outcomes.js'),
    quality: typeof import('./documentation-quality.js');
  const clinician = () => ({ userId: randomUUID(), email: randomUUID() + '@example.invalid' });
  const owner = clinician(),
    peer = clinician(),
    practiceId = randomUUID(),
    patientId = randomUUID(),
    noteId = randomUUID();
  const run = <T>(actor: Actor, action: string, body: object = { practiceId }) =>
    operations.clinicOutcomes(actor, 'centre-' + action, body) as Promise<T>;
  const share = (scope: string, enabled: boolean) => run(peer, 'sharing', { practiceId, scope, enabled });
  const weekly = () =>
    run<{
      weeks: Array<{
        clinicians: number;
        visits: number;
        missing: number;
        unsigned: number;
        outstanding: number;
        recovered: number;
        submissions: number;
      }>;
    }>(owner, 'weekly', { practiceId, weeks: 2 });
  before(async () => {
    db = await import('../../db.js');
    operations = await import('./clinic-outcomes.js');
    quality = await import('./documentation-quality.js');
    await db.withoutActor(async (tx) => {
      for (const actor of [peer, owner])
        await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [
          actor.userId,
          actor.email,
        ]);
      await tx.query(
        "INSERT INTO public.practices(id,name,created_by,country,subdivision) VALUES($1,'Clinic test',$2,'CA','ON')",
        [practiceId, owner.userId],
      );
      await tx.query(
        "INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'owner',true),($1,$3,'provider',true)",
        [practiceId, owner.userId, peer.userId],
      );
      await tx.query(
        "INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Patient')",
        [patientId, owner.userId],
      );
      await tx.query(
        `INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,ai_draft,template_name,status,signed_at,signed_by)
    VALUES($1,$2,$3,'Synthetic','Drug 5 mg weekly','Drug 5 mg daily','Visit','approved',now(),$2)`,
        [noteId, owner.userId, patientId],
      );
      await tx.query(
        `INSERT INTO public.patient_notes(physician_id,patient_id,patient_name,notes,status)
    SELECT $1,$2,'Synthetic','Draft','soap_pending' FROM generate_series(1,501)`,
        [owner.userId, patientId],
      );
      await tx.query(
        `INSERT INTO public.tasks(physician_id,title,status,due_date,created_at)
    VALUES($1,'Private task','pending',current_date+1,now()-interval '10 days')`,
        [peer.userId],
      );
    });
  });
  after(async () => {
    try {
      await db?.withoutActor(async (tx) => {
        await tx.query("SET LOCAL app.allow_destructive_purge='on'");
        const ids = [owner.userId, peer.userId];
        await tx.query('DELETE FROM public.patient_notes WHERE physician_id=ANY($1)', [ids]);
        await tx.query('DELETE FROM public.tasks WHERE physician_id=ANY($1)', [ids]);
        await tx.query('DELETE FROM public.workbench_library WHERE physician_id=ANY($1)', [ids]);
        await tx.query('DELETE FROM public.practices WHERE id=$1', [practiceId]);
        await tx.query('DELETE FROM public.users WHERE id=ANY($1)', [ids]);
      });
    } finally {
      await db?.pool.end();
      if (db && db.adminPool !== db.pool) await db.adminPool.end();
    }
  });
  it('counts a full week beyond the board limit and never assigns an invented fee', async () => {
    const report = await weekly();
    assert.equal(report.weeks.length, 2);
    assert.equal(report.weeks[0]!.visits, 502);
    assert.equal(report.weeks[0]!.missing, 1);
    assert.equal(report.weeks[0]!.unsigned, 501);
    assert.equal(report.weeks[0]!.outstanding, 0);
    assert.equal(report.weeks[0]!.clinicians, 1);
    await assert.rejects(run(owner, 'weekly', { practiceId: randomUUID(), weeks: 1 }), { status: 409 });
    await assert.rejects(run(owner, 'weekly', { practiceId, weeks: 53 }), { status: 400 });
  });
  it('separates consent, never sends cross-owner titles and invalidates a rejoined membership', async () => {
    type Load = { counts: { late: number; aging: number }[] };
    await share('weekly', true);
    assert.equal((await weekly()).weeks[0]!.clinicians, 2);
    assert.equal((await run<Load>(owner, 'capacity')).counts.length, 1);
    await share('capacity', true);
    const work = await run<Load>(owner, 'capacity');
    assert.equal(work.counts[0]?.late, 0);
    assert.equal(
      work.counts.some((row) => row.aging === 1),
      true,
    );
    assert.doesNotMatch(JSON.stringify(work), /Private task/);
    assert.match(JSON.stringify(await run(peer, 'capacity')), /Private task/);
    await share('weekly', false);
    assert.equal((await weekly()).weeks[0]!.clinicians, 1);
    await db.withoutActor((tx) =>
      tx.query(
        "UPDATE public.practice_members SET joined_at=joined_at+interval '1 second' WHERE practice_id=$1 AND user_id=$2",
        [practiceId, peer.userId],
      ),
    );
    assert.equal((await run<Load>(owner, 'capacity')).counts.length, 1);
  });
  it('keeps rehearsal local and versioned and hides operator details', async () => {
    await assert.rejects(run(peer, 'sandbox'), { status: 403 });
    await assert.rejects(run(peer, 'checks'), { status: 403 });
    const checks = await run(owner, 'checks');
    assert.doesNotMatch(JSON.stringify(checks), /https?:|age1|BACKUP_|secret|token/i);
    type Setup = {
      version: number;
      mapping: Record<string, string>;
      checklist: object;
      result: { cases: unknown[] };
      liveFilingEnabled: boolean;
      example: Record<string, string>[];
    };
    const setup = await run<Setup>(owner, 'sandbox');
    const input = {
      practiceId,
      version: 0,
      mapping: { ...setup.mapping, code: 'procedure' },
      checklist: setup.checklist,
      confirmed: true,
    };
    await assert.rejects(
      run(owner, 'sandbox-save', { ...input, mapping: { ...input.mapping, amount: 'Procedure' } }),
      { status: 400 },
    );
    await assert.rejects(run(owner, 'sandbox-test', { ...input, url: 'https://untrusted.invalid' }), {
      status: 400,
    });
    const checked = await run<Setup>(owner, 'sandbox-test', input);
    assert.equal(checked.result.cases.length, 4);
    assert.equal(checked.liveFilingEnabled, false);
    assert.equal(checked.example[0]?.procedure, 'X901A');
    await assert.rejects(run(owner, 'sandbox-save', input), { status: 409 });
    assert.equal((await run<Setup>(owner, 'sandbox')).version, 1);
  });
  it('distinguishes wording changes from rated omissions and guards exact revisions', async () => {
    const list = () =>
      quality.documentationQuality(owner, 'list', { days: 30 }) as Promise<{
        groups: Array<{ flagged: number; omissions: number; reviewed: number; median: number | null }>;
      }>;
    const before = await list();
    assert.equal(before.groups[0]?.flagged, 1);
    assert.equal(before.groups[0]?.reviewed, 0);
    assert.doesNotMatch(JSON.stringify(before), /Drug|weekly|Synthetic/);
    await assert.rejects(quality.documentationQuality(peer, 'read', { noteId }), { status: 404 });
    const review = (await quality.documentationQuality(owner, 'read', { noteId })) as {
      stamp: string;
      version: number;
    };
    const rating = {
      noteId,
      stamp: review.stamp,
      version: review.version,
      omission: true,
      directions: false,
      confirmed: true,
    };
    await assert.rejects(quality.documentationQuality(owner, 'rate', { ...rating, stamp: '0'.repeat(64) }), {
      status: 409,
    });
    await quality.documentationQuality(owner, 'rate', rating);
    await assert.rejects(quality.documentationQuality(owner, 'rate', rating), { status: 409 });
    const current = await list();
    assert.equal(current.groups[0]?.omissions, 1);
    assert.equal(current.groups[0]?.median, null);
  });
  it('identifies exact PMID dependencies on the clinical side and only signed visits in the patient summary', async () => {
    const { workbenchLibraryAction } = await import('./workbench-library.js');
    const { evidenceImpact } = await import('./evidence-impact.js');
    const { chartCourse } = await import('./chart-course.js');
    const protocolId = randomUUID();
    await workbenchLibraryAction(owner, 'save', {
      id: protocolId,
      familyId: randomUUID(),
      previousVersion: 0,
      kind: 'playbook',
      name: 'Synthetic protocol',
      practiceId,
      content: {
        body: 'Synthetic protocol',
        sourceUrl: 'https://example.test/protocol',
        revision: 'Pilot 1',
        province: 'Ontario',
        owner: 'Synthetic clinician',
        publishedOn: '2025-01-01',
        reviewBy: '2099-01-01',
        approvalReference: 'Synthetic fixture',
        permissionConfirmed: true,
        noPatientData: true,
        steps: [],
        requiredSources: [],
      },
      approved: true,
      confirmed: true,
    });
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO private.protocol_review_tasks(protocol_id,changes) VALUES($1,'{"12345":{}}')`,
        [protocolId],
      );
      await tx.query(
        `INSERT INTO public.note_templates(physician_id,name,plan) VALUES($1,'A','PMID: 12345'),($1,'B','12345 or PMID: 123456')`,
        [owner.userId],
      );
      await tx.query(
        `INSERT INTO public.patient_instructions(physician_id,patient_id,title,source_text,language) VALUES($1,$2,'Synthetic leaflet','https://pubmed.ncbi.nlm.nih.gov/12345/','en')`,
        [owner.userId, patientId],
      );
    });
    const result = await evidenceImpact(owner, {});
    assert.equal(result.templates.length, 1);
    assert.equal(result.handouts.length, 1);
    assert.deepEqual((await evidenceImpact(peer, {})).handouts, []);
    const course = await chartCourse(owner, { patientId });
    assert.equal(course.visits.length, 1);
    assert.equal(course.handouts.length, 1);
    await assert.rejects(chartCourse(peer, { patientId }), { status: 404 });
  });
  it('counts only the current correction and receipts above the baseline and excludes shadow billing', async () => {
    const shadow = randomUUID(),
      rejected = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,notes,status,signed_at,signed_by)
      VALUES($1,$2,$3,'Synthetic','Shadow','approved',now(),$2)`,
        [shadow, owner.userId, patientId],
      );
      for (const [id, note, model, stage, paid, corrects] of [
        [rejected, noteId, 'fee', 'rejected', 0, null],
        [randomUUID(), noteId, 'fee', 'adjusted', 1200, rejected],
        [randomUUID(), shadow, 'shadow', 'paid', 500, null],
      ] as const)
        await tx.query(
          `INSERT INTO private.visit_accounts(id,practice_id,physician_id,patient_id,note_id,kind,source_hash,record_hash,request_hash,packet,stage,revision,paid_cents,created_at)
        VALUES($1,$2,$3,$4,$5,'claim','sample','sample','sample',$6::jsonb,$7,1,$8,now()-CASE WHEN $7='rejected' THEN interval '1 day' ELSE interval '0' END)`,
          [
            id,
            practiceId,
            owner.userId,
            patientId,
            note,
            JSON.stringify({ model, amount: 2000, corrects }),
            stage,
            paid,
          ],
        );
      await tx.query(
        `INSERT INTO private.recovery_cases(practice_id,physician_id,note_id,baseline,reason) VALUES($1,$2,$3,500,'Follow-up')`,
        [practiceId, owner.userId, noteId],
      );
    });
    const row = (await weekly()).weeks[0]!;
    assert.equal(row.outstanding, 800);
    assert.equal(row.recovered, 700);
    assert.equal(row.submissions, 1);
    assert.equal(row.missing, 0);
  });
});
