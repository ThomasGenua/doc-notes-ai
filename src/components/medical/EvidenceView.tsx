import { useState, useEffect, useCallback, useRef } from "react";
import {
  BookOpen, Search, Loader2, Sparkles, Copy, Check, Filter, X,
  History as HistoryIcon, User as UserIcon, Trash2, FileText,
  Scissors, Stethoscope, Pill, ClipboardList, ChevronDown,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger,
} from "@/components/ui/sheet";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";

import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { CitationList, type Citation } from "./CitationList";
import { citationsToJson, verifyCitations } from "@/lib/citations";
import type { Json } from "@/integrations/supabase/types";
import { buildPatientEvidenceContext } from "@/utils/patientEvidenceContext";
import { setEvidenceSnippet, type SnippetTarget } from "@/utils/evidenceSnippetBus";
import { EVIDENCE_TEMPLATES, type EvidenceTemplateId } from "@/utils/evidenceTemplates";


type SourceType = "any" | "guideline" | "trial" | "meta-analysis" | "review";
type StudyType =
  | "any" | "rct" | "cohort" | "case-control"
  | "cross-sectional" | "systematic-review" | "meta-analysis";

interface EvidenceFilters {
  sourceType: SourceType;
  studyType: StudyType;
  yearFrom: number;
  yearTo: number;
}

interface EvidenceResult {
  /**
   * Stable local handle. savedId is absent until the row is written and stays
   * absent for an unauthenticated run, so it cannot be used to find this
   * result again when verification completes.
   */
  localId: string;
  question: string;
  answer: string;
  citations: Citation[];
  filters: EvidenceFilters;
  patientId?: string | null;
  patientLabel?: string | null;
  savedId?: string;
  /** Source checking is still running for this answer. */
  verifying?: boolean;
}

interface HistoryRow {
  id: string;
  question: string;
  answer: string;
  citations: Citation[];
  filters: EvidenceFilters;
  patient_id: string | null;
  created_at: string;
}

interface EvidenceViewProps {
  initialPatientId?: string | null;
  initialPatientLabel?: string | null;
  initialQuestion?: string | null;
  onClearInitial?: () => void;
  onNavigate?: (view: "clinical-decision-support" | "patients") => void;
}

const CURRENT_YEAR = new Date().getFullYear();

const DEFAULT_FILTERS: EvidenceFilters = {
  sourceType: "any",
  studyType: "any",
  yearFrom: CURRENT_YEAR - 10,
  yearTo: CURRENT_YEAR,
};

const SOURCE_LABELS: Record<SourceType, string> = {
  any: "Any source",
  guideline: "Guidelines only",
  trial: "Clinical trials",
  "meta-analysis": "Meta-analyses",
  review: "Reviews",
};

const STUDY_LABELS: Record<StudyType, string> = {
  any: "Any study design",
  rct: "Randomized controlled trial",
  cohort: "Cohort study",
  "case-control": "Case-control",
  "cross-sectional": "Cross-sectional",
  "systematic-review": "Systematic review",
  "meta-analysis": "Meta-analysis",
};

const SUGGESTED = [
  "First-line treatment for HFpEF in CKD stage 4?",
  "SGLT2i vs GLP-1 RA for T2DM with ASCVD — which first?",
  "Duration of DAPT after DES in patient at high bleeding risk?",
  "PPI deprescribing approach for long-term users?",
];

const LANDMARK_TRIALS = [
  "DAPA-HF", "EMPEROR-Reduced", "PARADIGM-HF", "PARAGON-HF",
  "SPRINT", "STEP", "SELECT", "FOURIER", "PIONEER-HF", "COMPASS",
];

function filtersActive(f: EvidenceFilters): boolean {
  return (
    f.sourceType !== "any" ||
    f.studyType !== "any" ||
    f.yearFrom !== DEFAULT_FILTERS.yearFrom ||
    f.yearTo !== DEFAULT_FILTERS.yearTo
  );
}

