// Patient safety engine for prescribing: dose limits, age-based caps,
// pregnancy/lactation flags, renal cautions (by history), and duplicate-therapy detection.
// All rules are conservative defaults; clinicians must verify against current monograph.

export type SafetySeverity = "info" | "warning" | "critical";

export interface SafetyFinding {
  ruleId: string;
  title: string;
  detail: string;
  severity: SafetySeverity;
  category: "dose" | "age" | "pregnancy" | "renal" | "duplicate" | "geriatric";
}

export interface DoseContext {
  medicationName: string;
  dosage: string;          // raw text "500mg"
  frequency: string;       // raw text "Twice daily"
  ageYears?: number;
  gender?: string;
  medicalHistory?: string[];
  activeMedications?: { name: string }[]; // active prescriptions for duplicate-therapy
}

// Maximum daily dose (mg) for common medications. Conservative adult limits.
const MAX_DAILY_MG: Record<string, number> = {
  metformin: 2550,
  lisinopril: 80,
  amlodipine: 10,
  atorvastatin: 80,
  omeprazole: 80,
  levothyroxine: 0.3,      // 300mcg
  metoprolol: 400,
  losartan: 100,
  gabapentin: 3600,
  acetaminophen: 3000,
  ibuprofen: 2400,
  naproxen: 1500,
};

// Beers list — high-risk in elderly (≥65)
const BEERS_AVOID = new Set([
  "diphenhydramine", "diazepam", "alprazolam", "amitriptyline",
  "chlorpheniramine", "cyclobenzaprine", "meperidine", "indomethacin",
  "ketorolac", "promethazine",
]);

// Pregnancy category D/X — avoid in pregnancy / women of childbearing age
const TERATOGENIC = new Set([
  "lisinopril", "enalapril", "captopril", "ramipril", "losartan", "valsartan",
  "atorvastatin", "simvastatin", "rosuvastatin", "pravastatin",
  "warfarin", "isotretinoin", "methotrexate", "leflunomide", "valproate",
  "phenytoin", "carbamazepine", "topiramate",
  "ibuprofen", "naproxen", // 3rd-trimester risk
]);

// Renal dose adjustment required
const RENAL_CAUTION = new Set([
  "metformin", "gabapentin", "lisinopril", "enalapril",
  "atenolol", "allopurinol", "ranitidine", "famotidine",
  "ciprofloxacin", "levofloxacin", "vancomycin",
]);

// Drug class for duplicate-therapy checking
const DRUG_CLASS: Record<string, string> = {
  lisinopril: "ACEi", enalapril: "ACEi", captopril: "ACEi", ramipril: "ACEi",
  losartan: "ARB", valsartan: "ARB", olmesartan: "ARB", irbesartan: "ARB",
  atorvastatin: "statin", simvastatin: "statin", rosuvastatin: "statin", pravastatin: "statin",
  omeprazole: "PPI", pantoprazole: "PPI", esomeprazole: "PPI", lansoprazole: "PPI",
  metoprolol: "betaBlocker", atenolol: "betaBlocker", carvedilol: "betaBlocker", bisoprolol: "betaBlocker",
  amlodipine: "CCB", nifedipine: "CCB", diltiazem: "CCB", verapamil: "CCB",
  ibuprofen: "NSAID", naproxen: "NSAID", meloxicam: "NSAID", celecoxib: "NSAID",
  hydrocodone: "opioid", oxycodone: "opioid", morphine: "opioid", codeine: "opioid",
  alprazolam: "benzo", diazepam: "benzo", lorazepam: "benzo", clonazepam: "benzo",
};

function norm(s: string): string {
  return (s || "").toLowerCase().split(/[\s/]/)[0].trim();
}

function parseDosageMg(d: string): number | null {
  const m = d.match(/([\d.]+)\s*(mcg|mg|g)?/i);
  if (!m) return null;
  let v = parseFloat(m[1]);
  const unit = (m[2] || "mg").toLowerCase();
  if (unit === "mcg") v = v / 1000;
  if (unit === "g") v = v * 1000;
  return v;
}

function parseDailyMultiplier(freq: string): number {
  const f = (freq || "").toLowerCase();
  if (/once|qd|daily|q\s*24/.test(f)) return 1;
  if (/twice|bid|q\s*12/.test(f)) return 2;
  if (/three|tid|q\s*8/.test(f)) return 3;
  if (/four|qid|q\s*6/.test(f)) return 4;
  if (/every\s*4/.test(f)) return 6;
  if (/weekly|qweek/.test(f)) return 1 / 7;
  return 1;
}

