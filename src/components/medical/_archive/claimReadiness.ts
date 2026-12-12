import { validNpi } from '@/lib/usFormats';
import type { EDIValidationError } from './edi';

/**
 * Whether a claim can honestly be turned into an 837 — and if not, exactly what
 * is missing.
 *
 * EDIExportView used to fill every gap with a plausible-looking default:
 *
 *   senderId:    practiceInfo?.npi || 'SENDER'
 *   receiverId:  payer?.electronic_payer_id || 'RECEIVER'
 *   dateOfBirth: patient?.dateOfBirth || new Date('1980-01-01')
 *   diagnoses:   ... || [{ code: 'Z00.00' }]
 *   cptCode:     sl.cptCode || sl.code || '99213'
 *
 * The last two are the serious ones. Z00.00 is "encounter for general adult
 * medical examination without abnormal findings" and 99213 is "office visit,
 * established patient, low to moderate complexity". A claim carrying those is
 * not a claim with a formatting default in it — it is a statement to an insurer
 * that a specific patient received a specific service for a specific reason, on
 * a date, for money. Inventing that is not a bug about data quality.
 *
 * A fabricated date of birth is the same shape of problem pointed at the
 * patient's identity: it will either mismatch the payer's records and be
 * rejected, or match by accident and attach the claim to the wrong person.
 *
 * So there are no defaults here. Every missing field is an error, the export is
 * refused, and the operator is told which claim and which field. A claim that
 * cannot be built correctly must not be submitted at all.
 */

export interface ClaimReadinessInput {
  claim: {
    id: string;
    patientId?: string;
    patientName: string;
    payerName?: string;
    totalBilled: number;
    serviceDate: Date;
    claimData?: {
      diagnoses?: unknown[];
      serviceLines?: unknown[];
    } | null;
  };
  patient?: {
    firstName?: string;
    lastName?: string;
    dateOfBirth?: Date;
    gender?: string;
    address?: string;
  } | null;
  insurance?: {
    member_id?: string | null;
    group_number?: string | null;
    relationship_to_patient?: string | null;
    is_primary?: boolean | null;
  } | null;
  payer?: {
    name?: string | null;
    electronic_payer_id?: string | null;
  } | null;
  practice?: {
    name?: string | null;
    npi?: string | null;
    tax_id?: string | null;
    address?: string | null;
    phone?: string | null;
  } | null;
}

function error(field: string, message: string): EDIValidationError {
  return { field, message, severity: 'error' };
}

function warning(field: string, message: string): EDIValidationError {
  return { field, message, severity: 'warning' };
}

function blank(value: unknown): boolean {
  return value === null || value === undefined || String(value).trim() === '';
}

/**
 * Extracts a diagnosis code from whatever shape the stored claim used.
 *
 * `claimData` is untyped JSON written by several screens, so an entry may be a
 * bare string or an object with a `code`. Both are accepted; anything else is
 * reported rather than coerced.
 */
export function diagnosisCodeOf(entry: unknown): string | null {
  if (typeof entry === 'string') return entry.trim() || null;
  if (entry && typeof entry === 'object') {
    const code = (entry as { code?: unknown }).code;
    if (typeof code === 'string' && code.trim()) return code.trim();
  }
  return null;
}

