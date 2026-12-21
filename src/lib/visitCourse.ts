export interface VisitCourse {
  visits: Array<{ id: string; at: string; label: string; body: string }>;
  pending: Array<{ id: string; kind: string; label: string; due: string | null }>;
  prescriptions: Array<{
    id: string;
    at: string;
    name: string;
    dosage: string | null;
    frequency: string | null;
    status: string | null;
  }>;
  partial: boolean;
}

const key = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

// Keep the actual sentence for review. Treat omitted text only as an absence
// in this document. Do not assign start/stop dates or symptom resolution.
export function courseEntries(visits: VisitCourse['visits'], search: string) {
  const term = key(search);
  const lines = visits.map((v) =>
    v.body
      .split(/\n+|(?<=[.!?])\s+/u)
      .map((s) => s.trim())
      .filter((s) => s && (!term || key(s).includes(term))),
  );
  return visits.map((visit, i) => {
    const prior = lines[i + 1];
    const before = new Set(prior?.map(key));
    const after = new Set(lines[i].map(key));
    return {
      ...visit,
      matches: lines[i],
      added: prior ? lines[i].filter((s) => !before.has(key(s))) : [],
      absent: prior?.filter((s) => !after.has(key(s))) ?? [],
    };
  });
}

// Repeated orders are not evidence of adherence. Compare only identical
// medication labels and present the full recorded attributes for both orders.
export function prescriptionChanges(rows: VisitCourse['prescriptions']) {
  type Order = VisitCourse['prescriptions'][number];
  const latest = new Map<string, Order>();
  const changes: Array<{ earlier: Order; newer: Order }> = [];
  for (const earlier of rows) {
    const name = key(earlier.name);
    const newer = latest.get(name);
    if (
      newer &&
      name &&
      newer.at !== earlier.at &&
      (newer.dosage !== earlier.dosage ||
        newer.frequency !== earlier.frequency ||
        newer.status !== earlier.status)
    ) {
      changes.push({ earlier, newer });
    }
    latest.set(name, earlier);
  }
  return changes;
}
