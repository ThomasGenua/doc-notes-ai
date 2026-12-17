import { z } from 'zod';
import type { Executor } from '../db.js';
import { digest, WorkflowError } from '../clinical/connected/shared.js';
import type { OhipClaimInput } from './ohip.js';
import { validateClaim } from './ohip.js';

const code = z.string().regex(/^[A-Z]\d{3}[A-Z]$/);
const diagnosis = z.string().regex(/^[A-Z0-9]{1,4}$/);
const description = z.string().trim().min(1).max(200);
const unitLimit = z.int().min(1).max(99);
const money = z.int().min(0).max(999999);
const review = z
  .object({
    phrases: z
      .array(
        z
          .string()
          .trim()
          .min(5)
          .max(100)
          .regex(/^[\p{L}\p{N}][^\r\n]*[\p{L}\p{N}]$/u),
      )
      .min(1)
      .max(10),
    withAny: z.array(code).max(50).default([]),
  })
  .strict();

const window = z
  .object({
    from: z.iso.date(),
    through: z.iso.date(),
    source: description,
    initial: z
      .object({ unit: z.enum(['months', 'days']), value: z.int().positive().max(365) })
      .strict()
      .optional(),
    resubmitDays: z.int().positive().max(365).optional(),
    codes: z
      .array(
        z
          .object({
            code,
            description,
            unitCents: money.positive().optional(),
            maxUnits: unitLimit.optional(),
            requires: z
              .array(z.enum(['diagnosis', 'referral', 'facility', 'admission', 'location']))
              .max(5)
              .default([]),
            review: review.optional(),
            excludes: z.array(code).max(200).default([]),
            requirements: z.array(description).max(20).default([]),
          })
          .strict(),
      )
      .min(1)
      .max(15000),
    diagnoses: z
      .array(z.object({ code: diagnosis, description }).strict())
      .max(15000)
      .default([]),
    rejections: z.record(z.string().regex(/^[A-Z0-9]{1,12}$/), description).default({}),
  })
  .strict();
export const scheduleSchema = z
  .array(window)
  .min(1)
  .max(40)
  .refine((rows) => {
    const ordered = [...rows].sort((a, b) => a.from.localeCompare(b.from));
    for (const period of ordered) {
      const codes = new Map(period.codes.map((c) => [c.code, c]));
      for (const fee of period.codes) {
        const base = fee.review?.withAny ?? [];
        if (
          base.some(
            (c) =>
              c === fee.code ||
              !codes.has(c) ||
              fee.excludes.includes(c) ||
              codes.get(c)?.excludes.includes(fee.code),
          ) ||
          new Set(base).size !== base.length
        )
          return false;
      }
    }
    return ordered.every(
      (r, i) =>
        r.from <= r.through &&
        (!i || ordered[i - 1]!.through < r.from) &&
        new Set(r.codes.map((c) => c.code)).size === r.codes.length &&
        new Set(r.diagnoses.map((c) => c.code)).size === r.diagnoses.length,
    );
  });
export type FeeWindow = z.output<typeof window>;
export type Book = { version: string | null; windows: FeeWindow[] };
export async function readBook(
  tx: Executor,
  physician: string,
  clinic: string,
  version: string | null = null,
): Promise<Book> {
  const row = (
    await tx.query<{ version: string; schedule: FeeWindow[] }>(
      'SELECT id::text AS version,schedule FROM private.ohip_books WHERE physician_id=$1 AND practice_id=$2 AND ($3::bigint IS NULL OR id=$3) ORDER BY id DESC LIMIT 1',
      [physician, clinic, version],
    )
  ).rows[0];
  return { version: row?.version ?? null, windows: row?.schedule ?? [] };
}
export function scheduleFor(book: Book, day: string) {
  return book.windows.find((r) => r.from <= day && r.through >= day);
}
export function bookSummary(book: Book) {
  return {
    version: book.version,
    periods: book.windows.map((w) => ({
      from: w.from,
      through: w.through,
      source: w.source,
      fees: w.codes.length,
      diagnoses: w.diagnoses.length,
    })),
  };
}
export function readImport(raw: unknown, version: string | null, practiceId: string) {
  const validated = scheduleSchema.safeParse(raw);
  if (!validated.success)
    throw new WorkflowError(
      400,
      'Check fee book dates, unique codes, descriptions, review phrases, compatible base codes and whole-cent prices. Periods cannot overlap.',
    );
  const windows = validated.data;
  return { windows, hash: digest({ windows, version, practiceId }) };
}

