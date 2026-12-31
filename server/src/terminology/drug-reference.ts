import { createPublicKey, verify } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { z } from 'zod';

const text = z.string().trim().min(1).max(4000);
const din = z.string().regex(/^\d{8}$/);
export const referenceRequest = z.object({ din }).strict();
const band = z
  .object({
    metric: z.enum(['CrCl', 'eGFR']),
    lower: z.number().nonnegative(),
    upper: z.number().positive().nullable(),
    text,
  })
  .strict();
const product = z
  .object({
    din,
    name: text,
    source: z.url({ protocol: /^https$/ }).refine((s) => !new URL(s).username && !new URL(s).password),
    contraindications: z.array(text).min(1).max(100),
    renal: z.array(band).min(1).max(100),
  })
  .strict()
  .refine((row) =>
    row.renal.every(
      (b, i, list) =>
        (b.upper === null || b.upper > b.lower) &&
        list.every(
          (a, j) =>
            i === j ||
            a.metric !== b.metric ||
            (a.upper !== null && a.upper <= b.lower) ||
            (b.upper !== null && b.upper <= a.lower),
        ),
    ),
  );
const dataset = z
  .object({
    country: z.literal('CA'),
    practiceId: z.uuid(),
    publisher: text,
    edition: text,
    license: text,
    effective: z.iso.date(),
    expires: z.iso.date(),
    products: z.array(product).min(1).max(50000),
  })
  .strict();

// A deployment pins its licensed publisher's Ed25519 public key, separate from
// the file. The detached signature covers the exact bytes, before any parsing.
export function readReference(
  raw: Buffer,
  signature: Buffer,
  key: string,
  practice: string,
  requested: string,
  today: string,
) {
  const publisherKey = createPublicKey(key);
  if (publisherKey.asymmetricKeyType !== 'ed25519' || !verify(null, raw, publisherKey, signature))
    return null;
  const result = dataset.safeParse(JSON.parse(raw.toString('utf8')));
  if (!result.success) return null;
  const { practiceId, effective, expires, publisher, edition, products } = result.data;
  if (practiceId !== practice || effective > today || expires < today) return null;
  const hits = products.filter((p) => p.din === requested);
  if (hits.length !== 1) return null;
  return { ...hits[0]!, effective, expires, publisher, edition };
}
const referenceLimit = 16_000_000;
// The size check and the read use one open handle, so a file replaced between
// them cannot bypass the limit.
async function readBounded(path: string) {
  const handle = await open(path, 'r');
  try {
    if ((await handle.stat()).size > referenceLimit) return null;
    const raw = await handle.readFile();
    return raw.length > referenceLimit ? null : raw;
  } finally {
    await handle.close();
  }
}
export async function licensedReference(practice: string, requested: string, today: string) {
  const file = process.env.CLINIC_DRUG_RULES_FILE,
    key = process.env.CLINIC_DRUG_RULES_PUBLIC_KEY_FILE;
  if (!file || !key) return null;
  try {
    const raw = await readBounded(file);
    if (!raw) return null;
    return readReference(
      raw,
      await readFile(file + '.sig'),
      await readFile(key, 'utf8'),
      practice,
      requested,
      today,
    );
  } catch {
    return null;
  }
}
