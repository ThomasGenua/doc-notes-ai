/**
 * The ministry's answer to an MC EDT batch: the batch edit report and the
 * remittance advice, parsed into lines this system can reconcile.
 *
 * WHAT IS AND IS NOT TRUE HERE
 *
 * The claims file in ohip.ts is built from the ministry's published v03 record
 * shapes. Its answer has no sample file in this repository, and this module
 * deliberately does not pretend otherwise: it reads a clearly-labelled
 * synthetic JSON document (`gptdoc.synthetic-remittance.v1`), not a fixed-width
 * MC EDT report. The interfaces, storage, matching and screen are real; the
 * byte layout is not. docs/reference/ohip-remittance-format.md records that
 * distinction and what a real sample still has to settle.
 *
 * Both parsers are pure: no clock, no locale formatting, no filesystem. A
 * document whose format header is not the documented one is rejected, not
 * guessed at. A malformed row is a warning and is skipped, because the rest of
 * a month's remittance is still worth importing.
 */

/** The only document format this reader accepts today. */
export const SYNTHETIC_REMITTANCE_FORMAT = 'gptdoc.synthetic-remittance.v1';

export interface RemittanceLine {
  /** Original one-based line or error index. Skipped records leave gaps. */
  sourcePosition?: number;
  claimId?: string;
  healthNumber: string;
  serviceDate: string;
  feeCode: string;
  submittedCents: number;
  paidCents: number;
  adjustmentCents: number;
  rejectionCode?: string;
  rejectionText?: string;
}

export interface ParsedRemittance {
  kind: 'ra';
  /** YYYYMM the remittance covers. */
  period: string;
  lines: RemittanceLine[];
  warnings: string[];
}

export interface BatchEditError {
  rejectionCode: string;
  rejectionText?: string;
}

export interface ParsedBatchEdit {
  kind: 'batch_edit';
  period: string;
  /**
   * The same money-shaped lines as an RA, so storage and matching have one
   * path. A batch edit carries no paid amount: submittedCents is whatever the
   * report states, and paidCents is zero.
   */
  lines: RemittanceLine[];
  /**
   * Per-claim errors keyed by claimIdentityKey(). The key is the identity the
   * batch writer already embeds (health number + service date + fee code); no
   * second identity scheme is invented here.
   */
  errors: Record<string, BatchEditError[]>;
  warnings: string[];
}

export class RemittanceFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RemittanceFormatError';
  }
}

interface UnknownRecord {
  [key: string]: unknown;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const FEE_CODE = /^[A-Z]\d{3}[A-Z]$/;
const PERIOD = /^\d{6}$/;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Calendar validation without the local timezone: 2026-02-31 is not a date. */
function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isPeriod(value: string): boolean {
  if (!PERIOD.test(value)) return false;
  const month = Number(value.slice(4, 6));
  return month >= 1 && month <= 12;
}

function readPeriod(doc: UnknownRecord): string {
  if (typeof doc.period !== 'string' || !isPeriod(doc.period)) {
    throw new RemittanceFormatError('Remittance period is missing or is not YYYYMM');
  }
  return doc.period;
}

/**
 * The claim identity the batch writer already embeds: HEH carries the health
 * number, HET carries the service date and fee code. This is the only matching
 * key this module creates.
 */
export function claimIdentityKey(
  identity: Pick<RemittanceLine, 'healthNumber' | 'serviceDate' | 'feeCode'>,
): string {
  return `${identity.healthNumber}|${identity.serviceDate}|${identity.feeCode}`;
}

function readEnvelope(text: string): UnknownRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new RemittanceFormatError('Remittance file is not JSON in the documented synthetic format');
  }
  if (!isRecord(parsed)) {
    throw new RemittanceFormatError('Remittance file must be a JSON object');
  }
  if (parsed.format !== SYNTHETIC_REMITTANCE_FORMAT) {
    throw new RemittanceFormatError(
      `Unrecognised remittance header: expected format ${SYNTHETIC_REMITTANCE_FORMAT}`,
    );
  }
  return parsed;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** One money-shaped row, or a warning and null. Never echoes a health number. */
function readLine(raw: unknown, index: number, warnings: string[]): RemittanceLine | null {
  const at = `Line ${index + 1}`;
  if (!isRecord(raw)) {
    warnings.push(`${at}: not an object; skipped`);
    return null;
  }
  const healthNumber = typeof raw.healthNumber === 'string' ? raw.healthNumber.trim() : '';
  const serviceDate = typeof raw.serviceDate === 'string' ? raw.serviceDate.trim() : '';
  const feeCode = typeof raw.feeCode === 'string' ? raw.feeCode.trim().toUpperCase() : '';
  if (!/^\d{10}$/.test(healthNumber)) {
    warnings.push(`${at}: health number is not 10 digits; skipped`);
    return null;
  }
  if (!isIsoDate(serviceDate)) {
    warnings.push(`${at}: service date is not a real YYYY-MM-DD date; skipped`);
    return null;
  }
  if (!FEE_CODE.test(feeCode)) {
    warnings.push(`${at}: fee code does not look like A007A; skipped`);
    return null;
  }

  const money = (field: 'submittedCents' | 'paidCents' | 'adjustmentCents', signed: boolean): number | null => {
    const value = raw[field];
    if (!Number.isSafeInteger(value) || (!signed && (value as number) < 0)) {
      warnings.push(`${at}: ${field} must be a whole number of cents${signed ? '' : ' at or above zero'}; skipped`);
      return null;
    }
    return value as number;
  };
  const submittedCents = money('submittedCents', false);
  const paidCents = money('paidCents', false);
  const adjustmentCents = money('adjustmentCents', true);
  if (submittedCents === null || paidCents === null || adjustmentCents === null) return null;

  const rejectionCode = optionalString(raw.rejectionCode);
  const rejectionText = optionalString(raw.rejectionText);
  const claimId = optionalString(raw.claimId);

  return {
    sourcePosition: index + 1,
    ...(claimId ? { claimId } : {}),
    healthNumber,
    serviceDate,
    feeCode,
    submittedCents,
    paidCents,
    adjustmentCents,
    ...(rejectionCode ? { rejectionCode } : {}),
    ...(rejectionText ? { rejectionText } : {}),
  };
}

