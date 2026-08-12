import type { Gene, Phenotype, PGxResult } from '@/utils/pgxRules';

/**
 * Pharmacogenomic panels left in the browser from before `pgx_panels` existed.
 *
 * phiStorage.ts lists this key as superseded-but-not-movable, and says why:
 *
 *   "Purging it would destroy a clinician's only copy of a genetic result;
 *    importing it automatically would attach that result to a patient nobody
 *    chose. Moving these needs a person to confirm each panel's patient, which
 *    is a screen that does not exist yet."
 *
 * This module is the parsing half of that screen. It deliberately does NOT
 * attempt to resolve `patientName` to a patient: name matching is the exact
 * defect `pgx_panels` was created to remove, because two patients whose names
 * normalise alike would share genotype-driven prescribing alerts — one
 * patient's DPYD Poor Metabolizer status raising or suppressing a fluorouracil
 * warning on another patient's prescription.
 *
 * So the name is carried through as a label for a human to read and act on,
 * and nothing here ever turns it into an identity.
 */

export const LEGACY_PGX_KEY = 'ehr_pgx_panels_v1';

/** A panel as it was stored: keyed by a typed name, with no patient id. */
export interface LegacyPgxPanel {
  /** Stable within this browser; used to remove the entry once imported. */
  id: string;
  /** What someone typed. A label, never an identity. */
  patientName: string;
  lab: string;
  reportedAt: string;
  results: PGxResult[];
  notes?: string;
}

const GENES: Gene[] = [
  'CYP2D6', 'CYP2C19', 'CYP2C9', 'VKORC1', 'TPMT', 'DPYD', 'SLCO1B1', 'HLA-B*5701',
];

const PHENOTYPES: Phenotype[] = [
  'Poor Metabolizer', 'Intermediate Metabolizer', 'Normal Metabolizer',
  'Rapid Metabolizer', 'Ultrarapid Metabolizer', 'Positive', 'Negative',
];

/**
 * Keeps only results whose gene and phenotype are values the rules engine
 * recognises.
 *
 * An unrecognised phenotype cannot match a CPIC rule, so importing one creates
 * a panel that looks populated on screen and silently raises no alert — worse
 * than a panel that is visibly missing, because the clinician has been shown
 * something reassuring.
 */
function parseResults(raw: unknown): PGxResult[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry): PGxResult[] => {
    if (!entry || typeof entry !== 'object') return [];
    const row = entry as Record<string, unknown>;

    const gene = GENES.find((g) => g === row.gene);
    const phenotype = PHENOTYPES.find((p) => p === row.phenotype);
    if (!gene || !phenotype) return [];

    return [{
      gene,
      phenotype,
      diplotype: typeof row.diplotype === 'string' ? row.diplotype.trim() : '',
    }];
  });
}

export function parseLegacyPgxPanels(raw: unknown): LegacyPgxPanel[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry): LegacyPgxPanel[] => {
    if (!entry || typeof entry !== 'object') return [];
    const row = entry as Record<string, unknown>;

    const results = parseResults(row.results);
    // A panel with no interpretable result carries no genetic information, so
    // there is nothing to preserve and nothing to attach to a patient.
    if (results.length === 0) return [];

    return [{
      id: typeof row.id === 'string' && row.id ? row.id : crypto.randomUUID(),
      // Kept even when blank: a panel whose name was never filled in is
      // exactly the one a clinician most needs to see and resolve by hand.
      patientName: typeof row.patientName === 'string' ? row.patientName.trim() : '',
      lab: typeof row.lab === 'string' ? row.lab.trim() : '',
      reportedAt: typeof row.reportedAt === 'string' ? row.reportedAt.trim() : '',
      results,
      ...(typeof row.notes === 'string' && row.notes.trim() ? { notes: row.notes.trim() } : {}),
    }];
  });
}

/** Reads and parses the legacy store. */
export function readLegacyPgxPanels(): LegacyPgxPanel[] {
  try {
    const raw = localStorage.getItem(LEGACY_PGX_KEY);
    if (!raw) return [];
    return parseLegacyPgxPanels(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * Removes one panel from the browser store, by id.
 *
 * Per-panel rather than clearing the key wholesale, because the import is
 * per-panel: a clinician may resolve three of five today and leave the rest.
 * Clearing everything once any panel imported would destroy the unresolved
 * ones, which are the only copy.
 */
export function forgetLegacyPgxPanel(id: string): void {
  try {
    const remaining = readLegacyPgxPanels().filter((p) => p.id !== id);
    if (remaining.length === 0) localStorage.removeItem(LEGACY_PGX_KEY);
    else localStorage.setItem(LEGACY_PGX_KEY, JSON.stringify(remaining));
  } catch {
    // Storage unavailable. The panel is already in the database; a stale
    // browser copy is an exposure to clean up, not a reason to fail the import.
  }
}
