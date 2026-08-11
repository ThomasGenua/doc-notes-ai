// Shared pharmacogenomics (PGx) decision-support data + helpers.
// CPIC-aligned gene/drug rules used by both the Pharmacogenomics view and the
// prescribing safety panel.

export type Gene =
  | "CYP2D6"
  | "CYP2C19"
  | "CYP2C9"
  | "VKORC1"
  | "TPMT"
  | "DPYD"
  | "SLCO1B1"
  | "HLA-B*5701";

export type Phenotype =
  | "Poor Metabolizer"
  | "Intermediate Metabolizer"
  | "Normal Metabolizer"
  | "Rapid Metabolizer"
  | "Ultrarapid Metabolizer"
  | "Positive"
  | "Negative";

export interface PGxResult {
  gene: Gene;
  diplotype: string;
  phenotype: Phenotype;
}

export interface PGxPanel {
  id: string;
  patientName: string;
  lab: string;
  reportedAt: string;
  results: PGxResult[];
  notes?: string;
}

export interface PGxRule {
  gene: Gene;
  /** Lowercase drug name or class keyword matched against the prescribed med. */
  drug: string;
  phenotype: Phenotype;
  severity: "high" | "moderate" | "low";
  recommendation: string;
  /** Optional CPIC reference label for UI display. */
  source?: string;
}

export const PGX_RULES: PGxRule[] = [
  { gene: "CYP2D6", drug: "codeine", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Avoid codeine — inadequate analgesia. Use morphine or non-opioid alternative.", source: "CPIC" },
  { gene: "CYP2D6", drug: "codeine", phenotype: "Ultrarapid Metabolizer", severity: "high", recommendation: "Avoid codeine — risk of severe toxicity from rapid morphine conversion.", source: "CPIC" },
  { gene: "CYP2D6", drug: "tramadol", phenotype: "Ultrarapid Metabolizer", severity: "high", recommendation: "Avoid tramadol — risk of opioid toxicity. Use non-tramadol analgesic.", source: "CPIC" },
  { gene: "CYP2D6", drug: "tramadol", phenotype: "Poor Metabolizer", severity: "moderate", recommendation: "Tramadol likely ineffective; consider alternative analgesic.", source: "CPIC" },
  { gene: "CYP2D6", drug: "amitriptyline", phenotype: "Poor Metabolizer", severity: "moderate", recommendation: "Reduce amitriptyline dose 50% or use alternative TCA.", source: "CPIC" },
  { gene: "CYP2D6", drug: "nortriptyline", phenotype: "Ultrarapid Metabolizer", severity: "moderate", recommendation: "Avoid nortriptyline — subtherapeutic levels likely.", source: "CPIC" },

  { gene: "CYP2C19", drug: "clopidogrel", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Avoid clopidogrel — use prasugrel or ticagrelor.", source: "CPIC" },
  { gene: "CYP2C19", drug: "clopidogrel", phenotype: "Intermediate Metabolizer", severity: "moderate", recommendation: "Consider prasugrel or ticagrelor if no contraindication.", source: "CPIC" },
  { gene: "CYP2C19", drug: "citalopram", phenotype: "Poor Metabolizer", severity: "moderate", recommendation: "Reduce citalopram dose by 50% or select alternative SSRI.", source: "CPIC" },
  { gene: "CYP2C19", drug: "escitalopram", phenotype: "Poor Metabolizer", severity: "moderate", recommendation: "Reduce escitalopram dose by 50%.", source: "CPIC" },
  { gene: "CYP2C19", drug: "voriconazole", phenotype: "Ultrarapid Metabolizer", severity: "high", recommendation: "Avoid voriconazole — likely subtherapeutic; choose alternative azole.", source: "CPIC" },

  { gene: "CYP2C9", drug: "warfarin", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Reduce warfarin starting dose; use CYP2C9/VKORC1 dosing algorithm.", source: "CPIC" },
  { gene: "VKORC1", drug: "warfarin", phenotype: "Intermediate Metabolizer", severity: "moderate", recommendation: "Use genotype-guided warfarin dosing algorithm.", source: "CPIC" },
  { gene: "CYP2C9", drug: "phenytoin", phenotype: "Poor Metabolizer", severity: "moderate", recommendation: "Reduce phenytoin loading + maintenance dose by 25–50%.", source: "CPIC" },

  { gene: "TPMT", drug: "azathioprine", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Avoid azathioprine — severe myelosuppression risk. Use alternative immunosuppressant.", source: "CPIC" },
  { gene: "TPMT", drug: "mercaptopurine", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Avoid or reduce mercaptopurine by 90%. Monitor CBC closely.", source: "CPIC" },

  { gene: "DPYD", drug: "fluorouracil", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Avoid fluorouracil/capecitabine — fatal toxicity risk.", source: "CPIC" },
  { gene: "DPYD", drug: "capecitabine", phenotype: "Poor Metabolizer", severity: "high", recommendation: "Avoid capecitabine — fatal toxicity risk.", source: "CPIC" },

  { gene: "SLCO1B1", drug: "simvastatin", phenotype: "Poor Metabolizer", severity: "moderate", recommendation: "Avoid simvastatin >20mg; consider rosuvastatin or pravastatin.", source: "CPIC" },
  { gene: "SLCO1B1", drug: "atorvastatin", phenotype: "Poor Metabolizer", severity: "low", recommendation: "Use lowest effective atorvastatin dose; monitor for myopathy.", source: "CPIC" },

  { gene: "HLA-B*5701", drug: "abacavir", phenotype: "Positive", severity: "high", recommendation: "Avoid abacavir — risk of fatal hypersensitivity reaction.", source: "CPIC" },
];

/**
 * The old browser store. Panels now live in `pgx_panels`; this key remains only
 * so `src/lib/pgxPanels.ts` can find and import whatever a clinician entered
 * before the move.
 *
 * The `loadPgxPanels`/`savePgxPanels` pair that used to sit here is gone
 * deliberately rather than left as a convenience: a helper that writes genetic
 * results to localStorage is an invitation to put them back outside RLS and the
 * audit trail.
 */
export const PGX_STORAGE_KEY = "ehr_pgx_panels_v1";

const norm = (s: string) => s.trim().toLowerCase();

export function findPanelForPatient(
  panels: PGxPanel[],
  patientName: string | undefined | null
): PGxPanel | undefined {
  if (!patientName) return undefined;
  const target = norm(patientName);
  return panels.find((p) => norm(p.patientName) === target);
}

/**
 * Match a prescribed medication name against the rule set. The medication
 * string may include a dose suffix (e.g. "Clopidogrel 75mg"), so we strip
 * trailing numeric tokens and check for substring overlap with the rule drug.
 */
export function checkPgxForMedication(
  panel: PGxPanel | undefined,
  medicationName: string
): PGxRule[] {
  if (!panel || !medicationName) return [];
  const drugToken = norm(medicationName).replace(/\s+\d.*$/, "").split(/[\s/]+/)[0];
  if (!drugToken) return [];
  return PGX_RULES.filter(
    (r) =>
      (drugToken.includes(r.drug) || r.drug.includes(drugToken)) &&
      panel.results.some((res) => res.gene === r.gene && res.phenotype === r.phenotype)
  );
}

export function rankSeverity(s: PGxRule["severity"]): number {
  return s === "high" ? 0 : s === "moderate" ? 1 : 2;
}
