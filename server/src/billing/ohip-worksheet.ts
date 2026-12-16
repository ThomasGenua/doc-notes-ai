import { z } from 'zod';
import { parse, id, digest, WorkflowError } from '../clinical/connected/shared.js';
import type { Scope } from './ohip-visit.js';
import { outcomeLine, settle, type OutcomeLine } from './ohip-schedule.js';
import type { OhipClaimInput } from './ohip.js';

const header = 'batch,claim,line,fee,billed_cents,outcome,paid_cents,reason';
const request = z.object({ batchId: id }).strict();
const upload = request.extend({
  csv: z
    .string()
    .min(1)
    .max(1024 * 1024),
  day: z.iso.date(),
  reference: z.string().trim().min(1).max(100),
  approval: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
type Claim = { name: string; position: number; note_id: string; items: OhipClaimInput['items'] };

export function template(claims: Claim[]) {
  return (
    [
      header,
      ...claims.flatMap((c) =>
        c.items.map((i, k) => [c.name, c.position, k + 1, i.feeCode, i.feeCents, '', '', ''].join(',')),
      ),
    ].join('\r\n') + '\r\n'
  );
}

// This is the app's narrow, machine-issued worksheet. Reference and report date
// are entered separately. No free-text cells, number coercion or fuzzy matching.
export function readWorksheet(csv: string, claims: Claim[]) {
  const rows = csv
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r\n|\n|\r/);
  if (rows.shift() !== header || rows.length < 1 || rows.length > 9900)
    throw new WorkflowError(422, 'Use a completed OHIP payment worksheet.');
  const results = new Map<number, Map<number, OutcomeLine>>();
  const byPosition = new Map(claims.map((c) => [String(c.position), c]));
  rows.forEach((row, index) => {
    const invalid = () =>
      new WorkflowError(422, 'Check worksheet row ' + (index + 2) + ' against the original file and report.');
    const cells = row.split(',').map((x) => x.trim().replace(/^"([^"]*)"$/, '$1'));
    const [name, position, line, feeCode, billed, status, cents, reason] = cells;
    const claim = byPosition.get(position ?? '');
    if (
      cells.length !== 8 ||
      !claim ||
      claim.name !== name ||
      !line ||
      !/^([1-9]\d?)$/.test(line) ||
      !cents ||
      !/^\d{1,6}$/.test(cents)
    )
      throw invalid();
    const k = Number(line) - 1;
    const item = claim.items[k];
    const data = outcomeLine.safeParse({ feeCode, status, paidCents: Number(cents), reason });
    const list = results.get(claim.position) ?? new Map<number, OutcomeLine>();
    if (!data.success || !item || item.feeCode !== feeCode || String(item.feeCents) !== billed || list.has(k))
      throw invalid();
    list.set(k, data.data);
    results.set(claim.position, list);
  });
  return claims
    .filter((c) => results.has(c.position))
    .map((c) => {
      const list = results.get(c.position)!;
      if (list.size !== c.items.length)
        throw new WorkflowError(
          422,
          'Complete every line for claim ' + c.position + ' or omit the entire claim.',
        );
      const lines = c.items.map((_, i) => list.get(i)!);
      const { paid } = settle(c.items, lines);
      return { claim: c, lines, paid };
    });
}

export async function worksheet(s: Scope, action: string, raw: unknown) {
  // The CSV parser and template also run offline, without server configuration.
  const { audit, conflict, getVisit } = await import('./ohip-visit.js');
  const input = action === 'worksheet' ? null : parse(upload, raw);
  const { batchId } = input ?? parse(request, raw);
  const claims = (
    await s.tx.query<Claim>(
      `SELECT b.id::text AS name,a.position,r.note_id,a.payload->'items' AS items
    FROM private.ohip_attempts a JOIN private.ohip_reviews r ON r.claim_id=a.claim_id AND r.physician_id=a.physician_id
    JOIN public.ohip_claim_batches b ON b.id=a.batch_id AND b.physician_id=a.physician_id
    JOIN public.ohip_claims c ON c.id=a.claim_id AND c.physician_id=a.physician_id AND c.batch_id=a.batch_id
    WHERE a.batch_id=$1 AND a.physician_id=$2 AND r.practice_id=$3 AND b.status='submitted' AND c.status='submitted'
    ORDER BY a.position`,
      [batchId, s.actor.userId, s.clinic],
    )
  ).rows;
  if (!claims.length) conflict();
  if (!input) {
    await audit(s, 'download', batchId);
    return { download: template(claims) };
  }
  const rows = readWorksheet(input.csv, claims);
  const entries = [];
  for (const { claim, lines, paid } of rows) {
    const v = await getVisit(s, claim.note_id);
    if (v.row?.batch_id !== batchId || v.row.status !== 'submitted') conflict();
    if (input.day > s.today || input.day < claim.items[0]!.serviceDate)
      throw new WorkflowError(422, 'Check the report date.');
    const body = {
      noteId: claim.note_id,
      stamp: v.stamp,
      day: input.day,
      reference: input.reference,
      lines,
      confirmed: true as const,
    };
    const summary = {
      position: claim.position,
      patient: v.src.p.first_name + ' ' + v.src.p.last_name,
      lines,
      paid,
      billed: claim.items.reduce((n, i) => n + i.feeCents, 0),
    };
    entries.push({ v, body, summary });
  }
  const hash = digest({ batchId, actor: s.actor.userId, entries: entries.map((e) => e.body) });
  if (!input.approval) {
    await audit(s, 'open', batchId);
    return { preview: { hash, rows: entries.map((e) => e.summary) } };
  }
  if (input.approval !== hash) conflict();
  return { entries };
}
