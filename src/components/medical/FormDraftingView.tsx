import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, Download, FileText, Loader2, Pencil, RotateCcw, Save, Sparkles, Undo2, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { useFormDraft, type SelectedSource } from "@/hooks/useFormDraft";
import {
  ANSWER_STATE_LABELS, acceptAnswer, acceptsRegeneration, approvalIsIntact,
  emptyAnswer, isClinicianAuthored, isUnanswered, isUnreviewedProposal, rejectAnswer, unresolvedRequired,
  unreviewedSuggestions, writeAnswer,
  type FieldAnswer,
} from "@/lib/formAnswer";
import { DEMO_FORM_TEMPLATE, DEMO_TEMPLATE_CAPTION } from "@/lib/formDemoTemplate";
import { CLINIC_SAMPLE_FORMS } from "@/lib/clinicFormTemplates";
import { templateSections, type FormTemplate, type FormTemplateField } from "@/lib/formTemplate";
import { renderFormDocument } from "@/lib/formDocument";
import { apiPost } from "@/lib/api/client";
import { DocumentTextReviewDialog } from './DocumentTextReviewDialog';

/**
 * Drafting a form's answers from a patient's chart.
 *
 * The screen is a sequence because the decisions are: which patient, which
 * form, which records, then what the records support. Each step binds
 * something the next one depends on, and the binding is what keeps a form
 * about one person — a picker that could be changed after generation would
 * leave answers on screen that were drawn from somebody else's chart.
 *
 * The review step is the product. Everything before it exists to make the
 * proposals traceable; everything after it exists to stop an unreviewed
 * proposal reaching a document. A suggestion and an approved answer are never
 * rendered alike, and the export refuses to describe itself as sent.
 */

type Step = "patient" | "template" | "sources" | "review" | "approve";

interface PatientRow { id: string; first_name: string; last_name: string; date_of_birth: string | null; }
interface NoteRow { id: string; chief_complaint: string | null; created_at: string; signed_at: string | null; status: string | null; version: number | null; }
interface DocumentRow { id: string; file_name: string; file_path: string; file_type: string | null; uploaded_at: string; }
interface SavedDraftRow {
  id: string; patient_id: string; template_name: string; status: string; updated_at: string;
  approved_at: string | null; selected_sources: unknown;
}
interface ExportRow { id: string; format: string; draft_version: number; generated_at: string; }