/** Same tolerance for a service line's procedure code. */
export function procedureCodeOf(entry: unknown): string | null {
  if (!entry || typeof entry !== 'object') return null;
  const line = entry as { cptCode?: unknown; code?: unknown };
  for (const candidate of [line.cptCode, line.code]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return null;
}

/**
 * 837 subscriber relationship code.
 *
 * The original was `relationship_to_patient === 'self' ? '18' : '18'` — a
 * conditional whose branches are identical, so every claim asserted the
 * subscriber IS the patient no matter what the chart said. A dependent's claim
 * filed as self is wrong about who the coverage belongs to.
 */
export function relationshipCode(relationship: string | null | undefined): string {
  switch ((relationship ?? '').toLowerCase()) {
    case 'self':
    case '':
      return '18'; // Self
    case 'spouse':
      return '01';
    case 'child':
    case 'son':
    case 'daughter':
      return '19';
    default:
      return 'G8'; // Other relationship
  }
}

/**
 * Checks a claim against everything an 837 requires, with no substitutions.
 *
 * Errors block the export. Warnings do not — they are for values that are
 * genuinely unknown rather than absent, where saying "unknown" is truthful.
 */
export function assessClaimReadiness(input: ClaimReadinessInput): {
  isValid: boolean;
  errors: EDIValidationError[];
  warnings: EDIValidationError[];
} {
  const errors: EDIValidationError[] = [];
  const warnings: EDIValidationError[] = [];
  const { claim, patient, insurance, payer, practice } = input;

  // --- Who is sending, and to whom -----------------------------------------
  // These were 'SENDER' and 'RECEIVER'. A clearinghouse rejects the file, or
  // worse routes it somewhere by coincidence.
  if (!validNpi(practice?.npi ?? '')) {
    errors.push(error('practice.npi', 'Practice NPI is required and is used as the sender ID'));
  }
  if (blank(practice?.tax_id)) {
    errors.push(error('practice.tax_id', 'Practice tax ID is required for the billing provider'));
  }
  if (blank(practice?.name)) {
    errors.push(error('practice.name', 'Practice name is required'));
  }
  if (blank(practice?.address)) {
    errors.push(error('practice.address', 'Billing provider address is required'));
  }
  if (blank(payer?.electronic_payer_id)) {
    errors.push(
      error(
        'payer.electronic_payer_id',
        'Electronic payer ID is required as the receiver ID — the payer must be matched to one in the payer list',
      ),
    );
  }

  // --- Who the claim is about ----------------------------------------------
  if (!claim.patientId || !patient) {
    errors.push(
      error('patient', `No chart matched for "${claim.patientName}" — a claim needs a patient record`),
    );
  } else {
    if (blank(patient.firstName) || blank(patient.lastName)) {
      errors.push(error('patient.name', 'Patient first and last name are required'));
    }
    // Was new Date('1980-01-01').
    if (!patient.dateOfBirth || Number.isNaN(new Date(patient.dateOfBirth).getTime())) {
      errors.push(
        error('patient.dateOfBirth', 'Patient date of birth is required and must not be assumed'),
      );
    }
    if (blank(patient.address)) {
      errors.push(error('patient.address', 'Subscriber address is required'));
    }
    // 'U' is a valid 837 value meaning unknown, so recording it is honest in a
    // way that inventing a birth date is not.
    if (blank(patient.gender)) {
      warnings.push(warning('patient.gender', 'Patient sex is not recorded; will be sent as U'));
    }
  }

  if (blank(insurance?.member_id)) {
    errors.push(
      error('insurance.member_id', 'Subscriber member ID is required — no active primary coverage found'),
    );
  }

  // --- What is being claimed for -------------------------------------------
  // Was [{ code: 'Z00.00' }].
  const diagnoses = (claim.claimData?.diagnoses ?? []).map(diagnosisCodeOf);
  if (diagnoses.length === 0) {
    errors.push(
      error('diagnoses', 'At least one diagnosis is required; a default diagnosis must never be supplied'),
    );
  } else if (diagnoses.some((d) => d === null)) {
    errors.push(error('diagnoses', 'One or more diagnoses have no usable code'));
  }

  // Was '99213', including a whole invented service line.
  const lines = claim.claimData?.serviceLines ?? [];
  if (lines.length === 0) {
    errors.push(
      error('serviceLines', 'At least one service line is required; a default procedure must never be supplied'),
    );
  } else {
    let cents = 0;
    lines.forEach((line, index) => {
      if (procedureCodeOf(line) === null) {
        errors.push(
          error(`serviceLines[${index}].cptCode`, `Service line ${index + 1} has no procedure code`),
        );
      }
      const charge = (line as { charge?: unknown } | null)?.charge;
      cents += Math.round(Number(charge) * 100);
      if (!Number.isFinite(Number(charge)) || !(Number(charge) > 0)) {
        errors.push(
          error(`serviceLines[${index}].charge`, `Service line ${index + 1} has no positive charge`),
        );
      }
    });
    if (cents !== Math.round(claim.totalBilled * 100)) errors.push(error('claim.totalBilled','Service lines must balance to the claim total'));
  }

  if (!(claim.totalBilled > 0)) {
    errors.push(error('claim.totalBilled', 'Total billed must be greater than zero'));
  }
  if (!claim.serviceDate || Number.isNaN(new Date(claim.serviceDate).getTime())) {
    errors.push(error('claim.serviceDate', 'Service date is required'));
  }

  return { isValid: errors.length === 0, errors, warnings };
}
