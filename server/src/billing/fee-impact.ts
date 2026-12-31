import { z } from 'zod';
import { digest, id, parse } from '../clinical/connected/shared.js';
import { bookComparison, proposedBook } from './ohip-books.js';
import { evidenceIndex } from './ohip-evidence.js';
import { scheduleFor, type FeeWindow } from './ohip-schedule.js';
import { feesElsewhere } from './ohip-suggestions.js';
import { conflict, type Scope } from './ohip-visit.js';
import { decisionStamp, eligibleNotes } from './service-opportunities.js';

const batch = bookComparison.extend({
  noteIds: z
    .array(id)
    .min(1)
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length),
  confirmed: z.literal(true),
});
const one = bookComparison.extend({
  noteId: id,
  snapshot: z.string().regex(/^[0-9a-f]{64}$/),
  confirmed: z.literal(true),
});
type Note = Awaited<ReturnType<typeof eligibleNotes>>['rows'][number];
type Matcher = ReturnType<typeof evidenceIndex>;
type Match = ReturnType<Matcher>[number];

function differences(before: Match[], after: Match[], dismissed: Set<string>) {
  const current = new Map(before.map((m) => [m.code, m]));
  const proposed = new Map(after.map((m) => [m.code, m]));
  return [...new Set([...current.keys(), ...proposed.keys()])].sort().flatMap((code) => {
    const a = current.get(code),
      b = proposed.get(code);
    const review = dismissed.has(code);
    // A replacement book invalidates prior dismissal fingerprints. Show the
    // resulting re-review independently of brand new matching codes.
    if (a && b && !review && digest(a) === digest(b)) return [];
    const kind = !a ? 'added' : !b ? 'removed' : review ? 'recheck' : 'changed';
    return [{ code, kind, current: a ?? null, proposed: b ?? null }];
  });
}

export async function feeImpact(s: Scope, action: 'fee-impact' | 'impact-evidence', raw: unknown) {
  const b = action === 'fee-impact' ? parse(batch, raw) : parse(one, raw);
  const next = await proposedBook(s, b);
  const ids = 'noteIds' in b ? b.noteIds : [b.noteId];
  const notes = (await eligibleNotes(s, ids)).rows.filter((n) => n.day <= s.today);
  // Never serialize note content into the same-day billing lookup.
  const used = await feesElsewhere(
    s.tx,
    s.actor.userId,
    notes.map(({ note, patient, day }) => ({ note, patient, day })),
  );
  const indexes = new Map<FeeWindow, Matcher>();
  const matches = (w: FeeWindow | undefined, n: Note, elsewhere: string[]) => {
    if (!w) return [];
    let find = indexes.get(w);
    if (!find) {
      find = evidenceIndex(w, true);
      indexes.set(w, find);
    }
    return find(n.content, n.selected, elsewhere);
  };
  let capped = 0,
    uncovered = 0;
  const items = [];
  const readings = [];
  for (const n of notes) {
    const elsewhere = [...new Set(used.get(n.id))].sort();
    const old = scheduleFor(s.book, n.day),
      proposed = scheduleFor(next, n.day);
    const before = matches(old, n, elsewhere),
      after = matches(proposed, n, elsewhere);
    if (!proposed) uncovered++;
    // An incomplete match list could falsely report that a service vanished.
    if (before.length >= 20 || after.length >= 20) {
      capped++;
      continue;
    }
    const stamp = decisionStamp(s, n, n.content, elsewhere);
    const dismissed = new Set(
      n.prior.filter((d) => d.hash === stamp && d.decision !== 'restore').map((d) => d.code),
    );
    const changes = differences(before, after, dismissed);
    if (!changes.length) continue;
    const snapshot = digest([s.actor.userId, stamp, b.proposal.checksum, n.prior, changes]);
    const identity = { noteId: n.id, patientId: n.patient, day: n.day, snapshot };
    items.push({ ...identity, changes: changes.map(({ code, kind }) => ({ code, kind })) });
    if ('noteId' in b && snapshot === b.snapshot)
      readings.push({
        ...identity,
        changes,
        current: old?.source ?? null,
        proposed: proposed?.source ?? null,
      });
  }
  if ('noteId' in b && !readings.length) conflict();
  if (notes.length)
    await s.tx.query(
      `INSERT INTO public.audit_logs (physician_id,actor_id,patient_id,record_id,table_name,action,new_values)
    SELECT $1,$1,p,n,'ohip_fee_impact','view',jsonb_build_object('event',$4::text)
    FROM unnest($2::uuid[],$3::uuid[]) AS rows(p,n)`,
      [s.actor.userId, notes.map((n) => n.patient), notes.map((n) => n.id), action],
    );
  if ('noteId' in b) return readings[0];
  return {
    checked: notes.length,
    omitted: ids.length - notes.length,
    capped,
    uncovered,
    items: items.sort((a, b) => a.day.localeCompare(b.day) || a.noteId.localeCompare(b.noteId)),
  };
}
