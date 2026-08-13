import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  DEFAULT_JURISDICTION,
  jurisdictionOf,
  type Jurisdiction,
  type JurisdictionCode,
} from "@/lib/jurisdiction";

/**
 * The practice's billing jurisdiction, from the database.
 *
 * Deliberately not `useCountry`, which keeps the same idea in localStorage.
 * Which country a practice bills in is a fact about the practice, not a
 * preference of whoever is sitting at the workstation — two clinicians in one
 * clinic cannot meaningfully disagree about it, and a fresh browser must not
 * default a Canadian clinic into a US revenue cycle.
 *
 * `useCountry` still owns display units and date formats, which genuinely are
 * per-user preferences. This owns what exists.
 *
 * While loading it reports the default rather than "unknown". Every consumer is
 * deciding whether to show a screen, and flickering a US billing menu into view
 * for a moment on a Canadian practice is the exact thing this is for.
 */
export function usePracticeJurisdiction(): {
  code: JurisdictionCode;
  jurisdiction: Jurisdiction;
  loading: boolean;
} {
  const { user } = useAuth();
  const [code, setCode] = useState<JurisdictionCode>(DEFAULT_JURISDICTION);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    void supabase
      .from("practices")
      .select("country")
      .eq("owner_id", user.id)
      .limit(1)
      .then(({ data }) => {
        if (cancelled) return;
        // No practice row yet, or the read failed: the default stands. It is
        // the safer direction — the modules it withholds are the ones whose
        // output leaves the building.
        const row = data?.[0] as { country?: string } | undefined;
        setCode(jurisdictionOf(row?.country).code);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  return { code, jurisdiction: jurisdictionOf(code), loading };
}
