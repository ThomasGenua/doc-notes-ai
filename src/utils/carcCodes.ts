// Claim Adjustment Reason Codes (CARC) → human description + suggested workqueue action
export type SuggestedAction = "writeoff" | "patient_bill" | "appeal" | "resubmit" | "review";

export interface CarcEntry {
  description: string;
  action: SuggestedAction;
}

export const CARC_MAP: Record<string, CarcEntry> = {
  "1":   { description: "Deductible amount", action: "patient_bill" },
  "2":   { description: "Coinsurance amount", action: "patient_bill" },
  "3":   { description: "Co-payment amount", action: "patient_bill" },
  "4":   { description: "Procedure code inconsistent with modifier", action: "resubmit" },
  "5":   { description: "Procedure code inconsistent with place of service", action: "resubmit" },
  "11":  { description: "Diagnosis inconsistent with procedure", action: "resubmit" },
  "16":  { description: "Claim/service lacks information or has submission errors", action: "resubmit" },
  "18":  { description: "Exact duplicate claim/service", action: "writeoff" },
  "22":  { description: "Care may be covered by another payer (COB)", action: "review" },
  "27":  { description: "Expenses incurred after coverage terminated", action: "patient_bill" },
  "29":  { description: "Time limit for filing has expired", action: "writeoff" },
  "31":  { description: "Patient cannot be identified as our insured", action: "review" },
  "45":  { description: "Charge exceeds fee schedule / contractual adjustment", action: "writeoff" },
  "50":  { description: "Non-covered — not deemed medical necessity", action: "appeal" },
  "55":  { description: "Procedure/treatment deemed experimental/investigational", action: "appeal" },
  "96":  { description: "Non-covered charge(s)", action: "appeal" },
  "97":  { description: "Benefit included in payment for another service", action: "writeoff" },
  "109": { description: "Claim not covered by this payer / contractor", action: "resubmit" },
  "119": { description: "Benefit maximum has been reached", action: "patient_bill" },
  "151": { description: "Payment adjusted — information does not support level/frequency", action: "appeal" },
  "167": { description: "Diagnosis is not covered", action: "appeal" },
  "197": { description: "Precertification/authorization absent", action: "appeal" },
  "204": { description: "Service not covered under patient's current benefit plan", action: "patient_bill" },
};

export function classifyAdjustments(adjustments: Array<{ reasonCode: string; amount: number }>): {
  primaryCode?: string;
  description?: string;
  action: SuggestedAction;
} {
  if (!adjustments || adjustments.length === 0) return { action: "review" };
  // Pick the largest non-patient-responsibility adjustment
  const sorted = [...adjustments].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  for (const adj of sorted) {
    const entry = CARC_MAP[adj.reasonCode];
    if (entry) return { primaryCode: adj.reasonCode, description: entry.description, action: entry.action };
  }
  return { primaryCode: sorted[0].reasonCode, action: "review" };
}

export function getCarcDescription(code: string): string {
  return CARC_MAP[code]?.description ?? `CARC ${code}`;
}
