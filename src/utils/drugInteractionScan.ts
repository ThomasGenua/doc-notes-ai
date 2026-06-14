import { supabase } from "@/integrations/supabase/client";

export interface DDIInteraction {
  drugs: [string, string];
  severity: "major" | "moderate" | "minor";
  description: string;
  recommendation: string;
}

export interface DDIScanResult {
  noInteractions: boolean;
  interactions: DDIInteraction[];
  error?: string;
}

/**
 * Scan a list of medications (existing + proposed new) for drug-drug interactions
 * by calling the `drug-interaction` edge function. Dedupes drug names and
 * sorts results by severity (major → moderate → minor) before returning.
 */
export async function scanDrugInteractions(
  medications: string[]
): Promise<DDIScanResult> {
  const unique = Array.from(
    new Set(
      medications
        .map((m) => m.trim())
        .filter(Boolean)
        .map((m) => m.replace(/\s+\d.*$/, "")) // strip dose suffix
    )
  );

  if (unique.length < 2) {
    return { noInteractions: true, interactions: [] };
  }

  const { data, error } = await supabase.functions.invoke("drug-interaction", {
    body: { medications: unique },
  });

  if (error) {
    return {
      noInteractions: false,
      interactions: [],
      error: error.message,
    };
  }

  const rank: Record<string, number> = { major: 0, moderate: 1, minor: 2 };
  const list: DDIInteraction[] = Array.isArray(data?.interactions)
    ? data.interactions
    : [];
  list.sort(
    (a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9)
  );

  return {
    noInteractions: list.length === 0,
    interactions: list,
  };
}