/** Which parser a document wants. Rejects an unknown header rather than guessing. */
export function remittanceKind(text: string): 'ra' | 'batch_edit' {
  const doc = readEnvelope(text);
  if (doc.kind === 'ra' || doc.kind === 'batch_edit') return doc.kind;
  throw new RemittanceFormatError('Remittance header does not say kind ra or batch_edit');
}

function readLines(doc: UnknownRecord, warnings: string[]): RemittanceLine[] {
  if (!Array.isArray(doc.lines)) {
    throw new RemittanceFormatError('Remittance advice has no lines array');
  }
  const lines: RemittanceLine[] = [];
  doc.lines.forEach((raw, index) => {
    const line = readLine(raw, index, warnings);
    if (line) lines.push(line);
  });
  return lines;
}

export function parseRemittance(text: string): ParsedRemittance {
  const doc = readEnvelope(text);
  if (doc.kind !== 'ra') {
    throw new RemittanceFormatError('Not a remittance advice: header kind is not ra');
  }
  const warnings: string[] = [];
  return {
    kind: 'ra',
    period: readPeriod(doc),
    lines: readLines(doc, warnings),
    warnings,
  };
}

function readBatchEditErrors(
  doc: UnknownRecord,
  warnings: string[],
): { lines: RemittanceLine[]; errors: Record<string, BatchEditError[]> } {
  if (!Array.isArray(doc.errors)) {
    throw new RemittanceFormatError('Batch edit report has no errors array');
  }
  const lines: RemittanceLine[] = [];
  const errors: Record<string, BatchEditError[]> = {};

  doc.errors.forEach((raw, index) => {
    const at = `Line ${index + 1}`;
    // A batch edit error is a rejected identity; the shared reader enforces the
    // same health-number, date and fee-code shape as an RA line.
    const line = readLine(
      {
        ...(isRecord(raw) ? raw : {}),
        submittedCents: isRecord(raw) && raw.submittedCents !== undefined ? raw.submittedCents : 0,
        paidCents: 0,
        adjustmentCents: 0,
      },
      index,
      warnings,
    );
    if (!line) return;
    const rejectionCode = isRecord(raw) ? optionalString(raw.rejectionCode) : undefined;
    if (!rejectionCode) {
      warnings.push(`${at}: batch edit error has no rejection code; skipped`);
      return;
    }
    const rejectionText = isRecord(raw) ? optionalString(raw.rejectionText) : undefined;
    line.rejectionCode = rejectionCode;
    if (rejectionText) line.rejectionText = rejectionText;
    lines.push(line);
    const key = claimIdentityKey(line);
    (errors[key] ??= []).push({
      rejectionCode,
      ...(rejectionText ? { rejectionText } : {}),
    });
  });

  return { lines, errors };
}

export function parseBatchEdit(text: string): ParsedBatchEdit {
  const doc = readEnvelope(text);
  if (doc.kind !== 'batch_edit') {
    throw new RemittanceFormatError('Not a batch edit report: header kind is not batch_edit');
  }
  const warnings: string[] = [];
  const { lines, errors } = readBatchEditErrors(doc, warnings);
  return { kind: 'batch_edit', period: readPeriod(doc), lines, errors, warnings };
}

export type MatchStatus = 'matched' | 'unmatched' | 'ambiguous';

export interface ReconciledLine extends Omit<RemittanceLine, 'claimId'> {
  matchStatus: MatchStatus;
  /** Set only for exactly one candidate; null for unmatched and ambiguous. */
  claimId: string | null;
}

/** The claim fields matching needs. `items` is ohip_claims.items. */
export interface MatchableClaim {
  id: string;
  healthNumber: string;
  items: readonly { feeCode: string; serviceDate: string }[];
}

/**
 * Match remittance lines to claims by the identity the batch writer embeds.
 * One candidate is a match; none is unmatched; more than one is ambiguous and
 * is recorded as such — never silently assigned to the first hit.
 */
export function matchRemittanceLines(
  lines: readonly RemittanceLine[],
  claims: readonly MatchableClaim[],
): ReconciledLine[] {
  const candidates = new Map<string, string[]>();
  for (const claim of claims) {
    const seen = new Set<string>();
    for (const item of claim.items) {
      const key = claimIdentityKey({
        healthNumber: claim.healthNumber,
        serviceDate: item.serviceDate,
        feeCode: item.feeCode,
      });
      // Two identical items on one claim are still one claim, not ambiguity.
      if (seen.has(key)) continue;
      seen.add(key);
      const ids = candidates.get(key);
      if (ids) ids.push(claim.id);
      else candidates.set(key, [claim.id]);
    }
  }

  return lines.map((line) => {
    const ids = candidates.get(claimIdentityKey(line)) ?? [];
    if (ids.length === 1) return { ...line, matchStatus: 'matched', claimId: ids[0]! };
    if (ids.length > 1) return { ...line, matchStatus: 'ambiguous', claimId: null };
    return { ...line, matchStatus: 'unmatched', claimId: null };
  });
}
