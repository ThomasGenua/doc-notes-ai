import { useEffect, useMemo, useState } from "react";
import { Dna, AlertTriangle, CheckCircle2, ShieldCheck, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  checkPgxForMedication,
  findPanelForPatient,
  rankSeverity,
  type PGxPanel,
  type PGxRule,
} from "@/utils/pgxRules";
import { fetchPgxPanels } from "@/lib/pgxPanels";
import type { Patient } from "@/types/medical";

interface Props {
  patient?: Patient | null;
  medicationName: string;
  /** Called whenever the matched rule set changes so parents can gate submission. */
  onFlagsChange?: (rules: PGxRule[]) => void;
}

type LoadState = "loading" | "ready" | "failed";

/**
 * Pharmacogenomics decision-support panel for the prescribing workflow.
 * Looks up the patient's most recent PGx panel and surfaces CPIC-aligned
 * recommendations for the medication being prescribed.
 *
 * Three states, kept distinct on purpose. "No panel on file" and "could not
 * check" read the same to a prescriber but mean opposite things, and both are
 * different from not having looked yet — this panel is read as clearance to
 * prescribe, so it must not show reassurance it has not earned.
 */
export function PgxAlertPanel({ patient, medicationName, onFlagsChange }: Props) {
  const [panels, setPanels] = useState<PGxPanel[]>([]);
  const [state, setState] = useState<LoadState>("loading");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { panels: loaded, error } = await fetchPgxPanels();
      if (cancelled) return;
      setPanels(loaded);
      setState(error ? "failed" : "ready");
    })();
    return () => { cancelled = true; };
  }, []);

  const patientName = patient ? `${patient.firstName} ${patient.lastName}` : undefined;
  const panel = useMemo(() => findPanelForPatient(panels, patientName), [panels, patientName]);
  const flags = useMemo(
    () => checkPgxForMedication(panel, medicationName).sort((a, b) => rankSeverity(a.severity) - rankSeverity(b.severity)),
    [panel, medicationName]
  );

  useEffect(() => {
    onFlagsChange?.(flags);
  }, [flags, onFlagsChange]);

  if (!medicationName) return null;

  if (state === "loading") {
    return (
      <div className="bg-card border border-border rounded-xl p-4 flex items-center gap-3">
        <Loader2 className="w-5 h-5 text-muted-foreground animate-spin" />
        <div className="text-sm text-muted-foreground">Checking for a pharmacogenomic panel…</div>
      </div>
    );
  }

  if (state === "failed") {
    return (
      <div className="bg-destructive/10 border border-destructive rounded-xl p-4 flex items-center gap-3">
        <AlertTriangle className="w-5 h-5 text-destructive" />
        <div className="text-sm text-foreground">
          Could not check pharmacogenomic panels. This is not a statement that none exists — no gene-drug screening has
          been performed for {medicationName}.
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
