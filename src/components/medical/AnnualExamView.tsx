import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useDemoMode, DEMO_USER } from "@/hooks/useDemoMode";
import { useToast } from "@/hooks/use-toast";
import { Stethoscope, Plus, Loader2, CalendarCheck, CheckCircle2, ClipboardCheck } from "lucide-react";
import { format } from "date-fns";
import { parseCalendarDate } from "@/lib/calendarDate";
import { useUiTranslation } from "@/hooks/useUiTranslation";

interface ExamRow {
  id: string;
  patient_id: string;
  patient_name?: string;
  exam_type: string;
  exam_date: string | null;
  status: string;
  preventive_items: { id: string; label: string; done: boolean }[];
  screenings_reviewed: boolean;
  immunizations_reviewed: boolean;
  care_gaps_reviewed: boolean;
  notes: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

// The default preventive checklist an exam starts with. Rows store their own
// copy, so a completed exam keeps the record of what was actually done even
// after this list is edited.
const DEFAULT_CHECKLIST = [
  { id: "bp", label: "Blood pressure check" },
  { id: "lipids", label: "Lipid panel review" },
  { id: "glucose", label: "Diabetes screening / HbA1c review" },
  { id: "cancer", label: "Age-appropriate cancer screening" },
  { id: "imm", label: "Immunizations up to date" },
  { id: "depression", label: "Depression screening" },
  { id: "vision", label: "Vision and hearing review" },
  { id: "lifestyle", label: "Diet, exercise, tobacco, alcohol review" },
];

const freshChecklist = () => DEFAULT_CHECKLIST.map((i) => ({ ...i, done: false }));

/**
 * Reads the checklist back out of the jsonb column.
 *
 * `preventive_items` is `Json`, so nothing about its contents is guaranteed by
 * the type system — a hand-edited row, a column written by an older version, or
 * a null all arrive here. The row type claimed `{ id, label, done }[]` and the
 * query result was cast to `any`, which made that claim true to the compiler
 * and false at runtime: `r.preventive_items.filter((i) => i.done)` throws on a
 * row holding anything else, and the screen renders nothing with no error.
 *
 * Same defensive read as `parseSections` in src/lib/noteTemplate.ts, for the
 * same reason. An unreadable value becomes an empty checklist rather than a
 * crash, which is what the progress counter below already assumes it might get.
 */
function parseChecklist(raw: unknown): { id: string; label: string; done: boolean }[] {
  if (!Array.isArray(raw)) return [];
  const items: { id: string; label: string; done: boolean }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const { id, label, done } = item as Record<string, unknown>;
    if (typeof id !== "string" || typeof label !== "string") continue;
    items.push({ id, label, done: done === true });
  }
  return items;
}

