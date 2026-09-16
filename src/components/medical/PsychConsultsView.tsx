import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Stethoscope, User, Loader2, CheckCircle, FileText } from "lucide-react";
import { format } from "date-fns";
import { BehavioralNoteTemplatePicker } from "./BehavioralNoteTemplatePicker";

interface Row {
  id: string;
  patient_id: string;
  physician_id: string;
  caseload_id: string | null;
  status: string;
  recommendation: string | null;
  medication_adjustment: string | null;
  follow_up_plan: string | null;
  review_date: string | null;
  created_at: string;
  patient_name?: string;
}

export function PsychConsultsView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Record<string, { rec: string; med: string; plan: string }>>({});
  const [templateFor, setTemplateFor] = useState<Row | null>(null);

  useEffect(() => {
    if (user) fetchData();
  }, [user]);

  async function fetchData() {
    if (!user) return;
    setLoading(true);
    const { data } = await supabase
      .from("psych_consult_reviews")
      .select("*, patients(first_name, last_name)")
      .eq("physician_id", user.id)
      .order("created_at", { ascending: false });
    setRows(
      (data || []).map((r: any) => ({
        ...r,
        patient_name: r.patients ? `${r.patients.first_name} ${r.patients.last_name}` : undefined,
      })),
    );
    setLoading(false);
  }

  async function complete(row: Row) {
    const d = draft[row.id] || { rec: row.recommendation || "", med: "", plan: "" };
    // This is the review itself — recommendation, medication adjustment,
    // follow-up plan. It was written unchecked while the caseload flag below
    // was checked, so a failure here followed by a success there cleared the
    // patient from the escalation queue with no review on record and
    // reported "saved".
    const { error: reviewError } = await supabase
      .from("psych_consult_reviews")
      .update({
        status: "completed",
        review_date: new Date().toISOString(),
        recommendation: d.rec || row.recommendation,
        medication_adjustment: d.med || null,
        follow_up_plan: d.plan || null,
      })
      .eq("id", row.id);
    if (reviewError) {
      toast({
        title: "Consult review not saved",
        description: reviewError.message,
        variant: "destructive",
      });
      return;
    }
    if (row.caseload_id) {
      // Clears the "awaiting consult" flag the caseload view sorts on. Silently
      // failing leaves a reviewed patient sitting in the escalation queue, which
      // is the safer direction but still wrong to report as saved.
      const { error } = await supabase
        .from("bhm_caseload")
        .update({ psychiatric_consult_needed: false })
        .eq("id", row.caseload_id);
      if (error) {
        toast({
          title: "Review saved, but the caseload flag did not clear",
          description: `${error.message}. This patient will still show as awaiting a consult.`,
          variant: "destructive",
        });
        fetchData();
        return;
      }
    }
    toast({ title: "Consult review saved" });
    fetchData();
  }

  const pending = rows.filter((r) => r.status !== "completed");
  const done = rows.filter((r) => r.status === "completed");

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="border-b bg-card px-4 py-3 md:px-6 md:py-4">
        <div className="flex items-center gap-3">
          <Stethoscope className="w-5 h-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold">Psychiatric Consultant Caseload</h1>
            <p className="text-xs text-muted-foreground">Cases flagged as not improving or escalated by the care manager</p>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
          </div>
        ) : (
          <>
            <section>
              <h2 className="text-sm font-medium mb-3 text-muted-foreground">
                Pending review ({pending.length})
              </h2>
              {pending.length === 0 ? (
                <p className="text-sm text-muted-foreground">No consults pending.</p>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {pending.map((r) => (
                    <Card key={r.id} className="border-destructive/40">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-base flex items-center gap-2">
                          <User className="w-4 h-4 text-muted-foreground" />
                          <span className="truncate">{r.patient_name || "Unknown"}</span>
                          <Badge variant="destructive" className="ml-auto">Pending</Badge>
                        </CardTitle>
                        <p className="text-xs text-muted-foreground">
                          Requested {format(new Date(r.created_at), "MMM d, yyyy")}
                        </p>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        {r.recommendation && (
                          <p className="text-sm">
                            <span className="font-medium">Reason: </span>
                            {r.recommendation}
                          </p>
                        )}
                        <div className="flex justify-end">
                          <Button size="sm" variant="outline" onClick={() => setTemplateFor(r)}>
                            <FileText className="w-3.5 h-3.5 mr-1" /> Insert template
                          </Button>
                        </div>
                        <div className="space-y-2">
                          <Textarea
                            placeholder="Consultant recommendation..."
                            value={draft[r.id]?.rec ?? ""}
                            onChange={(e) =>
                              setDraft((p) => ({ ...p, [r.id]: { ...(p[r.id] || { rec: "", med: "", plan: "" }), rec: e.target.value } }))
                            }
                          />
                          <Textarea
                            placeholder="Medication adjustments..."
                            value={draft[r.id]?.med ?? ""}
                            onChange={(e) =>
                              setDraft((p) => ({ ...p, [r.id]: { ...(p[r.id] || { rec: "", med: "", plan: "" }), med: e.target.value } }))
                            }
                          />
                          <Textarea
                            placeholder="Follow-up plan..."
                            value={draft[r.id]?.plan ?? ""}
                            onChange={(e) =>
                              setDraft((p) => ({ ...p, [r.id]: { ...(p[r.id] || { rec: "", med: "", plan: "" }), plan: e.target.value } }))
                            }
                          />
                        </div>
                        <Button size="sm" onClick={() => complete(r)} className="w-full">
                          <CheckCircle className="w-4 h-4 mr-2" /> Complete review
                        </Button>

                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h2 className="text-sm font-medium mb-3 text-muted-foreground">
                Completed ({done.length})
              </h2>
              <div className="space-y-2">
                {done.slice(0, 20).map((r) => (
                  <Card key={r.id}>
                    <CardContent className="py-3 px-4 flex flex-col md:flex-row md:items-center gap-2">
                      <span className="font-medium flex-1">{r.patient_name}</span>
                      <span className="text-xs text-muted-foreground">
                        {r.review_date && format(new Date(r.review_date), "MMM d, yyyy")}
                      </span>
                      <Badge variant="outline">Completed</Badge>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          </>
        )}
      </div>

      <BehavioralNoteTemplatePicker
        open={!!templateFor}
        onOpenChange={(o) => !o && setTemplateFor(null)}
        patientId={templateFor?.patient_id}
        patientName={templateFor?.patient_name}
        defaultCategory="psych-consult"
        onApplyConsultDraft={(fields) => {
          if (!templateFor) return;
          setDraft((p) => ({ ...p, [templateFor.id]: fields }));
        }}
      />
    </div>
  );
}

export default PsychConsultsView;
