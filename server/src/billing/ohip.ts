/**
 * OHIP fee-for-service claims: validation and the MC EDT batch file.
 *
 * Ontario has no claims API this product can reach. A physician's claims go
 * to the ministry as a fixed-width text file — the "Health Claims" v03 layout
 * — uploaded by hand through MC EDT in their GO Secure account, and the
 * ministry answers with batch edit reports and a remittance advice. So this
 * module does the only two things software here can honestly do: refuse a
 * claim the ministry would bounce, and produce the file byte-for-byte
 * deterministically so the batch ledger's hash means something.
 *
 * The layout below follows the ministry's published v03 record shapes (79
 * characters, HEB/HEH/HER/HET/HEE). It has NOT been conformance-tested
 * against the ministry's test environment — MC EDT provides one, and the
 * first real submission must go through it. That warning is printed on the
 * screen that generates the file, not just here.
 */

import { z } from 'zod';

export interface OhipServiceItem {
  /** Fee schedule code: letter, three digits, suffix letter — e.g. A007A. */
  feeCode: string;
  /** Fee submitted, in cents, for ALL services on this item. */
  feeCents: number;
  /** Number of services (1–99). */
  services: number;
  /** ISO date the service was rendered. */
  serviceDate: string;
  /** OHIP diagnostic code, 1–4 characters, optional for some codes. */
  diagnosticCode?: string | undefined;
}

export interface OhipClaimInput {
  healthNumber: string;
  versionCode: string;
  patientDob: string;
  paymentProgram: 'HCP' | 'RMB';
  payee: 'P' | 'S';
  referringProviderNumber?: string | undefined;
  facilityNumber?: string | undefined;
  admissionDate?: string | null | undefined;
  serviceLocation?: string | undefined;
  items: OhipServiceItem[];
}

export interface OhipBatchInput {
  /** YYYYMMDD the batch was created. */
  batchDate: string;
  /** 1–9999, unique per provider per day. */
  batchSequence: number;
  /** Four characters; solo physicians use 0000. */
  groupNumber: string;
  /** Six-digit OHIP billing number. */
  providerNumber: string;
  /** Two-digit specialty code; family practice is 00. */
  specialtyCode: string;
  /** Ministry district office letter the provider is registered with. */
  mohOfficeCode: string;
}

/**
 * Ontario health numbers are ten digits and Luhn (mod-10) checked. The
 * ministry rejects a failing number at the batch edit stage days after the
 * visit, when the patient is no longer in the room to re-read the card —
 * which is why it is checked here instead.
 */
