import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { currentPracticeId } from "@/lib/practice";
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

  // Keyed on the id, not the user object: a provider that returns a fresh
  // object per render would otherwise re-run this on every render.
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) {
      setLoading(false);
      return;
    }

    let cancelled = false;

    void (async () => {
      // Through practice_members, which is how the schema actually links a
      // user to a practice. This used to filter `practices.owner_id`, a column
      // that has never existed — so the read returned a 500 every time, the
      // catch below turned it into the default, and no practice on any
      // deployment has ever had a jurisdiction other than the default.
      const practiceId = await currentPracticeId(userId);
      if (cancelled) return;

      if (!practiceId) {
        setCode(DEFAULT_JURISDICTION);
        setLoading(false);
        return;
      }

      const { data, error } = await supabase
        .from("practices")
        .select("country")
        .eq("id", practiceId)
        .limit(1);
      if (cancelled) return;

      // The default still stands when the read fails — it is the safer
      // direction, since the modules it withholds are the ones whose output
      // leaves the building. But the failure is logged rather than discarded:
      // silently defaulting forever is exactly how the broken query above
      // survived unnoticed.
      if (error) console.error("could not read the practice jurisdiction", error);

      setCode(jurisdictionOf(data?.[0]?.country).code);
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [userId]);

  return { code, jurisdiction: jurisdictionOf(code), loading };
}
