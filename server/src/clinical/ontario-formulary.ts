import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { z } from 'zod';

export const coverageRequest = z.object({ din: z.string().regex(/^\d{8}$/) }).strict();
type Product = [string, string, string, 'listed' | 'limited-use' | 'non-benefit', string | null];
export interface OntarioIndex { schema: number; effective: string; edition: string; products: Record<string, Product> }
const unpack = promisify(gunzip);
const ontarioCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone:'America/Toronto', calendar:'gregory', numberingSystem:'latn',
  year:'numeric', month:'2-digit', day:'2-digit',
});
let pending: Promise<OntarioIndex> | undefined;
export async function loadOntarioIndex() {
  return pending ??= readFile(new URL('../../assets/ontario-formulary.json.gz', import.meta.url))
    .then(b => unpack(b, {maxOutputLength: 12_000_000})).then(b => {
      const index: OntarioIndex = JSON.parse(b.toString('utf8'));
      if (index.schema !== 1 || !index.products || !/^\d{4}-\d{2}-\d{2}$/.test(index.effective)) throw Error('Invalid Ontario release');
      return index;
    }).catch(err => { pending = undefined; throw err; });
}

/**
 * Whole Ontario calendar days from a release's `effective` date to the Ontario
 * day containing `now`. NaN when `effective` is not a usable date, so callers
 * fail closed rather than treating a malformed release as fresh.
 */
export function snapshotAgeDays(effective: string, now = new Date()) {
  const start = Date.parse(effective + 'T00:00:00Z');
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0,10) !== effective) return NaN;
  // Compare Ontario calendar days, never a display string or the server's local midnight.
  const parts = Object.fromEntries(ontarioCalendar.formatToParts(now).map(p => [p.type,p.value]));
  const dayStart = Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day));
  return (dayStart - start) / 86_400_000;
}

export const MAX_SNAPSHOT_AGE = 45;
export function snapshotNotice(effective: string, now = new Date()) {
  const age = snapshotAgeDays(effective, now);
  const state = !Number.isFinite(age) || age < 0 || age > MAX_SNAPSHOT_AGE ? 'unavailable' as const :
    age >= 35 ? 'refresh' as const : 'current' as const;
  return {state, effective, lastUsable: Number.isFinite(age)
    ? new Date(Date.parse(effective+'T00:00:00Z') + MAX_SNAPSHOT_AGE * 86400000).toISOString().slice(0,10) : null};
}

export function ontarioListing(din: string, index: OntarioIndex, now = new Date()) {
  const age = snapshotAgeDays(index.effective, now);
  const base = { din, effective: index.effective };
  if (!Number.isFinite(age) || age < 0 || age > MAX_SNAPSHOT_AGE) return { ...base, status: 'outdated' };
  const product = index.products[din];
  if (!product) return {...base, status:'not-found'};
  const [name, strength, form, status, group] = product;
  return {...base, status, name, strength, form, criteriaGroup: status === 'limited-use' ? group : null};
}
