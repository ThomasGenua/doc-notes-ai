import { useEffect, useMemo, useState } from "react";
import { Dna, AlertTriangle, CheckCircle2, ShieldCheck, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  checkPgxForMedication,
  findPanelForPatient,
  mapPgxPanelRow,
  rankSeverity,
  type PGxPanel,
  type PGxPanelRow,
  type PGxRule,
} from "@/utils/pgxRules";
import type { Patient } from "@/types/medical";

export interface PgxCheckState {
  /** Gene-drug rules matched for this medication. Empty while loading or on failure. */
  flags: PGxRule[];
  /**
   * The panel lookup did not complete, so no gene-drug screening was performed
   * at all. Distinct from `flags: []`, which means a screening ran and found
   * nothing. The parent must not treat the two alike: one is a clean result,
   * the other is an absent one.
   */
  unavailable: boolean;
}

interface Props {
  patient?: Patient | null;
  medicationName: string;
  /**
   * Called whenever the check result changes so parents can gate submission.
   * Must be referentially stable (useCallback) — it is an effect dependency.
   */
  onCheckChange?: (state: PgxCheckState) => void;
}

type FetchStatus = "loading" | "ready" | "error";

/**
 * Pharmacogenomics decision-support panel for the prescribing workflow.
 * Looks up the patient's most recent PGx panel from public.pgx_panels by
 * patients(id) and surfaces CPIC-aligned recommendations for the medication
 * being prescribed. Panels previously came from localStorage and were matched
 * to the patient by their typed name, which put unencrypted genetic results
 * outside RLS and the audit trail, and meant two similarly named patients
 * could share genotype-driven prescribing alerts.
 */
export function PgxAlertPanel({ patient, medicationName, onCheckChange }: Props) {
  const { user } = useAuth();
  const [panel, setPanel] = useState<PGxPanel | undefined>(undefined);
  const [status, setStatus] = useState<FetchStatus>("loading");
  const patientId = patient?.id;

  useEffect(() => {
    let cancelled = false;
    if (!user) return;
    if (!patientId) {
      setPanel(undefined);
      setStatus("ready");
      return;
    }
    setStatus("loading");
    (async () => {
      // pgx_panels is not in the generated Supabase types yet, so the query
      // builder is cast the way other views here handle that.
      const { data, error } = await (supabase as any)
        .from("pgx_panels")
        .select("*")
        .eq("patient_id", patientId)
        .order("reported_at", { ascending: false });
      if (cancelled) return;
      if (error) {
        setPanel(undefined);
        setStatus("error");
        return;
      }
      const panels = ((data || []) as PGxPanelRow[]).map(mapPgxPanelRow);
      setPanel(findPanelForPatient(panels, patientId));
      setStatus("ready");
    })();
    return () => {
      cancelled = true;
    };
  }, [patientId, user]);

  const flags = useMemo(
    () =>
      status === "ready"
        ? checkPgxForMedication(panel, medicationName).sort((a, b) => rankSeverity(a.severity) - rankSeverity(b.severity))
        : [],
    [panel, medicationName, status]
  );

  // Memoised so the effect below fires on a real change rather than on every
  // render. `unavailable` is reported only once the lookup has actually
  // failed — while loading it is false, so a prescriber is not asked to
  // acknowledge a missing check that is merely still in flight.
  const checkState = useMemo<PgxCheckState>(
    () => ({ flags, unavailable: status === "error" }),
    [flags, status],
  );

  useEffect(() => {
    onCheckChange?.(checkState);
  }, [checkState, onCheckChange]);

  if (!medicationName) return null;

  if (status === "loading") {
    return (
      <div className="bg-card border border-border rounded-xl p-4 flex items-center gap-3">
        <Loader2 className="w-5 h-5 text-muted-foreground animate-spin" />
        <div className="text-sm text-muted-foreground">Checking for a pharmacogenomic panel on file…</div>
      </div>
    );
  }

  // A failed lookup is not a clean result. Rendering the usual "no genetic
  // risks found" wording here would read as a completed safety check that
  // passed, so say plainly that the check did not run.
  if (status === "error") {
    return (
      <div className="bg-warning/10 border border-warning/50 rounded-xl p-4 flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-warning mt-0.5" />
        <div className="text-sm text-foreground">
          <span className="font-medium">Pharmacogenomic check could not be completed.</span>{" "}
          This patient's PGx panel could not be retrieved, so no gene–drug screening has been
          performed for {medicationName}. This is not a negative result — check the panel manually
          before prescribing.
        </div>
      </div>
    );
  }

  if (!panel) {
    return (
      <div className="bg-card border border-border rounded-xl p-4 flex items-center gap-3">
        <Dna className="w-5 h-5 text-muted-foreground" />
        <div className="text-sm text-muted-foreground">
          No pharmacogenomic panel on file for this patient. Order a PGx panel to enable gene-drug decision support.
        </div>
      </div>
    );
  }

  if (flags.length === 0) {
    return (
      <div className="bg-card border border-border rounded-xl p-4 flex items-center gap-3">
        <ShieldCheck className="w-5 h-5 text-primary" />
        <div className="text-sm text-muted-foreground">
          PGx panel reviewed ({panel.lab}, {new Date(panel.reportedAt).toLocaleDateString()}) — no known gene–drug
          interactions for {medicationName}.
        </div>
      </div>
    );
  }

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-medium text-foreground text-sm flex items-center gap-2">
          <Dna className="w-4 h-4 text-primary" /> Pharmacogenomic Alerts
        </h3>
        <Badge variant="outline">
          {flags.length} flag{flags.length === 1 ? "" : "s"}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        Based on {panel.lab} panel from {new Date(panel.reportedAt).toLocaleDateString()}.
      </p>
      <ul className="space-y-2">
        {flags.map((f, i) => {
          const sev = f.severity;
          const tone =
            sev === "high"
              ? "border-destructive/50 bg-destructive/5"
              : sev === "moderate"
              ? "border-warning/30 bg-warning/10"
              : "border-border bg-muted/30";
          const iconClass = sev === "high" ? "text-destructive" : sev === "moderate" ? "text-warning" : "text-muted-foreground";
          const matchingResult = panel.results.find((r) => r.gene === f.gene && r.phenotype === f.phenotype);
          return (
            <li key={i} className={`border rounded-md p-3 ${tone}`}>
              <div className="flex items-start gap-2">
                {sev === "high" ? (
                  <AlertTriangle className={`w-4 h-4 mt-0.5 ${iconClass}`} />
                ) : sev === "moderate" ? (
                  <AlertTriangle className={`w-4 h-4 mt-0.5 ${iconClass}`} />
                ) : (
                  <CheckCircle2 className={`w-4 h-4 mt-0.5 ${iconClass}`} />
                )}
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-foreground flex items-center gap-2 flex-wrap">
                    {f.gene} {matchingResult?.diplotype ?? ""} — {f.phenotype}
                    <Badge variant={sev === "high" ? "destructive" : "secondary"} className="text-[10px] capitalize">
                      {sev}
                    </Badge>
                    {f.source && (
                      <Badge variant="outline" className="text-[10px]">
                        {f.source}
                      </Badge>
                    )}
                  </div>
                  <div className="text-sm text-foreground mt-1">{f.recommendation}</div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
