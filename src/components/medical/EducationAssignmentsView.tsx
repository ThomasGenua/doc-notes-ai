import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BookOpen, Send, CheckCircle2, Clock, AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  readLegacyEducationAssignments,
  forgetLegacyEducationAssignment,
  type LegacyEducationAssignment,
} from "@/lib/legacyEducationAssignments";

interface Assignment {
  id: string;
  patientId: string;
  patientName: string;
  handoutTitle: string;
  language: string;
  diagnosis: string;
  assignedAt: string;
  acknowledgedAt?: string;
}

interface PatientOption {
  id: string;
  name: string;
}

/** Maps a row plus its joined patient to what this screen renders. */
function toAssignment(row: any): Assignment {
  const p = row.patients;
  return {
    id: row.id,
    patientId: row.patient_id,
    patientName: p ? `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() : "Unknown patient",
    handoutTitle: row.handout_title,
    language: row.language,
    diagnosis: row.handout_code ?? "",
    assignedAt: row.assigned_at,
    ...(row.acknowledged_at ? { acknowledgedAt: row.acknowledged_at } : {}),
  };
}

const HANDOUTS = [
  { id: "dm2", title: "Living with Type 2 Diabetes", dx: "E11.9" },
  { id: "htn", title: "Managing High Blood Pressure", dx: "I10" },
  { id: "asthma", title: "Asthma Action Plan", dx: "J45.909" },
  { id: "anxiety", title: "Understanding Anxiety", dx: "F41.9" },
  { id: "warfarin", title: "Warfarin Safety Guide", dx: "Z79.01" },
  { id: "lowback", title: "Low Back Pain Exercises", dx: "M54.5" },
  { id: "copd", title: "COPD Self-Management", dx: "J44.9" },
  { id: "chf", title: "Heart Failure Daily Care", dx: "I50.9" },
];

const LANGUAGES = ["English", "Spanish", "Mandarin", "Vietnamese", "Arabic", "French"];

export function EducationAssignmentsView() {
  const { user } = useAuth();
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [patientId, setPatientId] = useState("");
  const [handoutId, setHandoutId] = useState(HANDOUTS[0].id);
  const [language, setLanguage] = useState("English");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [legacy, setLegacy] = useState<LegacyEducationAssignment[]>([]);
  const [legacyTarget, setLegacyTarget] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("education_assignments")
      .select("*, patients(first_name, last_name)")
      .order("assigned_at", { ascending: false });
    if (error) toast.error("Could not load education assignments");
    else setAssignments((data ?? []).map(toAssignment));
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setLegacy(readLegacyEducationAssignments()); }, []);

  useEffect(() => {
    if (!user?.id) return;
    void (async () => {
      const { data } = await supabase
        .from("patients")
        .select("id, first_name, last_name")
        .order("last_name", { ascending: true });
      setPatients((data ?? []).map((p: any) => ({
        id: p.id,
        name: `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim(),
      })));
    })();
  }, [user?.id]);

  /**
   * Records an assignment against a real patient.
   *
   * The patient used to be a free-text name, which is why the legacy rows
   * cannot be imported without a human: a typed name is not an identity. This
   * form now picks from the clinician's own patients, so every new row carries
   * a patients(id) from the start.
   */
  const assign = async () => {
    if (!patientId) {
      toast.error("Choose a patient");
      return;
    }
    const h = HANDOUTS.find((x) => x.id === handoutId)!;
    setSaving(true);
    const { error } = await supabase.from("education_assignments").insert({
      patient_id: patientId,
      physician_id: user?.id ?? null,
      handout_title: h.title,
      handout_code: h.dx,
      language,
    });
    setSaving(false);

    if (error) {
      toast.error("Could not record the assignment");
      return;
    }
    // Nothing reaches the patient: no portal screen reads this table. It is the
    // clinician's record of what they handed over, so it says that rather than
    // implying a delivery.
    toast.success("Recorded — give or print the handout for the patient");
    setPatientId("");
    void load();
  };

  const acknowledge = async (id: string) => {
    const { error } = await supabase
      .from("education_assignments")
      .update({ acknowledged_at: new Date().toISOString() })
      .eq("id", id);
    if (error) toast.error("Could not update the assignment");
    else { toast.success("Marked as acknowledged"); void load(); }
  };

  /**
   * Moves one pre-migration row onto a chart.
   *
   * Same rule as the pharmacogenomic import: the stored name is shown as a
   * label and the clinician chooses the patient. A handout recorded against the
   * wrong chart is a diagnosis attributed to someone who may not have it, which
   * is not a thing to guess at from a string.
   */
  const importLegacy = async (row: LegacyEducationAssignment) => {
    const target = legacyTarget[row.id];
    if (!target) return;

    setImporting(row.id);
    const { error } = await supabase.from("education_assignments").insert({
      patient_id: target,
      physician_id: user?.id ?? null,
      handout_title: row.handoutTitle,
      handout_code: row.diagnosis || null,
      language: row.language,
      assigned_at: row.assignedAt,
      acknowledged_at: row.acknowledgedAt ?? null,
    });
    setImporting(null);

    if (error) {
      toast.error("Could not import — it is still in this browser");
      return;
    }
    // Only after the row exists, and only this one.
    forgetLegacyEducationAssignment(row.id);
    setLegacy((prev) => prev.filter((r) => r.id !== row.id));
    toast.success("Imported onto the chosen patient's chart");
    void load();
  };

  const discardLegacy = (row: LegacyEducationAssignment) => {
    forgetLegacyEducationAssignment(row.id);
    setLegacy((prev) => prev.filter((r) => r.id !== row.id));
    toast.success("Discarded from this browser");
  };

  const pending = assignments.filter((a) => !a.acknowledgedAt);
  const ackd = assignments.filter((a) => a.acknowledgedAt);

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <BookOpen className="w-6 h-6 text-primary" />
          Patient Education Assignments
        </h1>
        <p className="text-muted-foreground text-sm">
          Assign handouts to patients via the portal and track acknowledgment.
        </p>
      </div>

      {legacy.length > 0 && (
        <Card className="border-warning/40 bg-warning/10">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-warning" />
              {legacy.length} assignment{legacy.length === 1 ? "" : "s"} still stored in this browser
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              These were saved before assignments were keyed to a patient record. They are on no
              chart and readable by anyone who uses this machine. The stored name is what someone
              typed — choose the patient each belongs to rather than assuming it is right.
            </p>
            {legacy.map((row) => (
              <div key={row.id} className="rounded-md border border-border bg-background p-3 space-y-2">
                <div className="text-sm">
                  <span className="font-medium">{row.patientName || "(blank)"}</span>
                  <span className="text-muted-foreground"> — {row.handoutTitle}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  {row.language}
                  {row.diagnosis ? ` · ${row.diagnosis}` : ""}
                  {` · assigned ${new Date(row.assignedAt).toLocaleDateString()}`}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={legacyTarget[row.id] ?? ""}
                    onValueChange={(v) => setLegacyTarget((prev) => ({ ...prev, [row.id]: v }))}
                  >
                    <SelectTrigger className="w-56"><SelectValue placeholder="Choose patient" /></SelectTrigger>
                    <SelectContent>
                      {patients.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button
                    size="sm"
                    disabled={!legacyTarget[row.id] || importing === row.id}
                    onClick={() => void importLegacy(row)}
                  >
                    {importing === row.id && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                    Import to chart
                  </Button>
                  <Button size="sm" variant="ghost" className="text-muted-foreground ml-auto"
                    onClick={() => discardLegacy(row)}>
                    Discard
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">New assignment</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <Select value={patientId} onValueChange={setPatientId}>
            <SelectTrigger><SelectValue placeholder="Choose a patient" /></SelectTrigger>
            <SelectContent>
              {patients.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Select value={handoutId} onValueChange={setHandoutId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {HANDOUTS.map((h) => (
                  <SelectItem key={h.id} value={h.id}>{h.title} ({h.dx})</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {LANGUAGES.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Button onClick={() => void assign()} disabled={saving || !patientId} className="gap-2">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Record handout
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="w-4 h-4" /> Pending ({pending.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {pending.length === 0 ? (
            <p className="text-sm text-muted-foreground">No pending assignments.</p>
          ) : (
            <div className="space-y-2">
              {pending.map((a) => (
                <div key={a.id} className="flex items-center justify-between p-3 border rounded-md">
                  <div>
                    <div className="font-medium text-sm">{a.patientName} — {a.handoutTitle}</div>
                    <div className="text-xs text-muted-foreground">
                      {a.language} · assigned {new Date(a.assignedAt).toLocaleDateString()}
                    </div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => void acknowledge(a.id)}>
                    Mark acknowledged
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="w-4 h-4 text-success" /> Acknowledged ({ackd.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {ackd.length === 0 ? (
            <p className="text-sm text-muted-foreground">None yet.</p>
          ) : (
            <div className="space-y-2">
              {ackd.map((a) => (
                <div key={a.id} className="flex items-center justify-between p-3 border rounded-md">
                  <div>
                    <div className="font-medium text-sm">{a.patientName} — {a.handoutTitle}</div>
                    <div className="text-xs text-muted-foreground">
                      Ack'd {new Date(a.acknowledgedAt!).toLocaleString()}
                    </div>
                  </div>
                  <Badge variant="secondary">{a.language}</Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