export function FormDraftingView() {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const { toast } = useToast();
  const [liveTemplateVersion, setLiveTemplateVersion] = useState<number | null>(null);
  const [step, setStep] = useState<Step>("patient");
  const [patients, setPatients] = useState<PatientRow[]>([]);
  const [patientId, setPatientId] = useState<string | null>(null);
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [chosen, setChosen] = useState<Record<string, SelectedSource>>({});
  const [draftId, setDraftId] = useState<string | null>(null);
  const [choice, setChoice] = useState<{ name: string; version: number; fields: FormTemplate['fields']; formId: string | null }>({
    name: DEMO_FORM_TEMPLATE.name, version: DEMO_FORM_TEMPLATE.version, fields: DEMO_FORM_TEMPLATE.fields, formId: null,
  });
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [unreadable, setUnreadable] = useState<Array<{ id: string; label: string; reason: string | null }>>([]);
  /** Previous answer per field, so an accept or an edit can be taken back. */
  const [undoStack, setUndoStack] = useState<Record<string, FieldAnswer[]>>({});
  const [savedDrafts, setSavedDrafts] = useState<SavedDraftRow[]>([]);
  const [exports, setExports] = useState<ExportRow[]>([]);

  const { draft, loading, error, saveState, unsaved, load, setAnswer, save } = useFormDraft(draftId);

  useEffect(() => {
    setLiveTemplateVersion(null);
    if (!draft?.formId) return;
    let cancelled = false;
    void supabase.from('custom_forms').select('version').eq('id', draft.formId).maybeSingle().then(({ data }) => {
      if (!cancelled) setLiveTemplateVersion((data as { version?: number } | null)?.version ?? null);
    });
    return () => { cancelled = true; };
  }, [draft?.formId, draft?.templateVersion]);

  const patient = patients.find((p) => p.id === patientId) ?? null;

  useEffect(() => {
    if (!user) return;
    void (async () => {
      const { data } = await supabase
        .from("patients")
        .select("id, first_name, last_name, date_of_birth")
        .eq("physician_id", user.id)
        .is("archived_at", null)
        .order("last_name");
      setPatients((data as PatientRow[]) ?? []);
    })();
    void loadSavedDrafts(user.id);
  }, [user]);

  const loadSavedDrafts = async (physicianId: string) => {
    const { data } = await supabase
      .from("form_drafts")
      .select("id, patient_id, template_name, status, updated_at, approved_at, selected_sources")
      .eq("physician_id", physicianId)
      .order("updated_at", { ascending: false })
      .limit(20);
    setSavedDrafts((data as SavedDraftRow[]) ?? []);
  };

  /** The export ledger for the open draft: what was produced, from which version. */
  const loadExports = useCallback(async (forDraft: string) => {
    const { data } = await supabase
      .from("form_draft_exports")
      .select("id, format, draft_version, generated_at")
      .eq("draft_id", forDraft)
      .order("generated_at", { ascending: false });
    setExports((data as ExportRow[]) ?? []);
  }, []);

  useEffect(() => {
    if (draftId) void loadExports(draftId);
    else setExports([]);
  }, [draftId, loadExports]);

  /**
   * Reopens a saved form where it was left.
   *
   * The sources come from the draft row, not from the picker: they are the
   * records the answers were drafted from, and regenerating a field must read
   * the same ones.
   */
  const openSaved = async (row: SavedDraftRow) => {
    setPatientId(row.patient_id);
    await loadSources(row.patient_id);
    const stored = Array.isArray(row.selected_sources) ? (row.selected_sources as SelectedSource[]) : [];
    setChosen(Object.fromEntries(stored.map((s) => [s.id, s])));
    setUndoStack({});
    setDraftId(row.id);
    setStep("review");
  };

  const loadSources = useCallback(async (forPatient: string) => {
    const [{ data: noteRows }, { data: docRows }] = await Promise.all([
      supabase
        .from("patient_notes")
        .select("id, chief_complaint, created_at, signed_at, status, version")
        .eq("patient_id", forPatient)
        .order("created_at", { ascending: false }),
      supabase
        .from("patient_documents")
        .select("id, file_name, file_path, file_type, uploaded_at")
        .eq("patient_id", forPatient)
        .order("uploaded_at", { ascending: false }),
    ]);
    const loadedNotes = (noteRows as unknown as NoteRow[]) ?? [];
    setNotes(loadedNotes);
    setDocuments((docRows as DocumentRow[]) ?? []);

    // Reviewed records first, and only those, by default. A signed note has
    // been read by its author; an unsigned draft has not, and starting with it
    // selected would make "I checked the sources" mean less than it should.
    const preselected: Record<string, SelectedSource> = {
      [forPatient]: { id: forPatient, kind: "chart", version: null },
    };
    for (const note of loadedNotes) {
      if (note.signed_at || note.status === "approved") {
        preselected[note.id] = { id: note.id, kind: "note", version: note.version };
      }
    }
    setChosen(preselected);
  }, []);

  const startDraft = async () => {
    if (!user || !patientId) return;
    const { data, error: writeError } = await supabase
      .from("form_drafts")
      .insert({
        patient_id: patientId,
        physician_id: user.id,
        form_id: choice.formId,
        template_name: choice.name,
        template_version: choice.version,
        template_snapshot: choice.fields,
        selected_sources: Object.values(chosen),
        answers: Object.fromEntries(choice.fields.map((f) => [f.id, emptyAnswer(f)])),
      })
      .select("id")
      .maybeSingle();

    if (writeError || !data) {
      toast({ title: "Could not start the form", description: writeError?.message, variant: "destructive" });
      return;
    }
    setDraftId((data as { id: string }).id);
    setStep("review");
  };

  /**
   * Asks the server to draft the fields that have not been decided.
   *
   * Only fields that accept regeneration are sent, so a clinician who has
   * already answered something never has it replaced. The selections live in
   * the draft row and are untouched by a failure here.
   */
  const generate = async (fieldIds?: string[]) => {
    if (!draft) return;
    setGenerating(true);
    setGenerationError(null);
    try {
      const targets = (fieldIds ?? draft.template.fields
        .filter((f) => f.answerKind === "factual" && acceptsRegeneration(draft.answers[f.id] ?? emptyAnswer(f)))
        .map((f) => f.id));

      if (targets.length === 0) {
        setGenerationError("Every field has already been answered or decided. Use “Redraft this field” on one you want to revisit.");
        return;
      }

      const { data, error: invokeError } = await supabase.functions.invoke("form-draft-answers", {
        body: { draftId: draft.id, sources: Object.values(chosen), fieldIds: targets },
      });
      if (invokeError) throw invokeError;

      const payload = data as {
        proposals: Array<{ fieldId: string; value: string; evidence: FieldAnswer["evidence"]; conflict: FieldAnswer["conflict"]; limitation: string | null }>;
        unreadable: Array<{ id: string; label: string; reason: string | null }>;
      };
      setUnreadable(payload.unreadable ?? []);

      for (const proposal of payload.proposals ?? []) {
        const field = draft.template.fields.find((f) => f.id === proposal.fieldId);
        if (!field) continue;
        const existing = draft.answers[proposal.fieldId] ?? emptyAnswer(field);
        // Belt and braces: the server was told which fields to draft, and this
        // refuses anything that came back for a field a person has decided.
        if (!acceptsRegeneration(existing)) continue;

        setAnswer(proposal.fieldId, {
          ...existing,
          state: proposal.conflict ? "conflict" : proposal.value ? "suggested" : "needs-info",
          value: proposal.conflict ? "" : proposal.value,
          proposed: proposal.value || null,
          evidence: proposal.evidence ?? [],
          conflict: proposal.conflict ?? null,
          limitation: proposal.limitation,
          approvedAt: null,
        });
      }
    } catch (e) {
      setGenerationError(
        e instanceof Error ? e.message : "The drafting service could not be reached. Your selections are saved.",
      );
    } finally {
      setGenerating(false);
    }
  };

  const remember = (fieldId: string, previous: FieldAnswer) => {
    setUndoStack((prev) => ({ ...prev, [fieldId]: [...(prev[fieldId] ?? []), previous].slice(-10) }));
  };

  const undo = (fieldId: string) => {
    const stack = undoStack[fieldId] ?? [];
    const previous = stack[stack.length - 1];
    if (!previous) return;
    setUndoStack((prev) => ({ ...prev, [fieldId]: stack.slice(0, -1) }));
    setAnswer(fieldId, previous);
  };

  const unresolved = useMemo(
    () => (draft ? unresolvedRequired(draft.template, draft.answers) : []),
    [draft],
  );
  const unreviewed = useMemo(
    () => (draft ? unreviewedSuggestions(draft.template, draft.answers) : []),
    [draft],
  );
  const approved = draft ? approvalIsIntact(draft.answers) && draft.status === "approved" : false;

  // Written in the same step as it is stamped. An approval that lived only in
  // memory until the next save would be one a closed tab silently lost — and
  // one an export could be produced from before the row said "approved".
  const approve = async () => {
    if (!draft || unreviewed.length > 0) return;
    const stamp = new Date().toISOString();
    const answers = Object.fromEntries(
      Object.entries(draft.answers).map(([id, answer]) => [
        id,
        // Only what a person decided is stamped. A suggestion cannot reach
        // here — the button is disabled while any remain — but this is the
        // rule, and it holds without the button.
        isUnanswered(answer) || isUnreviewedProposal(answer) ? answer : { ...answer, approvedAt: stamp },
      ]),
    );
    const result = await save({ answers, status: "approved", approvedAt: stamp });
    if (!result.ok) {
      toast({
        title: result.conflict ? "Not approved — the form changed elsewhere" : "Not approved — the save failed",
        description: result.conflict
          ? "Reload the form and review it again before approving."
          : "Your review is still on screen. Try again.",
        variant: "destructive",
      });
      return;
    }
    if (user) void loadSavedDrafts(user.id);
  };

  /**
   * Records an artifact, then produces it. In that order: a document that
   * exists without a record of its production is an export nobody can account
   * for later, so a failed record means no document.
   */
  const recordExport = async (format: "text"): Promise<boolean> => {
    if (!draft || !user) return false;
    const { error: writeError } = await supabase.from("form_draft_exports").insert({
      draft_id: draft.id,
      physician_id: user.id,
      draft_version: draft.version,
      format,
      answers_snapshot: draft.answers,
    });
    if (writeError) {
      toast({ title: "Not exported", description: "The export could not be recorded, so no document was produced.", variant: "destructive" });
      return false;
    }
    await loadExports(draft.id);
    return true;
  };

  // ---- rendering -----------------------------------------------------------

  if (loading) {
    return <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>;
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <FileText className="w-5 h-5" />
            Draft form answers from this chart
          </CardTitle>
          <p className="text-xs text-muted-foreground">{DEMO_TEMPLATE_CAPTION}</p>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </p>
          )}

          {step === "patient" && (
            <StepPatient
              patients={patients}
              patientId={patientId}
              savedDrafts={savedDrafts}
              onSelect={async (id) => {
                setPatientId(id);
                await loadSources(id);
              }}
              onNext={() => setStep("template")}
              onOpenSaved={(row) => void openSaved(row)}
            />
          )}

          {step === "template" && patient && (
            <StepTemplate patient={patient} choice={choice} onChoice={setChoice} onBack={() => setStep("patient")} onNext={() => setStep("sources")} />
          )}

          {step === "sources" && patient && (
            <StepSources
              notes={notes}
              documents={documents}
              patientId={patient.id}
              chosen={chosen}
              setChosen={setChosen}
              onBack={() => setStep("template")}
              onNext={startDraft}
            />
          )}

          {(step === "review" || step === "approve") && draft && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="text-sm">
                  <span className="font-medium">
                    {patient ? `${patient.first_name} ${patient.last_name}` : "Patient"}
                  </span>
                  <span className="text-muted-foreground">
                    {" · "}{draft.templateName} · version {draft.templateVersion}
                  </span>
                  {liveTemplateVersion != null && liveTemplateVersion !== draft.templateVersion && (
                    <p className="text-muted-foreground">{ui('This draft uses template version {version}. The clinic template is now version {current}. This draft was not changed.', { version: String(draft.templateVersion), current: String(liveTemplateVersion) })}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {unsaved && <Badge variant="outline">Unsaved changes</Badge>}
                  {saveState === "conflict" && (
                    <Badge variant="destructive">Changed in another tab — reload before saving</Badge>
                  )}
                  {saveState === "failed" && <Badge variant="destructive">Save failed — your work is still here</Badge>}
                  {saveState === "saved" && !unsaved && <Badge variant="secondary">Saved</Badge>}
                  <Button variant="outline" size="sm" className="gap-1" onClick={() => void save()}>
                    <Save className="w-3.5 h-3.5" />
                    Save draft
                  </Button>
                </div>
              </div>

              {saveState === "conflict" && (
                <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-destructive" />
                  <p>
                    This form was changed somewhere else after you opened it. Your edits are still on this
                    screen and have not been saved. Copy anything you need, then{" "}
                    <button className="underline" onClick={() => void load()}>reload the form</button> — saving now
                    would overwrite the other changes without either of you seeing it.
                  </p>
                </div>
              )}

              {step === "review" ? (
                <StepReview
                  draft={draft}
                  generating={generating}
                  generationError={generationError}
                  unreadable={unreadable}
                  undoStack={undoStack}
                  onGenerate={() => void generate()}
                  onRegenerateField={(id) => void generate([id])}
                  onChange={(id, next, previous) => {
                    remember(id, previous);
                    setAnswer(id, next);
                  }}
                  onUndo={undo}
                  onApprove={() => setStep("approve")}
                />
              ) : (
                <StepApprove
                  draft={draft}
                  patientLabel={patient ? `${patient.first_name} ${patient.last_name}` : "Patient"}
                  unresolved={unresolved}
                  unreviewed={unreviewed}
                  approved={approved}
                  unsaved={unsaved}
                  exports={exports}
                  onBack={() => setStep("review")}
                  onApprove={approve}
                  onSave={() => void save()}
                  onRecordExport={recordExport}
                />
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StepPatient({
  patients, patientId, savedDrafts, onSelect, onNext, onOpenSaved,
}: {
  patients: PatientRow[];
  patientId: string | null;
  savedDrafts: SavedDraftRow[];
  onSelect: (id: string) => void;
  onNext: () => void;
  onOpenSaved: (row: SavedDraftRow) => void;
}) {
  const nameOf = (id: string) => {
    const p = patients.find((row) => row.id === id);
    return p ? `${p.last_name}, ${p.first_name}` : "Patient no longer listed";
  };
  return (
    <div className="space-y-3">
      <Label htmlFor="form-patient" className="text-xs">Patient</Label>
      <Select value={patientId ?? undefined} onValueChange={onSelect}>
        <SelectTrigger id="form-patient"><SelectValue placeholder="Choose a patient" /></SelectTrigger>
        <SelectContent>
          {patients.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.last_name}, {p.first_name}
              {p.date_of_birth ? ` — born ${p.date_of_birth}` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {/* Date of birth alongside the name: two patients sharing a surname is
          ordinary, and the name alone is not enough to confirm a selection. */}
      <p className="text-xs text-muted-foreground">
        The form is bound to this patient when it is created and cannot be moved afterwards.
      </p>
      <Button variant="medical" disabled={!patientId} onClick={onNext} className="gap-1">
        Continue <ArrowRight className="w-4 h-4" />
      </Button>

      {savedDrafts.length > 0 && (
        <div className="space-y-2 pt-2">
          <p className="text-sm font-medium">Saved forms</p>
          <ul className="space-y-1">
            {savedDrafts.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2 text-sm">
                <span>
                  <span className="font-medium">{nameOf(row.patient_id)}</span>
                  <span className="block text-xs text-muted-foreground">
                    {row.template_name} · {row.status === "approved" ? "approved" : "draft"} ·{" "}
                    {new Date(row.updated_at).toLocaleString()}
                  </span>
                </span>
                <Button size="sm" variant="outline" onClick={() => onOpenSaved(row)} aria-label={`Open the form for ${nameOf(row.patient_id)}`}>
                  Open
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function StepTemplate({ patient, choice, onChoice, onBack, onNext }: {
  patient: PatientRow;
  choice: { name: string; version: number; fields: FormTemplate['fields']; formId: string | null };
  onChoice: (choice: { name: string; version: number; fields: FormTemplate['fields']; formId: string | null }) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const { user } = useAuth();
  const [clinicForms, setClinicForms] = useState<Array<{ id: string; form_name: string; description: string | null; version: number; fields: FormTemplate['fields'] }>>([]);
  useEffect(() => {
    if (!user) return;
    void supabase.from('custom_forms').select('id, form_name, description, version, fields').eq('physician_id', user.id).eq('is_active', true).then(({ data }) => {
      setClinicForms((data ?? []) as unknown as Array<{ id: string; form_name: string; description: string | null; version: number; fields: FormTemplate['fields'] }>);
    });
  }, [user]);
  const installSamples = async () => {
    if (!user) return;
    for (const sample of CLINIC_SAMPLE_FORMS) {
      const { error } = await supabase.from('custom_forms').insert({ physician_id: user.id, form_name: sample.name, description: sample.description, category: 'clinic', fields: sample.fields });
      if (error) return;
    }
    const { data } = await supabase.from('custom_forms').select('id, form_name, description, version, fields').eq('physician_id', user.id).eq('is_active', true);
    setClinicForms((data ?? []) as unknown as Array<{ id: string; form_name: string; description: string | null; version: number; fields: FormTemplate['fields'] }>);
  };
  const shown = choice.formId ? choice : { name: DEMO_FORM_TEMPLATE.name, version: DEMO_FORM_TEMPLATE.version, fields: DEMO_FORM_TEMPLATE.fields, formId: null };
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
        <p className="font-medium">{shown.name}</p>
        <p className="text-muted-foreground">Version {shown.version}</p>
        <p className="mt-2">{choice.formId ? choice.name : DEMO_FORM_TEMPLATE.description}</p>
      </div>
      <div className="space-y-1 text-sm">
        <p className="font-medium">What this form asks for</p>
        <ul className="list-disc pl-5 text-muted-foreground">
          <li>
            {shown.fields.filter((f) => f.answerKind === "factual").length} documented facts, drafted
            from the records you choose next.
          </li>
          <li>
            {shown.fields.filter((f) => f.answerKind === "judgment").length} judgements, which are
            yours to write. Nothing is suggested for those.
          </li>
        </ul>
      </div>
      <div className="space-y-2 text-sm">
        <Button type="button" variant="outline" size="sm" onClick={() => onChoice({ name: DEMO_FORM_TEMPLATE.name, version: DEMO_FORM_TEMPLATE.version, fields: DEMO_FORM_TEMPLATE.fields, formId: null })}>Use the fictional demonstration form</Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void installSamples()}>Add sample clinic templates</Button>
        <p className="text-muted-foreground">Sample clinic form, not an official government or insurer form</p>
        {clinicForms.map(form => <Button key={form.id} type="button" variant={choice.formId === form.id ? 'medical' : 'outline'} size="sm" onClick={() => onChoice({ name: form.form_name, version: form.version ?? 1, fields: form.fields, formId: form.id })}>{form.form_name}</Button>)}
      </div>
      <div className="flex gap-2">
        <Button variant="outline" onClick={onBack} className="gap-1"><ArrowLeft className="w-4 h-4" /> Back</Button>
        <Button variant="medical" onClick={onNext} className="gap-1" data-patient={patient.id}>
          Continue <ArrowRight className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}

function StepSources({
  notes, documents, patientId, chosen, setChosen, onBack, onNext,
}: {
  notes: NoteRow[];
  documents: DocumentRow[];
  patientId: string;
  chosen: Record<string, SelectedSource>;
  setChosen: (next: Record<string, SelectedSource>) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const ui = useUiTranslation();
  const [reviewDocument, setReviewDocument] = useState<DocumentRow | null>(null);
  const [reviewed, setReviewed] = useState<Record<string, number>>({});
  useEffect(() => { setReviewDocument(null); setReviewed({}); }, [patientId]);
  const toggle = (source: SelectedSource) => {
    const next = { ...chosen };
    if (next[source.id]) delete next[source.id];
    else next[source.id] = source;
    setChosen(next);
  };

  const unreadableChosen = documents.filter(
    (d) => chosen[d.id] && !reviewed[d.id],
  );

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label className="text-xs">Records to draft from</Label>
        <p className="text-xs text-muted-foreground">
          Signed notes and the structured chart are selected to begin with. An unsigned note has not been
          reviewed by its author, so it starts unselected.
        </p>
      </div>

      <label className="flex items-start gap-3 rounded-lg border border-border p-3">
        <Checkbox
          checked={Boolean(chosen[patientId])}
          onCheckedChange={() => toggle({ id: patientId, kind: "chart", version: null })}
        />
        <span className="text-sm">
          <span className="font-medium">Structured chart</span>
          <span className="block text-xs text-muted-foreground">
            Allergies, the medication list as last recorded, and recorded history. Imported and entered data.
          </span>
        </span>
      </label>

      {notes.map((note) => {
        const signed = Boolean(note.signed_at) || note.status === "approved";
        return (
          <label key={note.id} className="flex items-start gap-3 rounded-lg border border-border p-3">
            <Checkbox
              checked={Boolean(chosen[note.id])}
              onCheckedChange={() => toggle({ id: note.id, kind: "note", version: note.version })}
            />
            <span className="text-sm">
              <span className="font-medium">{note.chief_complaint?.trim() || "Clinical note"}</span>
              <span className="block text-xs text-muted-foreground">
                {new Date(note.created_at).toLocaleDateString()} ·{" "}
                {signed ? "signed" : "unsigned draft"}
                {note.version === null ? "" : ` · version ${note.version}`}
              </span>
            </span>
          </label>
        );
      })}

      {documents.map((document) => (
        <div key={document.id} className="flex items-start gap-3 rounded-lg border border-border p-3">
          <Checkbox
            aria-label={document.file_name}
            checked={Boolean(chosen[document.id])}
            onCheckedChange={() => toggle({ id: document.id, kind: "document", version: reviewed[document.id] ?? null })}
          />
          <span className="text-sm">
            <span className="font-medium">{document.file_name}</span>
            <span className="block text-xs text-muted-foreground">
              {new Date(document.uploaded_at).toLocaleDateString()} · imported document ·{" "}
              {document.file_type ?? "unknown type"}
            </span>
          </span>
          <Button variant="outline" size="sm" onClick={() => setReviewDocument(document)}>{ui('Review document text')}</Button>
        </div>
      ))}

      {unreadableChosen.length > 0 && (
        // Said before generating rather than after. A clinician who learns a
        // file was ignored only from a footnote on the result has already
        // formed a view about how complete the answers are.
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
          <p>
            {unreadableChosen.map((d) => d.file_name).join(", ")}{" "}
            {ui('Documents contribute only clinician-approved extracted text. Review their text first; the server rechecks the original before drafting.')}
          </p>
        </div>
      )}

      {reviewDocument && <DocumentTextReviewDialog key={`${patientId}:${reviewDocument.id}`} patientId={patientId}
        documentId={reviewDocument.id} fileName={reviewDocument.file_name} filePath={reviewDocument.file_path}
        onClose={() => setReviewDocument(null)} onReviewed={version => {
          setReviewed(previous => { const next = { ...previous }; if (version === null) delete next[reviewDocument.id]; else next[reviewDocument.id] = version; return next; });
          if (chosen[reviewDocument.id] && chosen[reviewDocument.id].version !== version) setChosen({ ...chosen, [reviewDocument.id]: { id: reviewDocument.id, kind: 'document', version } });
        }} />}

      <div className="flex gap-2">
        <Button variant="outline" onClick={onBack} className="gap-1"><ArrowLeft className="w-4 h-4" /> Back</Button>
        <Button
          variant="medical"
          disabled={Object.keys(chosen).length === 0}
          onClick={onNext}
          className="gap-1"
        >
          Start the form <ArrowRight className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}

function StepReview({
  draft, generating, generationError, unreadable, undoStack,
  onGenerate, onRegenerateField, onChange, onUndo, onApprove,
}: {
  draft: NonNullable<ReturnType<typeof useFormDraft>["draft"]>;
  generating: boolean;
  generationError: string | null;
  unreadable: Array<{ id: string; label: string; reason: string | null }>;
  undoStack: Record<string, FieldAnswer[]>;
  onGenerate: () => void;
  onRegenerateField: (fieldId: string) => void;
  onChange: (fieldId: string, next: FieldAnswer, previous: FieldAnswer) => void;
  onUndo: (fieldId: string) => void;
  onApprove: () => void;
}) {
  const sections = templateSections(draft.template);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="medical" onClick={onGenerate} disabled={generating} className="gap-2">
          {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {generating ? "Reading the records…" : "Draft answers from the records"}
        </Button>
        <Button variant="outline" onClick={onApprove} className="gap-1">
          Review and approve <ArrowRight className="w-4 h-4" />
        </Button>
      </div>

      {generationError && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-destructive" />
          <p>{generationError}</p>
        </div>
      )}

      {unreadable.length > 0 && (
        <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          {unreadable.map((u) => (
            <p key={u.id}>
              <span className="font-medium">{u.label}:</span> {u.reason}
            </p>
          ))}
        </div>
      )}

      {sections.map((section) => (
        <div key={section} className="space-y-3">
          {section && <h3 className="text-sm font-semibold">{section}</h3>}
          {draft.template.fields
            .filter((f) => (f.section ?? "") === section)
            .map((field) => (
              <FieldRow
                key={field.id}
                field={field}
                answer={draft.answers[field.id] ?? emptyAnswer(field)}
                canUndo={(undoStack[field.id]?.length ?? 0) > 0}
                onChange={onChange}
                onUndo={onUndo}
                onRegenerate={onRegenerateField}
              />
            ))}
        </div>
      ))}
    </div>
  );
}

function FieldRow({
  field, answer, canUndo, onChange, onUndo, onRegenerate,
}: {
  field: FormTemplateField;
  answer: FieldAnswer;
  canUndo: boolean;
  onChange: (fieldId: string, next: FieldAnswer, previous: FieldAnswer) => void;
  onUndo: (fieldId: string) => void;
  onRegenerate: (fieldId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(answer.value);
  useEffect(() => setText(answer.value), [answer.value]);

  const label = ANSWER_STATE_LABELS[answer.state];
  const suggestion = answer.state === "suggested";

  return (
    <div
      // A group named for the question it asks. The card holds several
      // controls — accept, edit, reject, redraft — and without a name on the
      // group a screen reader announces four buttons with no way to tell which
      // field they belong to.
      role="group"
      aria-label={field.label}
      className={cn(
        "rounded-lg border p-3 space-y-2",
        // A suggestion never looks like an answer. The border is the whole
        // point: a clinician scanning the page can see what is still the
        // model's and what is theirs, without reading a badge.
        suggestion ? "border-dashed border-primary/50 bg-primary/5" : "border-border",
        answer.state === "conflict" && "border-warning/60 bg-warning/10",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">
            {field.label}
            {field.required && <span className="text-destructive"> *</span>}
          </p>
          {field.instruction && <p className="text-xs text-muted-foreground">{field.instruction}</p>}
        </div>
        <div className="flex items-center gap-1">
          <Badge variant={suggestion ? "default" : isClinicianAuthored(answer) ? "secondary" : "outline"}>
            {label.label}
          </Badge>
          {canUndo && (
            <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Undo ${field.label}`} onClick={() => onUndo(field.id)}>
              <Undo2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      <p className="text-xs text-muted-foreground">{label.hint}</p>

      {answer.conflict && (
        <div className="space-y-1 rounded border border-warning/40 bg-background/60 p-2 text-xs">
          <p className="font-medium">{answer.conflict.summary}</p>
          {answer.conflict.statements.map((statement, i) => (
            <p key={i}>
              “{statement.text}” —{" "}
              <span className="text-muted-foreground">{new Date(statement.sourceDate).toLocaleDateString()}</span>
            </p>
          ))}
          <p className="text-muted-foreground">
            Choose one, write your own, or leave this blank. Nothing has been chosen for you.
          </p>
        </div>
      )}

      {answer.limitation && isUnanswered(answer) && !answer.conflict && (
        <p className="text-xs text-muted-foreground">{answer.limitation}</p>
      )}

      {editing ? (
        <div className="space-y-2">
          {field.type === "textarea" ? (
            <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          ) : field.type === "checkbox" ? (
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={text === "yes"} onChange={event => setText(event.target.checked ? "yes" : "no")} /> {text === "yes" ? "Yes" : "No"}</label>
          ) : field.type === "multichoice" ? (
            <div className="space-y-1">{(field.options ?? []).map(option => <label key={option} className="flex gap-2 text-sm"><input type="checkbox" checked={text.split("\n").includes(option)} onChange={event => {
              const current = new Set(text.split("\n").filter(Boolean));
              if (event.target.checked) current.add(option); else current.delete(option);
              setText([...current].join("\n"));
            }} />{option}</label>)}</div>
          ) : field.type === "number" ? (
            <div className="flex gap-2"><Input type="number" value={text} onChange={event => setText(event.target.value)} autoFocus />{field.unit && <span className="text-sm text-muted-foreground">{field.unit}</span>}</div>
          ) : field.type === "choice" ? (
            <Select value={text} onValueChange={setText}>
              <SelectTrigger><SelectValue placeholder="Choose" /></SelectTrigger>
              <SelectContent>
                {(field.options ?? []).map((option) => (
                  <SelectItem key={option} value={option}>{option}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              type={field.type === "date" ? "date" : "text"}
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoFocus
            />
          )}
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="medical"
              onClick={() => {
                onChange(field.id, writeAnswer(field, answer, text), answer);
                setEditing(false);
              }}
            >
              Save answer
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setText(answer.value); setEditing(false); }}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          {answer.value ? (
            <p className="whitespace-pre-wrap rounded bg-background/60 p-2 text-sm">{answer.value}</p>
          ) : (
            <p className="text-sm italic text-muted-foreground">Not answered</p>
          )}

          {answer.evidence.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                Where this came from ({answer.evidence.length})
              </summary>
              <div className="mt-1 space-y-1">
                {answer.evidence.map((item, i) => (
                  <p key={i} className="rounded bg-muted p-2">
                    “{item.excerpt}”
                    <span className="block text-muted-foreground">
                      {new Date(item.sourceDate).toLocaleDateString()} ·{" "}
                      {item.origin.replace("-", " ")}
                      {item.sourceVersion === null ? "" : ` · version ${item.sourceVersion}`}
                    </span>
                  </p>
                ))}
              </div>
            </details>
          )}

          <div className="flex flex-wrap gap-2">
            {suggestion && (
              <Button size="sm" variant="medical" className="gap-1" onClick={() => onChange(field.id, acceptAnswer(answer), answer)}>
                <Check className="w-3.5 h-3.5" /> Accept
              </Button>
            )}
            <Button size="sm" variant="outline" className="gap-1" onClick={() => setEditing(true)}>
              <Pencil className="w-3.5 h-3.5" /> {answer.value ? "Edit" : "Write an answer"}
            </Button>
            {suggestion && (
              <Button size="sm" variant="ghost" className="gap-1" onClick={() => onChange(field.id, rejectAnswer(answer), answer)}>
                <X className="w-3.5 h-3.5" /> Reject
              </Button>
            )}
            {field.answerKind === "factual" && (
              <Button size="sm" variant="ghost" className="gap-1" onClick={() => onRegenerate(field.id)}>
                <RotateCcw className="w-3.5 h-3.5" /> Redraft this field
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function StepApprove({
  draft, patientLabel, unresolved, unreviewed, approved, unsaved, exports, onBack, onApprove, onSave, onRecordExport,
}: {
  draft: NonNullable<ReturnType<typeof useFormDraft>["draft"]>;
  patientLabel: string;
  unresolved: FormTemplateField[];
  unreviewed: FormTemplateField[];
  approved: boolean;
  unsaved: boolean;
  exports: ExportRow[];
  onBack: () => void;
  onApprove: () => void;
  onSave: () => void;
  onRecordExport: (format: "text") => Promise<boolean>;
}) {
  const ui = useUiTranslation();
  const { toast } = useToast();
  const [chartNotice, setChartNotice] = useState<string | null>(null);
  const [chartError, setChartError] = useState<string | null>(null);
  const formCopies = useRef(new Map<string, string>());
  // Exporting needs the approval to be in the row, not only on screen: the
  // ledger entry names a draft version, and it must be the approved one.
  const exportable = approved && !unsaved;

  const download = () => {
    const blob = new Blob([document], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = `form-${draft.templateName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-v${draft.version}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const document = useMemo(
    () => renderFormDocument(draft.template, draft.answers, {
      patientLabel,
      approvedAt: draft.approvedAt,
    }),
    [draft, patientLabel],
  );

  return (
    <div className="space-y-4">
      {unreviewed.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-destructive" />
          <p>
            <span className="font-medium">
              {unreviewed.length} drafted {unreviewed.length === 1 ? "suggestion has" : "suggestions have"} not been reviewed:
            </span>{" "}
            {unreviewed.map((f) => f.label).join(", ")}. Accept, edit or reject each one before approving. Until then
            the document shows them as not answered.
          </p>
        </div>
      )}

      {unresolved.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-warning" />
          <p>
            <span className="font-medium">
              {unresolved.length} required {unresolved.length === 1 ? "field is" : "fields are"} unanswered:
            </span>{" "}
            {unresolved.map((f) => f.label).join(", ")}. You can approve anyway — the form will show them as
            unanswered rather than blank.
          </p>
        </div>
      )}

      <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-4 text-xs font-mono leading-relaxed">
        {document}
      </pre>

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onBack} className="gap-1"><ArrowLeft className="w-4 h-4" /> Back to review</Button>
        {!approved ? (
          <Button variant="medical" onClick={onApprove} className="gap-1" disabled={unreviewed.length > 0}>
            <Check className="w-4 h-4" /> Approve this document
          </Button>
        ) : (
          <>
            <Badge variant="secondary">Approved {draft.approvedAt ? new Date(draft.approvedAt).toLocaleString() : ""}</Badge>
            <Button
              variant="outline"
              className="gap-1"
              disabled={!exportable}
              onClick={async () => {
                if (!(await onRecordExport("text"))) return;
                download();
                // Named precisely. Producing a file is not sending, submitting or filing.
                toast({ title: "Downloaded", description: "The approved document was saved as a text file. Nothing has been sent." });
              }}
            >
              <Download className="w-4 h-4" /> Download the approved document
            </Button>
            <Button variant="outline" className="gap-1" onClick={() => void (async () => {
              setChartError(null);
              const result = await apiPost<{ pdfBase64?: string; fileName?: string }>('/forms/document', { draftId: draft.id, format: 'pdf' });
              if (result.error || !result.data?.pdfBase64 || !result.data.fileName) {
                setChartError(result.error?.message ?? ui('The PDF could not be created'));
                return;
              }
              const bytes = Uint8Array.from(atob(result.data.pdfBase64), char => char.charCodeAt(0));
              const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
              const link = window.document.createElement('a'); link.href = url; link.download = result.data.fileName; link.click(); URL.revokeObjectURL(url);
            })()}>{ui('Download form PDF')}</Button>
            <Button variant="outline" onClick={() => void (async () => {
              setChartError(null);
              const key = `${draft.id}:${document}`;
              const snapshotId = formCopies.current.get(key) ?? crypto.randomUUID();
              formCopies.current.set(key, snapshotId);
              const result = await apiPost<{ saved?: { id: string } }>('/forms/document', { draftId: draft.id, format: 'text', saveToChart: true, snapshotId });
              if (result.error || !result.data?.saved?.id) {
                setChartError(result.error?.message ?? ui('The completed form could not be saved to the chart'));
                return;
              }
              setChartNotice(ui('Saved to the chart. Nothing was sent.'));
            })()}>{ui('Save completed form to chart')}</Button>
            {chartNotice && <p role="status" className="text-sm">{chartNotice}</p>}
            {chartError && <p role="alert" className="text-sm text-destructive">{chartError}</p>}
            <Button
              variant="outline"
              className="gap-1"
              disabled={!exportable}
              onClick={async () => {
                if (!(await onRecordExport("text"))) return;
                await navigator.clipboard.writeText(document);
                toast({ title: "Copied", description: "The approved document is on your clipboard. Nothing has been sent." });
              }}
            >
              Copy the approved document
            </Button>
          </>
        )}
        {!approved && <Button variant="ghost" onClick={onSave}>Save without approving</Button>}
      </div>

      {approved && unsaved && (
        <p className="text-xs text-warning-foreground">Save the form before exporting it; the approval is not yet stored.</p>
      )}

      {exports.length > 0 && (
        <div className="space-y-1 text-xs">
          <p className="font-medium">Exports recorded</p>
          <ul className="space-y-0.5 text-muted-foreground">
            {exports.map((row) => (
              <li key={row.id}>
                {row.format} · from version {row.draft_version} · {new Date(row.generated_at).toLocaleString()}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">A record that a document was produced. Not that it was sent, submitted or filed.</p>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Approving records that you stand behind these answers. It does not send, submit or file anything, and
        this fictional form has nowhere to go.
      </p>
    </div>
  );
}
