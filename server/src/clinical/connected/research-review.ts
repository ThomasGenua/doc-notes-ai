import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { digest, id, parse, WorkflowError, writing, type Tx } from './shared.js';
import type { ResearchSource } from './research.js';
import { publicationNotices } from './research-notices.js';
import { libraryContent } from './workbench-model.js';

const target = z.object({ libraryId: id, libraryHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const single = target.extend({ confirmed: z.literal(true) });
const selection = z
  .object({
    appraisals: z
      .array(target)
      .min(1)
      .max(5)
      .refine((rows) => new Set(rows.map((r) => r.libraryId)).size === rows.length),
    confirmed: z.literal(true),
  })
  .strict();
const renewal = single.extend({
  id,
  reviewBy: z.iso.date(),
  note: z.string().trim().min(1).max(1000),
  noPatientData: z.literal(true),
});
const history = target.extend({ before: z.int().positive().optional() });
type Target = z.infer<typeof target>;
type Renewal = z.infer<typeof renewal>;
type Content = z.infer<typeof libraryContent> & {
  pubmedReview?: { previousId: string; reviewedOn: string; note: string };
};
type Entry = {
  id: string;
  family_id: string;
  version: number;
  name: string;
  hash: string;
  practice_id: string | null;
  approved: boolean;
  content: Content;
  today: string;
};
type FetchRecords = (pmids: string[]) => Promise<ResearchSource[]>;

/** Accept only canonical reference blocks produced by the saved appraisal, including legacy snapshots. */
export function savedResearchReferences(body: string) {
  const rows = [
    ...body.matchAll(
      /^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/([1-9][0-9]{0,8})\/\r?\nSnapshot: ([a-f0-9]{64})\r?$/gm,
    ),
  ].map((m) => ({ pmid: m[1]!, hash: m[2]! }));
  if (!rows.length || rows.length > 5 || new Set(rows.map((r) => r.pmid)).size !== rows.length)
    throw new WorkflowError(
      400,
      'This appraisal has no unambiguous saved PubMed reference set. Open its original sources for manual review.',
    );
  return rows;
}

function references(entry: Entry) {
  if (entry.content.canadianReference)
    throw new WorkflowError(
      400,
      'Clinician-entered Canada.ca references require manual review of the original source. No automated recheck is available.',
    );
  return savedResearchReferences(entry.content.body);
}

function checkExcerpt(quote: string, abstract: string) {
  const at = abstract.indexOf(quote);
  if (at < 0 || !quote.trim()) return { quote, status: 'missing' as const };
  if (at !== abstract.lastIndexOf(quote)) return { quote, status: 'ambiguous' as const };
  const end = at + quote.length;
  return {
    quote,
    status: 'matched' as const,
    before: abstract.slice(Math.max(0, at - 100), at),
    after: abstract.slice(end, end + 100),
  };
}

function compare(entry: Entry, records: ResearchSource[]) {
  const refs = references(entry);
  const quotes = new Map(refs.map((r) => [r.pmid, new Set<string>()]));
  const body = entry.content.body.replace(/\r\n/g, '\n');
  // Legacy reviewed findings are embedded in the saved worksheet. Never infer
  // a PMID from nearby prose or treat a partial excerpt as verified.
  const findings = [
    ...body.matchAll(
      /^PMID ([1-9][0-9]{0,8})\nSupporting excerpt: ([\s\S]{1,240}?)\nClinician-reviewed interpretation: /gm,
    ),
  ];
  let consistent =
    findings.length === (body.match(/^Supporting excerpt:/gm) ?? []).length &&
    findings.length === (body.match(/^Clinician-reviewed interpretation:/gm) ?? []).length &&
    refs.length === (body.match(/^Snapshot:/gm) ?? []).length;
  for (const m of findings) {
    const group = quotes.get(m[1]!);
    if (!group) consistent = false;
    else group.add(m[2]!);
  }
  const study = entry.content.studyComparison ?? [];
  if (study.length && study.length !== refs.length) consistent = false;
  const cells = study.reduce((sum, row) => sum + Object.keys(row.cells).length, 0);
  if (cells !== (body.match(/^Supporting abstract excerpt:/gm) ?? []).length) consistent = false;
  for (const row of study) {
    const group = quotes.get(row.pmid);
    if (!group || !refs.some((r) => r.pmid === row.pmid && r.hash === row.hash)) consistent = false;
    else for (const cell of Object.values(row.cells)) group.add(cell.quote);
  }
  const items = refs.map((ref) => {
    const s = records.find((r) => r.pmid === ref.pmid);
    if (!s) throw new WorkflowError(502, 'Incomplete PubMed response.');
    const excerpts = [...quotes.get(ref.pmid)!].map((q) => checkExcerpt(q, s.abstract));
    return {
      pmid: s.pmid,
      title: s.title,
      url: s.url,
      date: s.date,
      notices: publicationNotices(s),
      previousHash: ref.hash,
      currentHash: s.hash,
      changed: ref.hash !== s.hash,
      hasAbstract: Boolean(s.abstract.trim()),
      excerpts,
    };
  });
  const clear =
    consistent &&
    items.every(
      (i) =>
        !i.changed && i.hasAbstract && !i.notices.length && i.excerpts.every((q) => q.status === 'matched'),
    );
  const canRenew = clear && privateSnapshot(entry) && entry.content.sourceUrl === items[0]!.url;
  return { libraryId: entry.id, libraryHash: entry.hash, consistent, clear, canRenew, items };
}

function privateSnapshot(entry: Entry) {
  return (
    !entry.practice_id &&
    !entry.approved &&
    entry.content.revision === 'PubMed abstract appraisal' &&
    !entry.content.canadianReference &&
    entry.content.noPatientData === true &&
    entry.content.permissionConfirmed === true
  );
}

// Bulk reads are all-or-nothing both before and after the external request.
// The original single-version reader can inspect older snapshots as before.
async function load(tx: Tx, actor: Actor, targets: Target[], latest: boolean): Promise<Entry[]> {
  const { rows } = await tx.query<Entry>(
    `SELECT l.id,l.family_id,l.version,l.name,l.hash,l.practice_id,l.approved,l.content,
    public.clinic_today()::text AS today FROM public.workbench_library l
    WHERE l.physician_id=$1 AND l.id=ANY($2::uuid[]) AND l.kind='evidence' AND NOT l.withdrawn
    AND (NOT $3::boolean OR NOT EXISTS(SELECT FROM public.workbench_library newer WHERE newer.physician_id=$1
      AND newer.family_id=l.family_id AND newer.version>l.version)) FOR SHARE`,
    [actor.userId, targets.map((t) => t.libraryId), latest],
  );
  return targets.map((t) => {
    const snapshot = rows.find((r) => r.id === t.libraryId && r.hash === t.libraryHash);
    if (!snapshot)
      throw new WorkflowError(404, 'Owned evidence version is unavailable. Reload the review inbox.');
    return snapshot;
  });
}

async function readHistory(actor: Actor, raw: unknown) {
  const b = parse(history, raw);
  return withActor(actor, async (tx) => {
    const [head] = await load(tx, actor, [b], true);
    if (!privateSnapshot(head!)) throw new WorkflowError(409, 'Select a private PubMed appraisal.');
    const { rows } = await tx.query(
      `SELECT version,content->>'reviewBy' AS "reviewBy",content->'pubmedReview' AS review
      FROM public.workbench_library WHERE physician_id=$1 AND family_id=$2 AND kind='evidence'
      AND NOT approved AND practice_id IS NULL AND NOT withdrawn AND content->>'revision'='PubMed abstract appraisal'
      AND version<=$3 AND ($4::int IS NULL OR version<$4)
      ORDER BY version DESC LIMIT 11`,
      [actor.userId, head!.family_id, head!.version, b.before ?? null],
    );
    return { items: rows.slice(0, 10), next: rows.length > 10 ? rows[9]!.version : null };
  });
}

async function retry(tx: Tx, actor: Actor, input: Renewal) {
  const row = (
    await tx.query<{ id: string; version: number; content: Content; withdrawn: boolean }>(
      `SELECT id,version,content,withdrawn FROM public.workbench_library
    WHERE physician_id=$1 AND id=$2 AND kind='evidence'`,
      [actor.userId, input.id],
    )
  ).rows[0];
  if (!row) return null;
  const review = row.content.pubmedReview;
  if (
    !row.withdrawn &&
    review?.previousId === input.libraryId &&
    review.note === input.note &&
    row.content.reviewBy === input.reviewBy
  )
    return { id: row.id, version: row.version, reviewBy: input.reviewBy };
  throw new WorkflowError(409, 'This request ID already names a different review.');
}

async function renew(actor: Actor, raw: unknown, fetchRecords: FetchRecords) {
  const input = parse(renewal, raw);
  const { original, saved } = await withActor(actor, async (tx) => {
    const [entry] = await load(tx, actor, [input], false);
    if (!privateSnapshot(entry!)) throw new WorkflowError(409, 'Select a private PubMed appraisal.');
    const saved = await retry(tx, actor, input);
    if (!saved) await load(tx, actor, [input], true);
    return { original: entry!, saved };
  });
  if (saved) return saved;
  if (input.reviewBy <= original.today) throw new WorkflowError(400, 'Choose a future review date.');
  const records = await fetchRecords(references(original).map((r) => r.pmid));
  return withActor(actor, async (tx) => {
    // Serialize with the regular library editor. Never hold a family lock across network I/O.
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `workbench-library:${actor.userId}:${original.family_id}`,
    ]);
    const same = await retry(tx, actor, input);
    if (same) return same;
    const entry = (await load(tx, actor, [input], true))[0]!;
    if (input.reviewBy <= entry.today || !compare(entry, records).canRenew)
      throw new WorkflowError(
        409,
        'The saved evidence needs another review. Reload the inbox and check its sources.',
      );
    const fields = { ...entry.content };
    delete fields.pubmedReview;
    const content: Content = {
      ...parse(libraryContent, { ...fields, reviewBy: input.reviewBy, approvalReference: '' }),
      pubmedReview: { previousId: entry.id, reviewedOn: entry.today, note: input.note },
    };
    const version = entry.version + 1;
    const hash = digest({
      id: input.id,
      familyId: entry.family_id,
      version,
      name: entry.name,
      content,
      kind: 'evidence',
      approved: false,
      practiceId: null,
    });
    await writing(tx);
    await tx.query(
      `INSERT INTO public.workbench_library(id,physician_id,family_id,version,kind,name,content,hash,approved)
      VALUES($1,$2,$3,$4,'evidence',$5,$6::jsonb,$7,false)`,
      [input.id, actor.userId, entry.family_id, version, entry.name, JSON.stringify(content), hash],
    );
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values)
      VALUES($1,$1,'update','workbench_library',$2,$3::jsonb)`,
      [
        actor.userId,
        input.id,
        JSON.stringify({ operation: 'renew-appraisal', previousId: entry.id, version }),
      ],
    );
    return { id: input.id, version, reviewBy: input.reviewBy };
  });
}

export async function reviewResearch(actor: Actor, action: string, raw: unknown, fetchRecords: FetchRecords) {
  if (action === 'review-history') return readHistory(actor, raw);
  if (action === 'renew-appraisal') return renew(actor, raw, fetchRecords);
  const one = action === 'recheck';
  const targets = one ? [parse(single, raw)] : parse(selection, raw).appraisals;
  const read = () => withActor(actor, (tx) => load(tx, actor, targets, !one));
  const entries = await read();
  const ids = [...new Set(entries.flatMap((e) => references(e).map((r) => r.pmid)))];
  const records = await fetchRecords(ids);
  const current = await read();
  const appraisals = current.map((e) => compare(e, records));
  const checkedAt = new Date().toISOString();
  return one
    ? { checkedAt, items: appraisals[0]!.items }
    : { checkedAt, today: current[0]!.today, appraisals };
}
