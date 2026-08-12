/**
 * Education assignments left in the browser from before
 * `education_assignments` existed.
 *
 * Same shape of problem as the legacy pharmacogenomic panels: the rows carry a
 * typed patient *name*, and the table keys on `patients(id)`. So they can be
 * neither purged (the browser is the only copy) nor imported automatically
 * (that would attach a record to a patient nobody chose).
 *
 * The consequence of a wrong match is smaller here than for a genotype — an
 * education handout on the wrong chart misleads rather than suppressing a
 * prescribing alert — but it is still a diagnosis recorded against a patient
 * who may not have it, which is not a thing to guess at. Same rule applies:
 * a person confirms each one.
 */

export const LEGACY_EDUCATION_KEY = 'education_assignments_v1';

export interface LegacyEducationAssignment {
  /** Stable within this browser; used to remove the entry once imported. */
  id: string;
  /** What someone typed. A label, never an identity. */
  patientName: string;
  handoutTitle: string;
  language: string;
  /** ICD-10 code the handout is indexed under. */
  diagnosis: string;
  assignedAt: string;
  acknowledgedAt?: string;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function parseLegacyEducationAssignments(raw: unknown): LegacyEducationAssignment[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry): LegacyEducationAssignment[] => {
    if (!entry || typeof entry !== 'object') return [];
    const row = entry as Record<string, unknown>;

    // The handout is the content of the record. Without it there is nothing to
    // put on a chart, whoever it belongs to.
    const handoutTitle = typeof row.handoutTitle === 'string' ? row.handoutTitle.trim() : '';
    if (!handoutTitle) return [];

    const assignedAt = isoOrNull(row.assignedAt);
    const acknowledgedAt = isoOrNull(row.acknowledgedAt);

    return [{
      id: typeof row.id === 'string' && row.id ? row.id : crypto.randomUUID(),
      // Kept even when blank — that is the row most in need of a human
      // deciding who it belongs to, so it must reach the screen.
      patientName: typeof row.patientName === 'string' ? row.patientName.trim() : '',
      handoutTitle,
      language: typeof row.language === 'string' && row.language.trim() ? row.language.trim() : 'English',
      diagnosis: typeof row.diagnosis === 'string' ? row.diagnosis.trim() : '',
      // An unparseable date falls back to now rather than dropping the record:
      // the handout and the patient are the content, the timestamp orders a
      // list. Recorded as an import-time date is honest; inventing a plausible
      // past one would not be.
      assignedAt: assignedAt ?? new Date().toISOString(),
      ...(acknowledgedAt ? { acknowledgedAt } : {}),
    }];
  });
}

export function readLegacyEducationAssignments(): LegacyEducationAssignment[] {
  try {
    const raw = localStorage.getItem(LEGACY_EDUCATION_KEY);
    if (!raw) return [];
    return parseLegacyEducationAssignments(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * Removes one assignment from the browser store, by id.
 *
 * Per record rather than clearing the key, because the import is per record: a
 * clinician may resolve some today and leave the rest, and clearing everything
 * once any of them imported would destroy the unresolved ones.
 */
export function forgetLegacyEducationAssignment(id: string): void {
  try {
    const remaining = readLegacyEducationAssignments().filter((a) => a.id !== id);
    if (remaining.length === 0) localStorage.removeItem(LEGACY_EDUCATION_KEY);
    else localStorage.setItem(LEGACY_EDUCATION_KEY, JSON.stringify(remaining));
  } catch {
    // Storage unavailable. The row is already in the database; a stale browser
    // copy is an exposure to clean up, not a reason to fail the import.
  }
}
