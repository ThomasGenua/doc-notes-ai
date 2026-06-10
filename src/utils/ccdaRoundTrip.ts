// C-CDA round-trip validation: export → re-import → diff fields.
// Identifies data loss across the serialize/parse boundary.

import { parseCCDA, type CCDAData } from "./ccdaImporter";

export interface RoundTripDiff {
  field: string;
  expected: string;
  actual: string;
  status: "match" | "mismatch" | "missing";
}

export interface RoundTripReport {
  totalChecks: number;
  matches: number;
  mismatches: number;
  missing: number;
  fidelityScore: number; // 0-100
  diffs: RoundTripDiff[];
}

export interface RoundTripSource {
  patient: { firstName: string; lastName: string; dob?: string; gender?: string };
  problems: { name: string; code?: string }[];
  medications: { name: string }[];
  allergies: { substance: string }[];
  immunizations: { vaccine: string; date?: string }[];
  labResults: { testName: string; value?: string; unit?: string }[];
}

function cmp(field: string, expected: string, actual: string, diffs: RoundTripDiff[]) {
  const e = (expected || "").trim();
  const a = (actual || "").trim();
  if (!e && !a) return;
  if (!a) diffs.push({ field, expected: e, actual: "", status: "missing" });
  else if (e.toLowerCase() === a.toLowerCase()) diffs.push({ field, expected: e, actual: a, status: "match" });
  else diffs.push({ field, expected: e, actual: a, status: "mismatch" });
}

/** Compare the originating data with what the CCDA parser recovers from generated XML. */
export function compareRoundTrip(source: RoundTripSource, xml: string): RoundTripReport {
  const parsed: CCDAData | null = parseCCDA(xml);
  const diffs: RoundTripDiff[] = [];

  if (!parsed) {
    return { totalChecks: 1, matches: 0, mismatches: 1, missing: 0, fidelityScore: 0,
      diffs: [{ field: "document", expected: "valid CCDA", actual: "parse failed", status: "mismatch" }] };
  }

  cmp("patient.firstName", source.patient.firstName, parsed.patient.firstName, diffs);
  cmp("patient.lastName", source.patient.lastName, parsed.patient.lastName, diffs);
  cmp("patient.dob", source.patient.dob || "", parsed.patient.dob, diffs);
  cmp("patient.gender", source.patient.gender || "", parsed.patient.gender, diffs);

  source.problems.forEach((p, i) => {
    const match = parsed.problems.find(x => x.name.toLowerCase() === p.name.toLowerCase());
    cmp(`problem[${i}].name`, p.name, match?.name || "", diffs);
    if (p.code) cmp(`problem[${i}].code`, p.code, match?.code || "", diffs);
  });

  source.medications.forEach((m, i) => {
    const match = parsed.medications.find(x => x.name.toLowerCase().includes(m.name.toLowerCase().split(" ")[0]));
    cmp(`medication[${i}].name`, m.name, match?.name || "", diffs);
  });

  source.allergies.forEach((a, i) => {
    const match = parsed.allergies.find(x => x.substance.toLowerCase().includes(a.substance.toLowerCase()));
    cmp(`allergy[${i}].substance`, a.substance, match?.substance || "", diffs);
  });

  source.immunizations.forEach((im, i) => {
    const match = parsed.immunizations.find(x => x.vaccine.toLowerCase().includes(im.vaccine.toLowerCase().split(" ")[0]));
    cmp(`immunization[${i}].vaccine`, im.vaccine, match?.vaccine || "", diffs);
  });

  source.labResults.forEach((l, i) => {
    const match = parsed.labResults.find(x => x.testName.toLowerCase().includes(l.testName.toLowerCase().split(" ")[0]));
    cmp(`lab[${i}].testName`, l.testName, match?.testName || "", diffs);
    if (l.value) cmp(`lab[${i}].value`, l.value, match?.value || "", diffs);
  });

  const matches = diffs.filter(d => d.status === "match").length;
  const mismatches = diffs.filter(d => d.status === "mismatch").length;
  const missing = diffs.filter(d => d.status === "missing").length;
  const total = diffs.length || 1;
  const fidelityScore = Math.round((matches / total) * 100);

  return { totalChecks: total, matches, mismatches, missing, fidelityScore, diffs };
}
