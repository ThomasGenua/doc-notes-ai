import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, after, it, describe, type TestContext } from 'node:test';
import { reserveMockPubMed } from './mock-pubmed-fixture.js';
import { comparisonText } from './research-comparison-model.js';

describe('saved PubMed appraisal reviews', { skip: !process.env.DATABASE_URL }, () => {
  let db: typeof import('../../db.js'),
    library: typeof import('./workbench-library.js'),
    research: typeof import('./research.js');
  const owner = { userId: randomUUID(), email: randomUUID() + '@test.invalid' };
  const peer = { userId: randomUUID(), email: randomUUID() + '@test.invalid' };
  const medline =
    'PMID- 12345\nTI  - Test title\nAB  - The original synthetic sentence. Second sentence here.\n';
  const quote = 'original synthetic sentence';
  const other = 'PMID- 789\nTI  - Other publication\nAB  - No clinical claims are made.\n';
  let today: string, next: string;
  before(async () => {
    db = await import('../../db.js');
    library = await import('./workbench-library.js');
    research = await import('./research.js');
    await db.withoutActor(async (tx) => {
      for (const a of [owner, peer])
        await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [
          a.userId,
          a.email,
        ]);
      const r = (
        await tx.query(
          'SELECT public.clinic_today()::text AS today,(public.clinic_today()+8)::text AS future',
        )
      ).rows[0]!;
      today = r.today;
      next = r.future;
    });
  });
  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM public.users WHERE id=ANY($1)', [[owner.userId, peer.userId]]);
    });
    await db?.pool.end();
    await db?.adminPool.end();
  });
  async function provider(t: TestContext, run: () => string | Promise<string>) {
    await reserveMockPubMed(t, db.pool);
    const calls: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: URL | string | Request, options?: RequestInit) => {
      const url = new URL(String(input));
      assert.equal(url.origin, 'https://eutils.ncbi.nlm.nih.gov');
      assert.equal(url.pathname, '/entrez/eutils/efetch.fcgi');
      assert.equal(options?.body, undefined);
      assert.doesNotMatch(String(url), /private|appraisal|reviewer/i);
      calls.push(url.searchParams.get('id')!);
      return new Response(await run());
    });
    return calls;
  }
  async function save(
    data = medline,
    options: { extra?: boolean; approved?: boolean; finding?: string; cell?: string } = {},
  ) {
    const source = research.parseMedline(data, ['12345'])[0]!;
    const sources = options.extra ? [source, ...research.parseMedline(other, ['789'])] : [source];
    const study = options.cell
      ? [
          {
            pmid: source.pmid,
            url: source.url,
            title: source.title,
            hash: source.hash,
            cells: { outcomes: { value: 'Example result', quote: options.cell } },
          },
        ]
      : [];
    const id = randomUUID();
    const content = {
      body: [
        'Research appraisal — clinician-reviewed, abstract-only; not a treatment recommendation',
        ...sources.map((s) => `${s.url}\nSnapshot: ${s.hash}`),
        `PMID 12345\nSupporting excerpt: ${options.finding ?? quote}\nClinician-reviewed interpretation: Private appraisal`,
        comparisonText(study),
      ].join('\n\n'),
      sourceUrl: source.url,
      revision: 'PubMed abstract appraisal',
      owner: 'Reviewer',
      province: 'ON',
      publishedOn: today,
      reviewBy: today,
      approvalReference: options.approved ? 'Synthetic reference' : '',
      permissionConfirmed: true,
      noPatientData: true,
      steps: [],
      requiredSources: [],
      ...(study.length ? { studyComparison: study } : {}),
    };
    const body = {
      id,
      kind: 'evidence',
      familyId: id,
      previousVersion: 0,
      name: 'Private appraisal',
      content,
      practiceId: null,
      approved: !!options.approved,
      confirmed: true,
    };
    const saved = (await library.workbenchLibraryAction(owner, 'save', body)) as { hash: string };
    return { target: { libraryId: id, libraryHash: saved.hash }, body };
  }
  type Ref = Awaited<ReturnType<typeof save>>['target'];
  const check = (...appraisals: Ref[]) =>
    research.researchAction(owner, 'check-appraisals', { appraisals, confirmed: true }) as Promise<{
      appraisals: {
        clear: boolean;
        canRenew: boolean;
        items: { changed: boolean; notices: string[]; excerpts: { quote: string; status: string }[] }[];
      }[];
    }>;
  const renewal = (t: Ref) => ({
    ...t,
    id: randomUUID(),
    note: 'Original checked by reviewer',
    noPatientData: true,
    confirmed: true,
    reviewBy: next,
  });
  const renew = (input: unknown) => research.researchAction(owner, 'renew-appraisal', input);
  it('authorizes every ID locally, combines overlapping citations once, and attributes changes to each version', async (t) => {
    const calls = await provider(t, () => other + medline);
    const a = await save(medline, { extra: true }),
      b = await save(medline.replace('original', 'old')),
      c = await save(medline, { cell: 'Second sentence here.' });
    await assert.rejects(check(a.target, a.target), { status: 400 });
    await assert.rejects(check(a.target, { ...b.target, libraryHash: '0'.repeat(64) }), { status: 404 });
    await assert.rejects(
      research.researchAction(peer, 'check-appraisals', { appraisals: [a.target], confirmed: true }),
      { status: 404 },
    );
    await assert.rejects(
      research.researchAction(owner, 'check-appraisals', { appraisals: [a.target], confirmed: false }),
      { status: 400 },
    );
    await assert.rejects(
      research.researchAction(owner, 'check-appraisals', {
        appraisals: [a.target],
        confirmed: true,
        pmids: ['1'],
      }),
      { status: 400 },
    );
    assert.equal(calls.length, 0);
    const r = await check(a.target, b.target, c.target);
    assert.deepEqual(calls, ['12345,789']);
    assert.deepEqual(
      r.appraisals.map((a) => a.canRenew),
      [true, false, true],
    );
    assert.deepEqual(
      r.appraisals[1]!.items.map((i) => i.changed),
      [true],
    );
    assert.deepEqual(
      r.appraisals[2]!.items[0]!.excerpts.map((e) => [e.quote, e.status]),
      [
        [quote, 'matched'],
        ['Second sentence here.', 'matched'],
      ],
    );
    assert.doesNotMatch(JSON.stringify(r), /Private appraisal/);
  });
  it('withholds renewal for absent and repeated quotations, changed publication types, missing abstracts or missing records', async (t) => {
    let current = medline;
    await provider(t, () => current);
    const missing = await save(medline, { cell: 'Invented quotation' });
    const repeated = await save(medline, { finding: 'sentence' });
    const r = await check(missing.target, repeated.target);
    assert.deepEqual(
      r.appraisals.map((s) => s.clear),
      [false, false],
    );
    assert.equal(r.appraisals[0]!.items[0]!.excerpts[1]!.status, 'missing');
    assert.equal(r.appraisals[1]!.items[0]!.excerpts[0]!.status, 'ambiguous');
    await assert.rejects(renew(renewal(missing.target)), { status: 409 });
    for (const notice of [
      'PT  - Retracted Publication',
      'CRI - Synthetic correction',
      'ECF - Expression of concern',
    ]) {
      current = medline + notice + '\n';
      const flagged = await save(current);
      const checked = (await check(flagged.target)).appraisals[0]!;
      assert.equal(checked.clear, false);
      assert.equal(checked.items[0]!.notices.length, 1);
      await assert.rejects(renew(renewal(flagged.target)), { status: 409 });
    }
    current = medline.split('AB  -')[0]!;
    const noAbstract = await save(current);
    assert.equal((await check(noAbstract.target)).appraisals[0]!.canRenew, false);
    const two = await save(medline, { extra: true });
    await assert.rejects(check(two.target), { status: 502 });
  });
  it('rechecks on save, preserves the old snapshot, creates one private version and scopes history and retries', async (t) => {
    let current = medline;
    const calls = await provider(t, () => current);
    const a = await save(),
      approved = await save(medline, { approved: true });
    const input = renewal(a.target);
    await assert.rejects(renew(renewal(approved.target)), { status: 409 });
    await assert.rejects(renew({ ...input, noPatientData: false }), { status: 400 });
    await assert.rejects(renew({ ...input, reviewBy: today }), { status: 400 });
    await assert.rejects(renew({ ...input, approved: true }), { status: 400 });
    await assert.rejects(research.researchAction(peer, 'renew-appraisal', input), { status: 404 });
    assert.equal(calls.length, 0);
    const r = await check(a.target, approved.target);
    assert.deepEqual(
      r.appraisals.map((s) => s.canRenew),
      [true, false],
    );
    current = medline + 'EIN - Notice since last check\n';
    await assert.rejects(renew(input), { status: 409 });
    current = medline;
    const saved = await renew(input);
    assert.deepEqual(saved, { id: input.id, version: 2, reviewBy: next });
    assert.deepEqual(await renew(input), saved);
    await assert.rejects(renew({ ...input, note: 'Different review note' }), { status: 409 });
    await assert.rejects(check(a.target), { status: 404 });
    assert.equal(calls.length, 3);
    const rows = (
      await db.withActor(owner, (tx) =>
        tx.query('SELECT * FROM public.workbench_library WHERE family_id=$1 ORDER BY version', [
          a.target.libraryId,
        ]),
      )
    ).rows;
    assert.equal(rows.length, 2);
    assert.equal(rows[0].hash, a.target.libraryHash);
    assert.equal(rows[0].content.reviewBy, today);
    assert.equal(rows[1].content.body, rows[0].content.body);
    assert.equal(rows[1].practice_id, null);
    assert.equal(rows[1].approved, false);
    assert.equal(rows[1].content.reviewBy, next);
    assert.equal(rows[1].content.pubmedReview.note, input.note);
    assert.equal(rows[1].content.pubmedReview.reviewedOn, today);
    const head = { libraryId: input.id, libraryHash: rows[1].hash };
    const past = (await research.researchAction(owner, 'review-history', head)) as {
      items: { version: number }[];
    };
    assert.deepEqual(
      past.items.map((r) => r.version),
      [2, 1],
    );
    assert.doesNotMatch(JSON.stringify(past), /original synthetic sentence|Private appraisal/);
    await assert.rejects(research.researchAction(peer, 'review-history', head), { status: 404 });
    await assert.rejects(
      library.workbenchLibraryAction(owner, 'save', {
        ...a.body,
        id: randomUUID(),
        previousVersion: 2,
        content: rows[1].content,
      }),
      { status: 400 },
    );
    const logs = (
      await db.adminPool.query(
        "SELECT new_values FROM public.audit_logs WHERE table_name='workbench_library' AND record_id=$1",
        [input.id],
      )
    ).rows;
    assert.equal(logs.length, 1);
    assert.doesNotMatch(JSON.stringify(logs), /Original checked by reviewer|Private appraisal/);
  });
  it('rejects a superseded version during renewal and a withdrawal during a batch lookup', async (t) => {
    const a = await save(),
      b = await save();
    let first = true;
    await provider(t, async () => {
      if (first)
        await library.workbenchLibraryAction(owner, 'save', {
          ...a.body,
          id: randomUUID(),
          previousVersion: 1,
          name: 'Newer version',
        });
      else
        await library.workbenchLibraryAction(owner, 'withdraw', { id: b.target.libraryId, confirmed: true });
      first = false;
      return medline;
    });
    await assert.rejects(renew(renewal(a.target)), { status: 404 });
    await assert.rejects(check(b.target), { status: 404 });
  });
  it('prevents a matching but retracted abstract from reaching the brief model', async (t) => {
    const { config } = await import('../../config.js');
    const before = config.AI_RESEARCH_BRIEFS_ENABLED,
      prior = process.env.DEEPSEEK_API_KEY;
    config.AI_RESEARCH_BRIEFS_ENABLED = true;
    process.env.DEEPSEEK_API_KEY = 'synthetic-local-only';
    const record = medline + 'PT  - Retracted Publication\n';
    const calls = await provider(t, () => record);
    try {
      const source = research.parseMedline(record, ['12345'])[0]!;
      await assert.rejects(
        research.researchAction(owner, 'synthesize', {
          query: 'Test trial',
          ids: ['12345'],
          hashes: { '12345': source.hash },
          confirmed: true,
        }),
        { status: 409 },
      );
      assert.deepEqual(calls, ['12345']);
    } finally {
      config.AI_RESEARCH_BRIEFS_ENABLED = before;
      if (prior === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = prior;
    }
  });
});
