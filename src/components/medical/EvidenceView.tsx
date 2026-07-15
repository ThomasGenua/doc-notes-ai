import { useState } from "react";
import { BookOpen, Search, Loader2, Sparkles, Copy, Check, Filter, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { CitationList, type Citation } from "./CitationList";

type SourceType = "any" | "guideline" | "trial" | "meta-analysis" | "review";
type StudyType =
  | "any"
  | "rct"
  | "cohort"
  | "case-control"
  | "cross-sectional"
  | "systematic-review"
  | "meta-analysis";

interface EvidenceFilters {
  sourceType: SourceType;
  studyType: StudyType;
  yearFrom: number;
  yearTo: number;
}

interface EvidenceResult {
  question: string;
  answer: string;
  citations: Citation[];
  filters: EvidenceFilters;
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

export function EvidenceView() {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<EvidenceResult[]>([]);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [filters, setFilters] = useState<EvidenceFilters>(DEFAULT_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { toast } = useToast();

  const runQuery = async (q: string) => {
    if (!q.trim() || loading) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("evidence-search", {
        body: { question: q, filters },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setResults((prev) => [
        {
          question: q,
          answer: data.answer ?? "",
          citations: data.citations ?? [],
          filters: { ...filters },
        },
        ...prev,
      ]);
      setQuestion("");
    } catch (e) {
      toast({
        title: "Evidence lookup failed",
        description: e instanceof Error ? e.message : "Please try again",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const copyResult = async (r: EvidenceResult, idx: number) => {
    const cites = r.citations
      .map((c, i) => `[${c.n ?? i + 1}] ${c.title}${c.source ? ` — ${c.source}` : ""}${c.url ? ` (${c.url})` : ""}`)
      .join("\n");
    await navigator.clipboard.writeText(`${r.question}\n\n${r.answer}\n\nSources:\n${cites}`);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 1500);
    toast({ title: "Copied to clipboard" });
  };

  const activeCount =
    (filters.sourceType !== "any" ? 1 : 0) +
    (filters.studyType !== "any" ? 1 : 0) +
    (filters.yearFrom !== DEFAULT_FILTERS.yearFrom || filters.yearTo !== DEFAULT_FILTERS.yearTo ? 1 : 0);

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-start gap-3">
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

        <Card className="p-4 space-y-3">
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
                {filtersActive(r.filters) && (
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {summarizeFilters(r.filters).map((chip) => (
                      <Badge key={chip} variant="outline" className="text-[10px] py-0 h-4">
                        {chip}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
              <Button variant="ghost" size="sm" onClick={() => copyResult(r, idx)} className="shrink-0">
                {copiedIdx === idx ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              </Button>
            </div>
            <div className="prose prose-sm dark:prose-invert max-w-none prose-headings:text-foreground prose-p:text-foreground prose-li:text-foreground prose-strong:text-foreground">
              <ReactMarkdown>{r.answer}</ReactMarkdown>
            </div>
            <CitationList citations={r.citations} />
          </Card>
        ))}
      </div>
    </div>
  );
}