export function AnnualExamView() {
  const ui = useUiTranslation();
  // Known checklist labels translate; a label stored by an older version or
  // edited by hand is clinical record content and shows as recorded.
  const checklistLabel = (label: string) => {
    switch (label) {
      case "Blood pressure check": return ui("Blood pressure check");
      case "Lipid panel review": return ui("Lipid panel review");
      case "Diabetes screening / HbA1c review": return ui("Diabetes screening / HbA1c review");
      case "Age-appropriate cancer screening": return ui("Age-appropriate cancer screening");
      case "Immunizations up to date": return ui("Immunizations up to date");
      case "Depression screening": return ui("Depression screening");
      case "Vision and hearing review": return ui("Vision and hearing review");
      case "Diet, exercise, tobacco, alcohol review": return ui("Diet, exercise, tobacco, alcohol review");
      default: return label;
    }
  };
  const examTypeLabel = (type: string) => {
    switch (type) {
      case "annual": return ui("Annual");
      case "periodic": return ui("Periodic");
      case "well-child": return ui("Well-child");
      case "medicare-awv": return ui("Medicare AWV");
      default: return type.replace("-", " ");
    }
  };
  const examStatusLabel = (status: string) => {
    switch (status) {
      case "planned": return ui("planned");
      case "in_progress": return ui("in progress");
      case "completed": return ui("completed");
      default: return status.replace("_", " ");
    }
  };
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const effectiveUser = isDemoMode ? DEMO_USER : user;
  const { toast } = useToast();
  const [rows, setRows] = useState<ExamRow[]>([]);
  const [patients, setPatients] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newExam, setNewExam] = useState({ patientId: "", examDate: "", examType: "annual" });

  // useCallback rather than a bare function: the effect below closes over
  // whichever fetchData existed on the first render, so a later one — after a
  // user change — would never be the one that runs. Depending on the callback
  // is the shape the rest of this codebase uses (see reloadTemplates in
  // VoiceNoteGenerator) and is what silences the exhaustive-deps warning
  // honestly, rather than by widening the dependency array by hand.
  const fetchData = useCallback(async () => {
    if (!effectiveUser) return;
    setLoading(true);

    const { data: exams } = await supabase
      .from("health_exams")
      .select("*, patients(first_name, last_name)")
      .eq("physician_id", effectiveUser.id)
      .order("created_at", { ascending: false });
    setRows(
      (exams || []).map((r) => ({
        ...r,
        preventive_items: parseChecklist(r.preventive_items),
        patient_name: r.patient_name || (r.patients ? `${r.patients.first_name} ${r.patients.last_name}` : undefined),
      })),
    );

    const { data: ptList } = await supabase
      .from("patients")
      .select("id, first_name, last_name")
      .eq("physician_id", effectiveUser.id)
      .is("archived_at", null)
      .order("last_name");
    setPatients((ptList || []).map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name}` })));
    setLoading(false);
  }, [effectiveUser]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  async function createExam() {
    if (!effectiveUser || !newExam.patientId || !newExam.examDate) return;
    setSaving(true);
    const { error } = await supabase.from("health_exams").insert({
      physician_id: effectiveUser.id,
      patient_id: newExam.patientId,
      exam_type: newExam.examType,
      exam_date: newExam.examDate,
      status: "planned",
      preventive_items: freshChecklist(),
    });
    setSaving(false);
    if (error) {
      toast({ title: ui("Could not start exam"), description: error.message, variant: "destructive" });
      return;
    }
    setDialogOpen(false);
    setNewExam({ patientId: "", examDate: "", examType: "annual" });
    toast({ title: ui("Exam started"), description: ui("Work through the checklist to complete it.") });
    fetchData();
  }

  async function updateExam(id: string, patch: Partial<ExamRow>) {
    // Optimistic update so checkbox taps feel instant; rolled back on failure
    // because a silent revert-to-server would lose the clinician's ticks.
    const prev = rows;
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    const { error } = await supabase.from("health_exams").update(patch).eq("id", id);
    if (error) {
      setRows(prev);
      toast({ title: ui("Could not save exam"), description: error.message, variant: "destructive" });
    }
  }

  async function toggleChecklistItem(exam: ExamRow, itemId: string) {
    const items = exam.preventive_items.map((i) =>
      i.id === itemId ? { ...i, done: !i.done } : i,
    );
    await updateExam(exam.id, { preventive_items: items });
  }

  async function completeExam(exam: ExamRow) {
    await updateExam(exam.id, {
      status: "completed",
      completed_at: new Date().toISOString(),
    });
    toast({ title: ui("Exam marked complete") });
  }

  const planned = rows.filter((r) => r.status !== "completed");
  const done = rows.filter((r) => r.status === "completed");

  const progressLabel = (r: ExamRow) => {
    const total = r.preventive_items?.length || 0;
    const complete = r.preventive_items?.filter((i) => i.done).length || 0;
    return `${complete}/${total}`;
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="border-b bg-card px-4 py-3 md:px-6 md:py-4">
        <div className="flex flex-wrap items-center gap-3">
          <Stethoscope className="w-5 h-5 text-primary shrink-0" />
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-semibold">{ui("Annual & Periodic Exams")}</h1>
            <p className="text-xs text-muted-foreground">
              {ui("Guided preventive-care checklist with screening, immunization and care-gap review")}
            </p>
          </div>
          <Button className="min-h-11" onClick={() => setDialogOpen(true)}>
            <Plus className="w-4 h-4 mr-2" />
            {ui("Start Exam")}
          </Button>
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
                {ui("In progress ({count})", { count: planned.length })}
              </h2>
              {planned.length === 0 ? (
                <p className="text-sm text-muted-foreground">{ui("No exams in progress.")}</p>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {planned.map((r) => (
                    <Card key={r.id}>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-base flex flex-wrap items-center gap-2">
                          <span className="truncate">{r.patient_name || ui("Unknown patient")}</span>
                          <Badge variant="outline" className="capitalize">
                            {examTypeLabel(r.exam_type)}
                          </Badge>
                          <Badge className="ml-auto">{examStatusLabel(r.status)}</Badge>
                        </CardTitle>
                        <p className="text-xs text-muted-foreground">
                          {/* exam_date is a calendar day; new Date() reads it as UTC midnight and shows the day before west of Greenwich. */}
                          {ui("Exam date {date}", { date: parseCalendarDate(r.exam_date) ? format(parseCalendarDate(r.exam_date)!, "MMM d, yyyy") : ui("not set") })}
                        </p>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        <div className="space-y-2">
                          {(r.preventive_items || []).map((item) => (
                            <label
                              key={item.id}
                              className="flex items-center gap-2 text-sm cursor-pointer min-h-9 rounded px-1 hover:bg-muted/60"
                            >
                              <Checkbox
                                checked={item.done}
                                onCheckedChange={() => toggleChecklistItem(r, item.id)}
                              />
                              <span className={item.done ? "text-muted-foreground line-through" : ""}>
                                {checklistLabel(item.label)}
                              </span>
                            </label>
                          ))}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <label className="flex items-center gap-2 text-sm cursor-pointer">
                            <Checkbox
                              checked={r.screenings_reviewed}
                              onCheckedChange={(v) => updateExam(r.id, { screenings_reviewed: !!v })}
                            />
                            {ui("Screenings")}
                          </label>
                          <label className="flex items-center gap-2 text-sm cursor-pointer">
                            <Checkbox
                              checked={r.immunizations_reviewed}
                              onCheckedChange={(v) => updateExam(r.id, { immunizations_reviewed: !!v })}
                            />
                            {ui("Immunizations")}
                          </label>
                          <label className="flex items-center gap-2 text-sm cursor-pointer">
                            <Checkbox
                              checked={r.care_gaps_reviewed}
                              onCheckedChange={(v) => updateExam(r.id, { care_gaps_reviewed: !!v })}
                            />
                            {ui("Care gaps")}
                          </label>
                        </div>

                        <Textarea
                          placeholder={ui("Exam notes (recommended next steps, patient concerns…)")}
                          value={r.notes || ""}
                          onChange={(e) => setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, notes: e.target.value } : x)))}
                          onBlur={(e) => updateExam(r.id, { notes: e.target.value })}
                          className="min-h-20"
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-muted-foreground flex items-center gap-1">
                            <ClipboardCheck className="w-3.5 h-3.5" />
                            {ui("{progress} checklist items done", { progress: progressLabel(r) })}
                          </span>
                          <Button size="sm" className="min-h-11" onClick={() => completeExam(r)}>
                            <CheckCircle2 className="w-4 h-4 mr-1" />
                            {ui("Complete Exam")}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h2 className="text-sm font-medium mb-3 text-muted-foreground">
                {ui("Completed ({count})", { count: done.length })}
              </h2>
              {done.length === 0 ? (
                <p className="text-sm text-muted-foreground">{ui("No completed exams yet.")}</p>
              ) : (
                <div className="space-y-2">
                  {done.map((r) => (
                    <div key={r.id} className="flex flex-wrap items-center gap-3 p-3 rounded-lg bg-muted/50">
                      <CalendarCheck className="w-4 h-4 text-primary shrink-0" />
                      <span className="text-sm font-medium truncate">{r.patient_name || ui("Unknown")}</span>
                      <Badge variant="outline" className="capitalize">{examTypeLabel(r.exam_type)}</Badge>
                      <span className="text-xs text-muted-foreground ml-auto">
                        {ui("Completed {date} · {progress} items", {
                          date: r.completed_at ? format(new Date(r.completed_at), "MMM d, yyyy") : "—",
                          progress: progressLabel(r),
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ui("Start an exam")}</DialogTitle>
            <DialogDescription>
              {ui("Creates a planned exam with the preventive-care checklist attached.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="exam-patient">{ui("Patient")}</Label>
              <Select value={newExam.patientId} onValueChange={(v) => setNewExam((s) => ({ ...s, patientId: v }))}>
                <SelectTrigger id="exam-patient" className="min-h-11">
                  <SelectValue placeholder={ui("Select patient")} />
                </SelectTrigger>
                <SelectContent>
                  {patients.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="exam-date">{ui("Exam date")}</Label>
                <Input
                  id="exam-date"
                  type="date"
                  className="min-h-11"
                  value={newExam.examDate}
                  onChange={(e) => setNewExam((s) => ({ ...s, examDate: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="exam-type">{ui("Type")}</Label>
                <Select value={newExam.examType} onValueChange={(v) => setNewExam((s) => ({ ...s, examType: v }))}>
                  <SelectTrigger id="exam-type" className="min-h-11">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="annual">{ui("Annual")}</SelectItem>
                    <SelectItem value="periodic">{ui("Periodic")}</SelectItem>
                    <SelectItem value="well-child">{ui("Well-child")}</SelectItem>
                    <SelectItem value="medicare-awv">{ui("Medicare AWV")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" className="min-h-11" onClick={() => setDialogOpen(false)}>
              {ui("Cancel")}
            </Button>
            <Button className="min-h-11" disabled={!newExam.patientId || !newExam.examDate || saving} onClick={createExam}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {ui("Start Exam")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
