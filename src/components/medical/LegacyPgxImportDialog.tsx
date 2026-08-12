import { useState, useEffect, useMemo } from "react";
import { AlertTriangle, Dna, Loader2, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  readLegacyPgxPanels,
  forgetLegacyPgxPanel,
  type LegacyPgxPanel,
} from "@/lib/legacyPgxPanels";

interface PatientOption {
  id: string;
  name: string;
  dateOfBirth?: string | null;
}

interface LegacyPgxImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a panel lands in the database, so the list behind refreshes. */
  onImported: () => void;
}

/**
 * Moves pre-migration pharmacogenomic panels out of the browser, one at a time,
 * with a person confirming the patient for each.
 *
 * This is the screen phiStorage.ts said did not exist. Panels stored under
 * 'ehr_pgx_panels_v1' carry a typed patient *name*, and `pgx_panels` keys on
 * `patients(id)` — so they can be neither purged (destroying a clinician's only
 * copy of a genetic result) nor imported automatically (attaching that result
 * to a patient nobody chose).
 *
 * The one rule this screen exists to enforce: **no patient is ever
 * pre-selected from the stored name.** Matching genetic results to a patient by
 * name is precisely the defect `pgx_panels` was created to remove — two
 * patients whose names normalise alike would share genotype-driven prescribing
 * alerts, so one patient's DPYD Poor Metabolizer status could suppress a
 * fluorouracil warning on another's prescription. The name is shown as a label
 * to read; the clinician searches and chooses, and the choice is theirs.
 *
 * That is deliberately more work than a "match all" button would be. A button
 * like that would be used, and it would be wrong on exactly the cases that
 * matter most.
 */
export function LegacyPgxImportDialog({ open, onOpenChange, onImported }: LegacyPgxImportDialogProps) {
  const { user } = useAuth();
  const [panels, setPanels] = useState<LegacyPgxPanel[]>([]);
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [query, setQuery] = useState("");
  /** panel id -> chosen patient id. Never populated except by a click. */
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [activePanel, setActivePanel] = useState<string | null>(null);
  const [importing, setImporting] = useState<string | null>(null);

  useEffect(() => {
    if (open) setPanels(readLegacyPgxPanels());
  }, [open]);

  useEffect(() => {
    if (!open || !user?.id) return;
    void (async () => {
      const { data } = await supabase
        .from("patients")
        .select("id, first_name, last_name, date_of_birth")
        .order("last_name", { ascending: true });
      setPatients(
        (data ?? []).map((p: any) => ({
          id: p.id,
          name: `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim(),
          dateOfBirth: p.date_of_birth,
        })),
      );
    })();
  }, [open, user?.id]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return patients.slice(0, 8);
    return patients.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 8);
  }, [patients, query]);

  const importPanel = async (panel: LegacyPgxPanel) => {
    const patientId = chosen[panel.id];
    if (!patientId || !user?.id) return;

    setImporting(panel.id);
    const { error } = await supabase.from("pgx_panels").insert({
      patient_id: patientId,
      physician_id: user.id,
      lab: panel.lab || null,
      reported_at: panel.reportedAt || null,
      results: panel.results,
      notes: panel.notes ?? null,
    } as any);
    setImporting(null);

    if (error) {
      toast.error("Could not import this panel — it is still in this browser");
      return;
    }

    // Removed only after the row exists. Per panel, so unresolved ones survive.
    forgetLegacyPgxPanel(panel.id);
    setPanels((prev) => prev.filter((p) => p.id !== panel.id));
    toast.success("Panel imported and attached to the chosen patient");
    onImported();
  };

  const discardPanel = (panel: LegacyPgxPanel) => {
    forgetLegacyPgxPanel(panel.id);
    setPanels((prev) => prev.filter((p) => p.id !== panel.id));
    toast.success("Panel discarded from this browser");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Dna className="w-5 h-5 text-primary" />
            Import pharmacogenomic panels from this browser
          </DialogTitle>
          <DialogDescription>
            These were saved before panels were keyed to a patient record. They exist only in this
            browser — outside the audit trail, and readable by anyone who uses this machine. Choose
            the patient each one belongs to.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-md border border-warning/40 bg-warning/10 p-3 flex gap-2 text-sm">
          <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">The stored name is not a match.</p>
            <p className="text-muted-foreground">
              It is what someone typed at the time. Genotype drives prescribing alerts, so a panel
              attached to the wrong patient can suppress a warning on a real prescription — confirm
              the patient rather than assuming the name is right.
            </p>
          </div>
        </div>

        {panels.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4">
            Nothing left to import from this browser.
          </p>
        ) : (
          <div className="space-y-3">
            {panels.map((panel) => {
              const selected = patients.find((p) => p.id === chosen[panel.id]);
              return (
                <div key={panel.id} className="rounded-lg border border-border p-3 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm">
                        <span className="text-muted-foreground">Stored name: </span>
                        <span className="font-medium">{panel.patientName || "(blank)"}</span>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {panel.lab || "Lab not recorded"}
                        {panel.reportedAt ? ` · reported ${panel.reportedAt}` : ""}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {panel.results.map((r, i) => (
                        <Badge key={i} variant="secondary" className="font-mono text-xs">
                          {r.gene} {r.diplotype} · {r.phenotype}
                        </Badge>
                      ))}
                    </div>
                  </div>

                  {activePanel === panel.id ? (
                    <div className="space-y-2">
                      <div className="relative">
                        <Search className="w-4 h-4 absolute left-2 top-2.5 text-muted-foreground" />
                        <Input
                          autoFocus
                          className="pl-8"
                          placeholder="Search your patients by name…"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                      </div>
                      <div className="max-h-40 overflow-y-auto rounded-md border border-border divide-y divide-border">
                        {matches.length === 0 ? (
                          <p className="text-sm text-muted-foreground p-3">No patient matches.</p>
                        ) : (
                          matches.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              className="w-full text-left p-2 text-sm hover:bg-muted"
                              onClick={() => {
                                setChosen((prev) => ({ ...prev, [panel.id]: p.id }));
                                setActivePanel(null);
                                setQuery("");
                              }}
                            >
                              {p.name}
                              {p.dateOfBirth && (
                                <span className="text-muted-foreground text-xs"> · {p.dateOfBirth}</span>
                              )}
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => { setActivePanel(panel.id); setQuery(""); }}
                      >
                        {selected ? `Patient: ${selected.name}` : "Choose patient"}
                      </Button>

                      <Button
                        size="sm"
                        disabled={!selected || importing === panel.id}
                        onClick={() => void importPanel(panel)}
                      >
                        {importing === panel.id && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                        Import to chart
                      </Button>

                      {/* Discarding is offered because some of these are test
                          entries from before the table existed, and the only
                          alternative is leaving genetic data in a browser
                          forever. It is per panel and never bulk. */}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-muted-foreground ml-auto"
                        onClick={() => discardPanel(panel)}
                      >
                        <Trash2 className="w-4 h-4 mr-1" />Discard
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
