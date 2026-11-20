import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { z } from 'zod';

export const coverageRequest = z.object({ din: z.string().regex(/^\d{8}$/) }).strict();
type Product = [string, string, string, 'listed' | 'limited-use' | 'non-benefit', string | null];
export interface OntarioIndex { schema: number; effective: string; edition: string; products: Record<string, Product> }
const unpack = promisify(gunzip);
let pending: Promise<OntarioIndex> | undefined;
export async function loadOntarioIndex() {
  return pending ??= readFile(new URL('../../assets/ontario-formulary.json.gz', import.meta.url))
    .then(b => unpack(b, {maxOutputLength: 12_000_000})).then(b => {
      const index: OntarioIndex = JSON.parse(b.toString('utf8'));
      if (index.schema !== 1 || !index.products || !/^\d{4}-\d{2}-\d{2}$/.test(index.effective)) throw Error('Invalid Ontario release');
      return index;
    }).catch(err => { pending = undefined; throw err; });
}

export function ontarioListing(din: string, index: OntarioIndex, now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year:'numeric', month:'2-digit', day:'2-digit' }).format(now);
  const age = (Date.parse(today) - Date.parse(index.effective)) / 86_400_000;
  const base = { din, effective: index.effective };
  if (!Number.isFinite(age) || age < 0 || age > 45) return { ...base, status: 'outdated' };
  const product = index.products[din];
  if (!product) return {...base, status:'not-found'};
  const [name, strength, form, status, group] = product;
  return {...base, status, name, strength, form, criteriaGroup: status === 'limited-use' ? group : null};
}