function classOf(med: string): string | null {
  return DRUG_CLASS[norm(med)] || null;
}

function hasCondition(history: string[] | undefined, terms: string[]): boolean {
  if (!history?.length) return false;
  const h = history.map(x => x.toLowerCase()).join(" | ");
  return terms.some(t => h.includes(t.toLowerCase()));
}

/** Evaluate dose & safety rules; returns ordered findings (critical first). */
export function evaluateSafety(ctx: DoseContext): SafetyFinding[] {
  const findings: SafetyFinding[] = [];
  const med = norm(ctx.medicationName);
  if (!med) return findings;

  // 1. Max daily dose
  const dose = parseDosageMg(ctx.dosage);
  const perDay = dose !== null ? dose * parseDailyMultiplier(ctx.frequency) : null;
  const maxDaily = MAX_DAILY_MG[med];
  if (perDay !== null && maxDaily && perDay > maxDaily) {
    findings.push({
      ruleId: `dose-max-${med}`,
      title: "Exceeds maximum daily dose",
      detail: `${ctx.medicationName} ~${perDay.toFixed(1)}mg/day exceeds recommended max ${maxDaily}mg/day.`,
      severity: "critical",
      category: "dose",
    });
  }

  // 2. Geriatric (Beers)
  if (ctx.ageYears !== undefined && ctx.ageYears >= 65 && BEERS_AVOID.has(med)) {
    findings.push({
      ruleId: `beers-${med}`,
      title: "Beers list — high risk in elderly",
      detail: `${ctx.medicationName} is on the Beers list for adults ≥65 (patient age ${ctx.ageYears}). Consider a safer alternative.`,
      severity: "warning",
      category: "geriatric",
    });
  }

  // 3. Pediatric (very rough flag)
  if (ctx.ageYears !== undefined && ctx.ageYears < 12 &&
      ["aspirin", "tetracycline", "doxycycline", "ciprofloxacin"].includes(med)) {
    findings.push({
      ruleId: `pediatric-${med}`,
      title: "Contraindicated or cautioned in children",
      detail: `${ctx.medicationName} is generally avoided in patients under 12 (patient age ${ctx.ageYears}).`,
      severity: "critical",
      category: "age",
    });
  }

  // 4. Pregnancy / childbearing potential
  if (TERATOGENIC.has(med) && (ctx.gender || "").toLowerCase().startsWith("f") &&
      ctx.ageYears !== undefined && ctx.ageYears >= 12 && ctx.ageYears <= 55) {
    findings.push({
      ruleId: `teratogen-${med}`,
      title: "Teratogenic risk — female of reproductive age",
      detail: `${ctx.medicationName} carries fetal harm risk (Category D/X). Confirm pregnancy status and counsel on contraception.`,
      severity: "critical",
      category: "pregnancy",
    });
  }

  // 5. Renal caution by history
  if (RENAL_CAUTION.has(med) &&
      hasCondition(ctx.medicalHistory, ["ckd", "chronic kidney", "renal insufficiency", "esrd", "dialysis"])) {
    findings.push({
      ruleId: `renal-${med}`,
      title: "Renal dose adjustment may be required",
      detail: `Patient history suggests renal impairment. ${ctx.medicationName} requires dose adjustment or alternative.`,
      severity: "warning",
      category: "renal",
    });
  }

  // 6. Duplicate therapy
  const cls = classOf(med);
  if (cls && ctx.activeMedications?.length) {
    const dup = ctx.activeMedications.find(m => {
      const n = norm(m.name);
      return n !== med && classOf(n) === cls;
    });
    if (dup) {
      findings.push({
        ruleId: `duplicate-${cls}`,
        title: `Duplicate therapy — ${cls}`,
        detail: `Patient already takes ${dup.name} (${cls}). Prescribing ${ctx.medicationName} duplicates therapy.`,
        severity: "warning",
        category: "duplicate",
      });
    }
  }

  const order: SafetySeverity[] = ["critical", "warning", "info"];
  return findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
}

/** Compute age in years from a DOB. */
export function ageFromDob(dob?: Date | string | null): number | undefined {
  if (!dob) return undefined;
  const d = typeof dob === "string" ? new Date(dob) : dob;
  if (isNaN(d.getTime())) return undefined;
  const diff = Date.now() - d.getTime();
  return Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000));
}