export function healthNumberValid(healthNumber: string): boolean {
  if (!/^\d{10}$/.test(healthNumber)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let digit = healthNumber.charCodeAt(i) - 48;
    // Doubling walks right-to-left from the check digit; on a ten-digit
    // number that doubles the even indexes.
    if (i % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

const FEE_CODE = /^[A-Z]\d{3}[A-Z]$/;
const isoDate = z.iso.date();
const validDate = (day: string) => isoDate.safeParse(day).success && day.slice(0, 4) !== '0000';

function invalidOptional(value: unknown, pattern: RegExp) {
  return value != null && value !== '' && (typeof value !== 'string' || !pattern.test(value));
}

function isoToYyyymmdd(iso: string): string {
  return iso.replaceAll('-', '');
}

/** Everything the ministry would bounce that this system can see in advance. */
export function validateClaim(claim: OhipClaimInput): string[] {
  const issues: string[] = [];

  if (!['HCP', 'RMB'].includes(claim.paymentProgram) || !['P', 'S'].includes(claim.payee))
    issues.push('Check payment program and payee');
  if (typeof claim.healthNumber !== 'string' || !/^\d{10}$/.test(claim.healthNumber)) {
    issues.push('Health number must be exactly 10 digits');
  } else if (!healthNumberValid(claim.healthNumber)) {
    issues.push('Health number fails its check digit — re-read the card');
  }
  if (typeof claim.versionCode !== 'string' || !/^[A-Z]{0,2}$/.test(claim.versionCode)) {
    issues.push('Version code must be zero to two uppercase letters');
  }
  if (!validDate(claim.patientDob)) {
    issues.push('Patient date of birth is required (YYYY-MM-DD)');
  }
  if (invalidOptional(claim.referringProviderNumber, /^\d{6}$/)) {
    issues.push('Referring provider number must be 6 digits when present');
  }
  if (invalidOptional(claim.facilityNumber, /^[0-9A-Z]{1,4}$/)) {
    issues.push('Facility (master) number must be up to 4 characters');
  }
  if (claim.admissionDate && !validDate(claim.admissionDate)) {
    issues.push('Admission date must be YYYY-MM-DD when present');
  }
  if (invalidOptional(claim.serviceLocation, /^[A-Z]{1,4}$/))
    issues.push('Service location must be up to four letters');
  if (!Array.isArray(claim.items)) return [...issues, 'Claim items are required'];
  if (claim.items.length === 0) {
    issues.push('A claim needs at least one service item');
  }
  if (claim.items.length > 99) {
    issues.push('A single claim cannot carry more than 99 items');
  }
  claim.items.forEach((item, index) => {
    const at = `Item ${index + 1}`;
    if (!item || typeof item !== 'object') {
      issues.push(at + ' is missing');
      return;
    }
    if (typeof item.feeCode !== 'string' || !FEE_CODE.test(item.feeCode)) {
      issues.push(`${at}: fee code must look like A007A`);
    }
    if (!Number.isInteger(item.feeCents) || item.feeCents < 0 || item.feeCents > 999999) {
      issues.push(`${at}: fee must be a whole number of cents below $10,000`);
    }
    if (!Number.isInteger(item.services) || item.services < 1 || item.services > 99) {
      issues.push(`${at}: number of services must be 1–99`);
    }
    if (!validDate(item.serviceDate)) {
      issues.push(`${at}: service date must be YYYY-MM-DD`);
    } else if (
      item.serviceDate < claim.patientDob ||
      (claim.admissionDate && item.serviceDate < claim.admissionDate)
    )
      issues.push(at + ' precedes birth or admission');
    if (invalidOptional(item.diagnosticCode, /^[0-9A-Z]{1,4}$/)) {
      issues.push(`${at}: diagnostic code must be 1–4 characters when present`);
    }
  });

  return issues;
}

export function validateBatch(batch: OhipBatchInput): string[] {
  const issues: string[] = [];
  if (
    typeof batch.batchDate !== 'string' ||
    !/^\d{8}$/.test(batch.batchDate) ||
    !validDate(batch.batchDate.replace(/^(....)(..)(..)$/, '$1-$2-$3'))
  )
    issues.push('Batch date must be YYYYMMDD');
  if (!Number.isInteger(batch.batchSequence) || batch.batchSequence < 1 || batch.batchSequence > 9999) {
    issues.push('Batch sequence must be 1–9999');
  }
  if (typeof batch.groupNumber !== 'string' || !/^[0-9A-Z]{4}$/.test(batch.groupNumber)) {
    issues.push('Group number must be 4 characters (0000 for solo practice)');
  }
  if (typeof batch.providerNumber !== 'string' || !/^\d{6}$/.test(batch.providerNumber)) {
    issues.push('Provider (billing) number must be 6 digits');
  }
  if (typeof batch.specialtyCode !== 'string' || !/^\d{2}$/.test(batch.specialtyCode)) {
    issues.push('Specialty code must be 2 digits (00 for family practice)');
  }
  if (typeof batch.mohOfficeCode !== 'string' || !/^[A-Z]$/.test(batch.mohOfficeCode)) {
    issues.push('MOH office code must be a single letter');
  }
  return issues;
}

const RECORD_LENGTH = 79;

/** Left-justified, space-padded, hard-truncated — the fixed-width contract. */
function text(value: string, width: number): string {
  return value.slice(0, width).padEnd(width, ' ');
}

/** Right-justified, zero-padded numeric field. */
function num(value: number, width: number): string {
  return String(value).padStart(width, '0').slice(-width);
}

function record(...fields: string[]): string {
  const body = fields.join('');
  if (body.length > RECORD_LENGTH) {
    // A field wider than its column is a bug in this file, not in the claim.
    throw new Error(`record overflows ${RECORD_LENGTH} chars: field too wide`);
  }
  return body.padEnd(RECORD_LENGTH, ' ');
}

/**
 * The batch file. Deterministic: same inputs, same bytes, so the SHA-256 in
 * ohip_claim_batches identifies the exact file for the life of the ledger.
 * Records are CR/LF-terminated, which both MC EDT and every Windows-bound
 * clinic machine treat kindly.
 */
export function buildBatchFile(batch: OhipBatchInput, claims: OhipClaimInput[]): string {
  const batchIssues = validateBatch(batch);
  if (batchIssues.length) throw new Error(`invalid batch: ${batchIssues.join('; ')}`);
  if (claims.length === 0) throw new Error('invalid batch: no claims');
  for (const [i, claim] of claims.entries()) {
    const issues = validateClaim(claim);
    if (issues.length) throw new Error(`invalid claim ${i + 1}: ${issues.join('; ')}`);
  }

  if (claims.length > 9999 || claims.reduce((n, c) => n + c.items.length, 0) > 9999)
    throw new Error('invalid batch: too many items for the trailer');
  const lines: string[] = [];

  // Batch header — HEB: who is billing, and which file this is.
  lines.push(
    record(
      'HEB',
      'V03',
      text(batch.mohOfficeCode, 1),
      text(batch.batchDate + num(batch.batchSequence, 4), 12),
      text('', 6), // operator number, unused by solo uploads
      text(batch.groupNumber, 4),
      text(batch.providerNumber, 6),
      text(batch.specialtyCode, 2),
    ),
  );

  let headerCount = 0;
  let rmbCount = 0;
  let itemCount = 0;

  for (const claim of claims) {
    headerCount += 1;
    // The ministry reconciles the trailer's RMB count against the claims in
    // the body; a reciprocal claim that isn't counted is a batch edit reject.
    if (claim.paymentProgram === 'RMB') rmbCount += 1;
    // Claim header — HEH: the patient and the claim-level flags.
    lines.push(
      record(
        'HEH',
        text(claim.healthNumber, 10),
        text(claim.versionCode, 2),
        text(isoToYyyymmdd(claim.patientDob), 8),
        text('', 8), // accounting number: optional practice-internal reference
        text(claim.paymentProgram, 3),
        text(claim.payee, 1),
        text(claim.referringProviderNumber ?? '', 6),
        text(claim.facilityNumber ?? '', 4),
        text(claim.admissionDate ? isoToYyyymmdd(claim.admissionDate) : '', 8),
        text('', 4), // referral laboratory licence
        text(claim.serviceLocation ?? '', 4),
      ),
    );

    for (const item of claim.items) {
      itemCount += 1;
      // Item record — HET: one billed fee code.
      lines.push(
        record(
          'HET',
          text(item.feeCode, 5),
          text('', 2),
          num(item.feeCents, 6),
          num(item.services, 2),
          text(isoToYyyymmdd(item.serviceDate), 8),
          text(item.diagnosticCode ?? '', 4),
        ),
      );
    }
  }

  // Batch trailer — HEE: the counts the ministry reconciles against.
  lines.push(record('HEE', num(headerCount, 4), num(rmbCount, 4), num(itemCount, 4), num(0, 4)));

  return lines.join('\r\n') + '\r\n';
}

/** Total submitted across a set of claims, for the batch ledger row. */
export function totalFeeCents(claims: OhipClaimInput[]): number {
  return claims.reduce((sum, claim) => sum + claim.items.reduce((s, item) => s + item.feeCents, 0), 0);
}

/**
 * The name MC EDT users conventionally give an upload: one batch, one file,
 * traceable back to its ledger row at a glance.
 */
export function batchFileName(batch: OhipBatchInput): string {
  return `HG${batch.providerNumber}.${batch.batchDate}${num(batch.batchSequence, 4)}.txt`;
}