export const claimFields = z
  .object({
    payee: z.enum(['P', 'S']),
    referringProviderNumber: z.string().regex(/^\d{0,6}$/),
    facilityNumber: z.string().regex(/^[0-9A-Z]{0,4}$/),
    admissionDate: z.iso.date().nullable(),
    serviceLocation: z.string().regex(/^[A-Z]{0,4}$/),
    items: z
      .array(
        z
          .object({
            feeCode: z.string().regex(/^[A-Z0-9]{0,5}$/),
            diagnosticCode: z.string().regex(/^[A-Z0-9]{0,4}$/),
            feeCents: money,
            services: unitLimit,
          })
          .strict(),
      )
      .min(1)
      .max(99),
  })
  .strict();
export type ClaimFields = z.infer<typeof claimFields>;

export function checkFees(
  claim: OhipClaimInput,
  schedule: FeeWindow | undefined,
  hasBook: boolean,
  today: string,
  settled: string[] = [],
) {
  const issues = validateClaim(claim);
  const checklist: string[] = [];
  const codes = new Set(claim.items.map((i) => i.feeCode));
  if (hasBook && !schedule) issues.push('The fee book does not cover the service date.');
  if (codes.size !== claim.items.length)
    issues.push('Duplicate fee code. Review the units for this service.');
  const present = {
    referral: claim.referringProviderNumber,
    facility: claim.facilityNumber,
    admission: claim.admissionDate,
    location: claim.serviceLocation,
  };
  for (const [index, item] of claim.items.entries()) {
    const name = 'Item ' + (index + 1);
    if (item.serviceDate > today) issues.push(name + ' is in the future.');
    if (item.feeCents === 0) issues.push(name + ' needs a positive fee for fee-for-service billing.');
    if (!schedule) continue;
    const entry = schedule.codes.find((c) => c.code === item.feeCode);
    if (!entry) {
      issues.push(name + ' is absent from the effective fee book.');
      continue;
    }
    if (entry.unitCents != null && entry.unitCents * item.services !== item.feeCents)
      issues.push(name + ' total differs from the dated rate times units.');
    if (entry.maxUnits != null && item.services > entry.maxUnits)
      issues.push(name + ' exceeds the unit limit.');
    for (const key of new Set(entry.requires))
      if (!(key === 'diagnosis' ? item.diagnosticCode : present[key]))
        issues.push(name + ' requires ' + key + '.');
    if (
      item.diagnosticCode &&
      schedule.diagnoses.length &&
      !schedule.diagnoses.some((d) => d.code === item.diagnosticCode)
    )
      issues.push(name + ' diagnosis is absent from this fee book.');
    if (entry.excludes.some((other) => codes.has(other) || settled.includes(other)))
      issues.push(name + ' conflicts with another fee on the claim.');
    if (
      entry.review?.withAny.length &&
      !entry.review.withAny.some((c) => codes.has(c) || settled.includes(c))
    )
      issues.push(name + ' requires one of ' + entry.review.withAny.join(', ') + '.');
    for (const text of entry.requirements) checklist.push(entry.code + ' · ' + text);
  }
  return { issues, checklist };
}

export const outcomeLine = z
  .object({
    feeCode: code,
    status: z.enum(['paid', 'adjusted', 'rejected']),
    paidCents: money,
    reason: z
      .string()
      .trim()
      .max(12)
      .regex(/^[A-Z0-9]*$/),
  })
  .strict();
export type OutcomeLine = z.infer<typeof outcomeLine>;
// Rejected lines are corrected on a subsequent claim. Revising a payment
// cannot put one of those services back into the original settlement.
export function checkAdjustment(prior: OutcomeLine[], lines: OutcomeLine[]) {
  if (
    prior.length !== lines.length ||
    !prior.some((line) => line.status !== 'rejected') ||
    prior.some((line, i) =>
      line.status === 'rejected' ? digest(line) !== digest(lines[i]) : lines[i]?.status === 'rejected',
    )
  )
    throw new WorkflowError(422, 'Keep rejected lines unchanged. Correct them from the claim.');
  if (digest(prior) === digest(lines))
    throw new WorkflowError(422, 'Review the changed service amounts and reason codes.');
}

export function settle(items: OhipClaimInput['items'], lines: OutcomeLine[]) {
  if (
    items.length !== lines.length ||
    lines.some(
      (l, i) =>
        l.feeCode !== items[i]?.feeCode ||
        (l.status === 'paid' && l.paidCents !== items[i]!.feeCents) ||
        (l.status !== 'paid' && !l.reason) ||
        (l.status === 'rejected' && l.paidCents !== 0),
    )
  )
    throw new WorkflowError(
      422,
      'Account for each service in order. Enter the reason code for each adjustment or unpaid rejection.',
    );
  const paid = lines.reduce((n, l) => n + l.paidCents, 0);
  const rejected = items.filter((_, i) => lines[i]!.status === 'rejected');
  return { paid, rejected };
}