function summarizeFilters(f: EvidenceFilters): string[] {
  const chips: string[] = [];
  if (f.sourceType !== "any") chips.push(SOURCE_LABELS[f.sourceType]);
  if (f.studyType !== "any") chips.push(STUDY_LABELS[f.studyType]);
  chips.push(`${f.yearFrom}–${f.yearTo}`);
  return chips;
}

export function EvidenceView({
  initialPatientId = null,
  initialPatientLabel = null,
  initialQuestion = null,
  onClearInitial,
  onNavigate,
}: EvidenceViewProps = {}) {
  const { user } = useAuth();
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<EvidenceResult[]>([]);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [copiedTemplateIdx, setCopiedTemplateIdx] = useState<number | null>(null);
  const [savedIdx, setSavedIdx] = useState<number | null>(null);

  const [filters, setFilters] = useState<EvidenceFilters>(DEFAULT_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [patientId, setPatientId] = useState<string | null>(initialPatientId);
  const [patientLabel, setPatientLabel] = useState<string | null>(initialPatientLabel);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewResultIdx, setReviewResultIdx] = useState<number | null>(null);
  const [reviewTemplateId, setReviewTemplateId] = useState<EvidenceTemplateId>("study-year-finding");
  const [reviewChiefComplaint, setReviewChiefComplaint] = useState("Evidence lookup");
  const [reviewBody, setReviewBody] = useState("");
  const [reviewSelection, setReviewSelection] = useState<string>("");
  const [reviewDirty, setReviewDirty] = useState(false);
  const [reviewSaving, setReviewSaving] = useState(false);
  const { toast } = useToast();
  const autoRanRef = useRef(false);


  const loadHistory = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase
      .from("evidence_queries")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);
    if (data) {
      setHistory(
        data.map((r) => ({
          id: r.id,
          question: r.question,
          answer: r.answer,
          citations: (r.citations as unknown as Citation[]) ?? [],
          filters: (r.filters as unknown as EvidenceFilters) ?? DEFAULT_FILTERS,
          patient_id: r.patient_id,
          created_at: r.created_at,
        })),
      );
    }
  }, [user]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const runQuery = useCallback(
    async (q: string, opts?: { pid?: string | null; plabel?: string | null }) => {
      const activePid = opts?.pid !== undefined ? opts.pid : patientId;
      const activePlabel = opts?.plabel !== undefined ? opts.plabel : patientLabel;
      if (!q.trim() || loading) return;
      setLoading(true);
      try {
        let patientContext: string | undefined;
        if (activePid) {
          try {
            patientContext = await buildPatientEvidenceContext(activePid);
          } catch (e) {
            console.error("patient context build failed", e);
          }
        }
        const { data, error } = await supabase.functions.invoke("evidence-search", {
          // activePid names the patient in the disclosure the edge function
          // records; the prompt itself gets the built context, not the id.
          body: { question: q, filters, patientContext, patientId: activePid ?? null },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        const answer = data.answer ?? "";
        const citations = (data.citations ?? []) as Citation[];

        let savedId: string | undefined;
        if (user) {
          // fire-and-forget: the answer is already on screen; a lost history row costs a re-ask.
          const { data: inserted } = await supabase
            .from("evidence_queries")
            .insert({
              user_id: user.id,
              patient_id: activePid,
              question: q,
              answer,
              citations: citationsToJson(citations),
              filters: filters as unknown as Json,
            })
            .select("id")
            .maybeSingle();
          savedId = inserted?.id;
        }

        const localId = crypto.randomUUID();
        setResults((prev) => [
          {
            localId,
            question: q,
            answer,
            citations,
            filters: { ...filters },
            patientId: activePid,
            patientLabel: activePlabel,
            savedId,
            verifying: citations.length > 0,
          },
          ...prev,
        ]);
        setQuestion("");
        loadHistory();

        // Source checking runs after the answer is on screen rather than
        // before it. Each citation costs a rate-limited round trip to PubMed,
        // and making a clinician wait several seconds to read an answer they
        // can already act on is a worse trade than showing the badges a moment
        // late.
        if (citations.length > 0) {
          void (async () => {
            const verified = await verifyCitations(citations);
            setResults((prev) =>
              prev.map((r) =>
                r.localId === localId ? { ...r, citations: verified, verifying: false } : r,
              ),
            );
            // Persist the verdicts so reopening from history does not re-spend
            // the rate-limit budget re-deriving what is already known.
            if (savedId) {
              // Best-effort cache write: the verdicts are already on screen, so
              // a failure costs a re-derivation later and nothing else. Logged
              // rather than surfaced, but no longer silently discarded.
              const { error } = await supabase
                .from("evidence_queries")
                .update({ citations: citationsToJson(verified) })
                .eq("id", savedId);
              if (error) {
                console.error("could not cache citation verdicts", error);
              }
            }
          })();
        }
      } catch (e) {
        toast({
          title: "Evidence lookup failed",
          description: e instanceof Error ? e.message : "Please try again",
          variant: "destructive",
        });
      } finally {
        setLoading(false);
      }
    },
    [filters, loading, patientId, patientLabel, user, loadHistory, toast],
  );

  // Auto-run on initial patient + question
  useEffect(() => {
    if (autoRanRef.current) return;
    if (initialQuestion && user) {
      autoRanRef.current = true;
      runQuery(initialQuestion, { pid: initialPatientId, plabel: initialPatientLabel });
      onClearInitial?.();
    }
  }, [initialQuestion, initialPatientId, initialPatientLabel, user, runQuery, onClearInitial]);

  const copyResult = async (r: EvidenceResult, idx: number) => {
    const cites = r.citations
      .map((c, i) => `[${c.n ?? i + 1}] ${c.title}${c.source ? ` — ${c.source}` : ""}${c.url ? ` (${c.url})` : ""}`)
      .join("\n");
    await navigator.clipboard.writeText(`${r.question}\n\n${r.answer}\n\nSources:\n${cites}`);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 1500);
    toast({ title: "Copied to clipboard" });
  };

  const getSelectedText = (): string => {
    const sel = window.getSelection?.();
    const text = sel?.toString().trim() ?? "";
    return text;
  };

  const openReview = (
    r: EvidenceResult,
    idx: number,
    templateId: EvidenceTemplateId,
  ) => {
    if (!user || !r.patientId) return;
    const tmpl = EVIDENCE_TEMPLATES.find((t) => t.id === templateId);
    if (!tmpl) return;
    const selection = getSelectedText();
    const body = tmpl.format({
      question: r.question,
      answer: r.answer,
      selection,
      citations: r.citations,
    });
    setReviewResultIdx(idx);
    setReviewTemplateId(templateId);
    setReviewSelection(selection);
    setReviewBody(body);
    setReviewChiefComplaint(
      templateId === "study-year-finding" && !selection
        ? "Evidence lookup"
        : `Evidence — ${tmpl.label}`,
    );
    setReviewDirty(false);
    setReviewOpen(true);
  };

  const changeReviewTemplate = (templateId: EvidenceTemplateId) => {
    setReviewTemplateId(templateId);
    if (reviewDirty) return; // don't clobber user edits
    if (reviewResultIdx === null) return;
    const r = results[reviewResultIdx];
    const tmpl = EVIDENCE_TEMPLATES.find((t) => t.id === templateId);
    if (!r || !tmpl) return;
    setReviewBody(
      tmpl.format({
        question: r.question,
        answer: r.answer,
        selection: reviewSelection,
        citations: r.citations,
      }),
    );
    setReviewChiefComplaint(`Evidence — ${tmpl.label}`);
  };

  const confirmInsertReviewed = async () => {
    if (reviewResultIdx === null) return;
    const r = results[reviewResultIdx];
    if (!user || !r?.patientId) return;
    if (!reviewBody.trim()) {
      toast({ title: "Note is empty", variant: "destructive" });
      return;
    }
    setReviewSaving(true);
    const { error } = await supabase.from("patient_notes").insert({
      physician_id: user.id,
      patient_id: r.patientId,
      patient_name: r.patientLabel ?? "Patient",
      chief_complaint: reviewChiefComplaint || "Evidence lookup",
      notes: reviewBody,
    });
    setReviewSaving(false);
    if (error) {
      toast({ title: "Save failed", description: error.message, variant: "destructive" });
      return;
    }
    setSavedIdx(reviewResultIdx);
    setTimeout(() => setSavedIdx(null), 1800);
    setReviewOpen(false);
    toast({ title: "Inserted into patient notes" });
  };

  const saveToNote = (r: EvidenceResult, idx: number) => {
    // Legacy entry point — now opens the review modal with the default template.
    const selection = getSelectedText();
    openReview(r, idx, selection ? "bottom-line" : "study-year-finding");
  };


  const sendToTool = (r: EvidenceResult, target: SnippetTarget) => {
    const selection = getSelectedText();
    const text = selection || r.answer;
    if (!text.trim()) {
      toast({ title: "Nothing to send", variant: "destructive" });
      return;
    }
    const citedNums = new Set<number>();
    for (const m of text.matchAll(/\[(\d+)\]/g)) citedNums.add(Number(m[1]));
    const filteredCitations =
      selection && citedNums.size > 0
        ? r.citations.filter((c, i) => citedNums.has(c.n ?? i + 1))
        : r.citations;
    setEvidenceSnippet(target, {
      text,
      question: r.question,
      sourceLabel: r.patientLabel
        ? `Evidence — ${r.patientLabel}`
        : "Evidence lookup",
      citations: filteredCitations,
      savedAt: Date.now(),
    });
    const label =
      target === "cds" ? "Clinical Decision Support" : "Treatment Suggestions";
    toast({
      title: `Snippet sent to ${label}`,
      description: selection
        ? "Your highlighted text will be used as extra context."
        : "The full answer will be used as extra context.",
    });
    if (target === "cds") {
      onNavigate?.("clinical-decision-support");
    } else {
      // Treatment suggestions widget lives inside patient detail.
      onNavigate?.("patients");
    }
  };

  const copyTemplated = async (r: EvidenceResult, idx: number, templateId: EvidenceTemplateId) => {
    const tmpl = EVIDENCE_TEMPLATES.find((t) => t.id === templateId);
    if (!tmpl) return;
    const selection = getSelectedText();
    const text = tmpl.format({
      question: r.question,
      answer: r.answer,
      selection,
      citations: r.citations,
    });
    await navigator.clipboard.writeText(text);
    setCopiedTemplateIdx(idx);
    setTimeout(() => setCopiedTemplateIdx(null), 1500);
    toast({
      title: `Copied — ${tmpl.label}`,
      description: selection ? "Used your highlighted excerpt." : "Used full answer.",
    });
  };

  const insertTemplatedIntoNote = (
    r: EvidenceResult,
    idx: number,
    templateId: EvidenceTemplateId,
  ) => {
    openReview(r, idx, templateId);
  };


  const openFromHistory = (h: HistoryRow) => {
    setResults((prev) => [

      {
        // Verdicts were stored with the row, so reopening an old answer shows
        // the badges it already had without re-querying PubMed.
        localId: crypto.randomUUID(),
        question: h.question,
        answer: h.answer,
        citations: h.citations,
        filters: h.filters,
        patientId: h.patient_id,
        patientLabel: null,
        savedId: h.id,
      },
      ...prev,
    ]);
    setHistoryOpen(false);
  };

  const deleteHistory = async (id: string) => {
    // fire-and-forget: removed optimistically; a failed delete just reappears on the next load.
    await supabase.from("evidence_queries").delete().eq("id", id);
    setHistory((prev) => prev.filter((h) => h.id !== id));
  };

  const activeCount =
    (filters.sourceType !== "any" ? 1 : 0) +
    (filters.studyType !== "any" ? 1 : 0) +
    (filters.yearFrom !== DEFAULT_FILTERS.yearFrom || filters.yearTo !== DEFAULT_FILTERS.yearTo ? 1 : 0);

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
              <BookOpen className="w-5 h-5 text-primary" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl md:text-2xl font-semibold text-foreground">Evidence</h1>
              <p className="text-sm text-muted-foreground">
                Ask any clinical question — get a synthesized, citation-backed answer.
              </p>
            </div>
          </div>
          <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
            <SheetTrigger asChild>
              <Button variant="outline" size="sm" className="shrink-0">
                <HistoryIcon className="w-4 h-4" />
                <span className="hidden sm:inline">History</span>
                {history.length > 0 && (
                  <Badge variant="secondary" className="ml-1 h-5 px-1.5">{history.length}</Badge>
                )}
              </Button>
            </SheetTrigger>
            <SheetContent className="w-full sm:max-w-md overflow-y-auto">
              <SheetHeader>
                <SheetTitle>Search history</SheetTitle>
              </SheetHeader>
              <div className="mt-4 space-y-2">
                {history.length === 0 && (
                  <p className="text-sm text-muted-foreground">No saved lookups yet.</p>
                )}
                {history.map((h) => (
                  <div
                    key={h.id}
                    className="border border-border rounded-lg p-3 hover:bg-accent/40 transition-colors"
                  >
                    <button
                      onClick={() => openFromHistory(h)}
                      className="text-left w-full text-sm text-foreground line-clamp-2"
                    >
                      {h.question}
                    </button>
                    <div className="flex items-center justify-between mt-2">
                      <span className="text-[10px] text-muted-foreground">
                        {new Date(h.created_at).toLocaleString()}
                        {h.patient_id ? " · patient" : ""}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-muted-foreground hover:text-destructive"
                        onClick={() => deleteHistory(h.id)}
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </SheetContent>
          </Sheet>
        </div>

        <Card className="p-4 space-y-3">
          {patientId && (
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="secondary" className="gap-1">
                <UserIcon className="w-3 h-3" />
                {patientLabel ?? "Patient context"}
              </Badge>
              <span className="text-xs text-muted-foreground">
                Chart context will be included in the search.
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-xs"
                onClick={() => { setPatientId(null); setPatientLabel(null); }}
              >
                <X className="w-3 h-3" />
                Clear
              </Button>
            </div>
          )}

          <Textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g., What's the evidence for SGLT2 inhibitors in HFpEF?"
            className="min-h-[80px] resize-none"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                runQuery(question);
              }
            }}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setFiltersOpen((v) => !v)}
              className="shrink-0"
            >
              <Filter className="w-4 h-4" />
              Filters
              {activeCount > 0 && (
                <Badge variant="secondary" className="ml-1 h-5 px-1.5">
                  {activeCount}
                </Badge>
              )}
            </Button>
            {filtersActive(filters) &&
              summarizeFilters(filters).map((chip) => (
                <Badge key={chip} variant="outline" className="text-xs">
                  {chip}
                </Badge>
              ))}
            {filtersActive(filters) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setFilters(DEFAULT_FILTERS)}
                className="h-7 px-2 text-xs text-muted-foreground"
              >
                <X className="w-3 h-3" />
                Reset
              </Button>
            )}
          </div>

          {filtersOpen && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border">
              <div className="space-y-1.5">
                <Label className="text-xs">Source type</Label>
                <Select
                  value={filters.sourceType}
                  onValueChange={(v) => setFilters((f) => ({ ...f, sourceType: v as SourceType }))}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(SOURCE_LABELS) as SourceType[]).map((k) => (
                      <SelectItem key={k} value={k}>{SOURCE_LABELS[k]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Study design</Label>
                <Select
                  value={filters.studyType}
                  onValueChange={(v) => setFilters((f) => ({ ...f, studyType: v as StudyType }))}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(STUDY_LABELS) as StudyType[]).map((k) => (
                      <SelectItem key={k} value={k}>{STUDY_LABELS[k]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Year from</Label>
                <Input
                  type="number"
                  min={1950}
                  max={CURRENT_YEAR}
                  value={filters.yearFrom}
                  onChange={(e) =>
                    setFilters((f) => ({ ...f, yearFrom: Number(e.target.value) || f.yearFrom }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Year to</Label>
                <Input
                  type="number"
                  min={1950}
                  max={CURRENT_YEAR}
                  value={filters.yearTo}
                  onChange={(e) =>
                    setFilters((f) => ({ ...f, yearTo: Number(e.target.value) || f.yearTo }))
                  }
                />
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              ⌘/Ctrl + Enter to search. AI-generated — verify against source before clinical use.
            </p>
            <Button
              onClick={() => runQuery(question)}
              disabled={loading || !question.trim()}
              variant="medical"
              className="shrink-0"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              Search evidence
            </Button>
          </div>
        </Card>

        {results.length === 0 && !loading && (
          <div className="space-y-4">
            <Card className="p-4">
              <div className="flex items-center gap-2 mb-3">
                <Sparkles className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-semibold">Try a sample question</h3>
              </div>
              <div className="flex flex-wrap gap-2">
                {SUGGESTED.map((s) => (
                  <button
                    key={s}
                    onClick={() => runQuery(s)}
                    className="text-xs px-3 py-1.5 rounded-full bg-accent hover:bg-accent/80 text-accent-foreground transition-colors text-left"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </Card>
            <Card className="p-4">
              <h3 className="text-sm font-semibold mb-3">Landmark trials — quick lookup</h3>
              <div className="flex flex-wrap gap-2">
                {LANDMARK_TRIALS.map((t) => (
                  <Badge
                    key={t}
                    variant="secondary"
                    className="cursor-pointer hover:bg-primary hover:text-primary-foreground"
                    onClick={() => runQuery(`Summarize the ${t} trial: population, intervention, primary endpoint, key result, NNT, and clinical implications.`)}
                  >
                    {t}
                  </Badge>
                ))}
              </div>
            </Card>
          </div>
        )}

        {loading && (
          <Card className="p-6 flex items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="text-sm">Searching evidence…</span>
          </Card>
        )}

        {results.map((r, idx) => (
          <Card key={idx} className="p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground text-sm md:text-base break-words">
                  {r.question}
                </p>
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {r.patientId && (
                    <Badge variant="secondary" className="text-[10px] py-0 h-4 gap-1">
                      <UserIcon className="w-2.5 h-2.5" />
                      {r.patientLabel ?? "Patient"}
                    </Badge>
                  )}
                  {filtersActive(r.filters) &&
                    summarizeFilters(r.filters).map((chip) => (
                      <Badge key={chip} variant="outline" className="text-[10px] py-0 h-4">
                        {chip}
                      </Badge>
                    ))}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {r.patientId && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => saveToNote(r, idx)}
                    title="Save to patient notes"
                  >
                    {savedIdx === idx ? <Check className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => copyResult(r, idx)}>
                  {copiedIdx === idx ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                </Button>
              </div>
            </div>
            <div className="prose prose-sm dark:prose-invert max-w-none prose-headings:text-foreground prose-p:text-foreground prose-li:text-foreground prose-strong:text-foreground">
              <ReactMarkdown>{r.answer}</ReactMarkdown>
            </div>
            <CitationList citations={r.citations} verifying={r.verifying} />
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
              <span className="text-[11px] text-muted-foreground mr-1 flex items-center gap-1">
                <Scissors className="w-3 h-3" />
                Highlight text above, then:
              </span>
              {r.patientId && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => saveToNote(r, idx)}
                >
                  <FileText className="w-3 h-3" />
                  Insert into note
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-7 text-xs">
                    {copiedTemplateIdx === idx ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      <ClipboardList className="w-3 h-3" />
                    )}
                    Copy as template
                    <ChevronDown className="w-3 h-3 ml-0.5 opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  <DropdownMenuLabel className="text-xs">
                    Copy to clipboard
                  </DropdownMenuLabel>
                  {EVIDENCE_TEMPLATES.map((t) => (
                    <DropdownMenuItem
                      key={t.id}
                      onClick={() => copyTemplated(r, idx, t.id)}
                      className="flex-col items-start gap-0.5"
                    >
                      <span className="text-sm">{t.label}</span>
                      <span className="text-[10px] text-muted-foreground">
                        {t.description}
                      </span>
                    </DropdownMenuItem>
                  ))}
                  {r.patientId && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel className="text-xs">
                        Insert into patient notes
                      </DropdownMenuLabel>
                      {EVIDENCE_TEMPLATES.map((t) => (
                        <DropdownMenuItem
                          key={`note-${t.id}`}
                          onClick={() => insertTemplatedIntoNote(r, idx, t.id)}
                        >
                          <FileText className="w-3 h-3 mr-2" />
                          {t.label}
                        </DropdownMenuItem>
                      ))}
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>

              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => sendToTool(r, "cds")}
                title="Use snippet as extra context in Clinical Decision Support"
              >
                <Stethoscope className="w-3 h-3" />
                Use as CDS context
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => sendToTool(r, "treatment")}
                title="Use snippet as extra context in Treatment Suggestions"
              >
                <Pill className="w-3 h-3" />
                Use as Treatment context
              </Button>
            </div>
          </Card>
        ))}
      </div>

      <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Review snippet before inserting</DialogTitle>
            <DialogDescription>
              Edit the wording, formatting, or template. Nothing is saved to
              the patient chart until you confirm.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Template</Label>
                <Select
                  value={reviewTemplateId}
                  onValueChange={(v) => changeReviewTemplate(v as EvidenceTemplateId)}
                >
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {EVIDENCE_TEMPLATES.map((t) => (
                      <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {reviewDirty && (
                  <p className="text-[10px] text-muted-foreground mt-1">
                    Edits preserved. Switching template won't overwrite them.
                  </p>
                )}
              </div>
              <div>
                <Label className="text-xs">Chief complaint / note title</Label>
                <Input
                  value={reviewChiefComplaint}
                  onChange={(e) => setReviewChiefComplaint(e.target.value)}
                  className="h-9"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <Label className="text-xs">Note body</Label>
                <span className="text-[10px] text-muted-foreground">
                  {reviewBody.length} chars
                  {reviewSelection ? " · from highlighted excerpt" : ""}
                </span>
              </div>
              <Textarea
                value={reviewBody}
                onChange={(e) => { setReviewBody(e.target.value); setReviewDirty(true); }}
                className="min-h-[280px] font-mono text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (reviewResultIdx === null) return;
                const r = results[reviewResultIdx];
                const tmpl = EVIDENCE_TEMPLATES.find((t) => t.id === reviewTemplateId);
                if (!r || !tmpl) return;
                setReviewBody(
                  tmpl.format({
                    question: r.question,
                    answer: r.answer,
                    selection: reviewSelection,
                    citations: r.citations,
                  }),
                );
                setReviewDirty(false);
              }}
            >
              Reset from template
            </Button>
            <Button variant="outline" onClick={() => setReviewOpen(false)} disabled={reviewSaving}>
              Cancel
            </Button>
            <Button onClick={confirmInsertReviewed} disabled={reviewSaving || !reviewBody.trim()}>
              {reviewSaving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FileText className="w-4 h-4 mr-2" />}
              Insert into note
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

