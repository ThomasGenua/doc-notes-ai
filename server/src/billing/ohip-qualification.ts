import { z } from 'zod';
import { createHash } from 'node:crypto';
import { digest } from '../clinical/connected/shared.js';
import { buildBatchFile } from './ohip.js';
import { scheduleSchema } from './ohip-schedule.js';

// Strict shape keeps a misspelt optional field from being silently omitted.
// The production writer performs the actual field and layout validation.
const fixture = z
  .object({
    synthetic: z.literal(true),
    batch: z
      .object({
        providerNumber: z.string(),
        groupNumber: z.string(),
        specialtyCode: z.string(),
        mohOfficeCode: z.string(),
        batchDate: z.string(),
        batchSequence: z.int(),
      })
      .strict(),
    claims: z
      .array(
        z
          .object({
            healthNumber: z.string(),
            versionCode: z.string(),
            patientDob: z.string(),
            paymentProgram: z.literal('HCP'),
            payee: z.enum(['P', 'S']),
            referringProviderNumber: z.string().optional(),
            facilityNumber: z.string().optional(),
            serviceLocation: z.string().optional(),
            admissionDate: z.string().nullable().optional(),
            items: z
              .array(
                z
                  .object({
                    feeCode: z.string(),
                    services: z.int(),
                    feeCents: z.int(),
                    diagnosticCode: z.string().optional(),
                    serviceDate: z.string(),
                  })
                  .strict(),
              )
              .min(1)
              .max(99),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

function sha(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

// Do not decode the expected file. Encoding, trailing spaces, line endings
// and the final record terminator all affect conformance.
export function compareBatch(raw: unknown, expected: Buffer) {
  const { batch, claims } = fixture.parse(raw);
  const actual = Buffer.from(buildBatchFile(batch, claims), 'utf8');
  let offset = 0;
  while (offset < Math.min(actual.length, expected.length) && actual[offset] === expected[offset]) offset++;
  const matches = actual.length === expected.length && offset === actual.length;
  return {
    matches,
    firstDifferentByte: matches ? null : offset + 1,
    generated: { bytes: actual.length, sha256: sha(actual) },
    expected: { bytes: expected.length, sha256: sha(expected) },
  };
}

export function compareBook(raw: unknown, expected?: string) {
  const windows = scheduleSchema.parse(raw);
  const checksum = digest(windows);
  if (expected !== undefined && !/^[a-f0-9]{64}$/.test(expected)) throw Error('Invalid checksum');
  return {
    matches: expected === undefined ? null : checksum === expected,
    checksum,
    periods: windows.length,
  };
}
