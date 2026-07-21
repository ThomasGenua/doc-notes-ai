// Structured templates for inserting Evidence snippets into clinical notes.
import type { Citation } from "@/components/medical/CitationList";

export type EvidenceTemplateId =
  | "study-year-finding"
  | "bottom-line"
  | "assessment-plan"
  | "citation-list";

export interface EvidenceTemplateInput {
  question: string;
  answer: string;
  selection?: string;
  citations: Citation[];
}

export interface EvidenceTemplate {
  id: EvidenceTemplateId;
  label: string;
  description: string;
  format: (input: EvidenceTemplateInput) => string;
}

const today = () => new Date().toISOString().slice(0, 10);

const citedIndices = (text: string): Set<number> => {
  const set = new Set<number>();
  for (const m of text.matchAll(/\[(\d+)\]/g)) set.add(Number(m[1]));
  return set;
};

const filterCitations = (text: string, citations: Citation[]): Citation[] => {
  const nums = citedIndices(text);
  if (nums.size === 0) return citations;
  return citations.filter((c, i) => nums.has(c.n ?? i + 1));
};

const parseYear = (source?: string): string => {
  const m = source?.match(/\b(19|20)\d{2}\b/);
  return m ? m[0] : "n/d";
};

const parseStudyName = (title: string, source?: string): string => {
  // Prefer ALL-CAPS acronym in title (landmark trials: DAPA-HF, EMPEROR, etc.)
  const acr = title.match(/\b([A-Z][A-Z0-9-]{2,})\b/);
  if (acr) return acr[1];
  // Otherwise use the journal/source or truncated title.
  if (source) return source.replace(/\s*\d{4}.*$/, "").trim() || title.slice(0, 60);
  return title.length > 60 ? `${title.slice(0, 57)}…` : title;
};

const bodyText = (input: EvidenceTemplateInput): string =>
  (input.selection && input.selection.trim()) || input.answer;

export const EVIDENCE_TEMPLATES: EvidenceTemplate[] = [
  {
    id: "study-year-finding",
    label: "Study / Year / Finding",
    description: "One row per cited source with study, year, and key finding.",
    format: (input) => {
      const text = bodyText(input);
      const cites = filterCitations(text, input.citations);
      const lines = cites.length
        ? cites.map((c, i) => {
            const n = c.n ?? i + 1;
            const study = parseStudyName(c.title, c.source);
            const year = parseYear(c.source);
            return `- [${n}] ${study} (${year}) — ${c.title}${c.url ? ` — ${c.url}` : ""}`;
          })
        : ["- (no citations attached)"];
      return [
        `Evidence — ${input.question}`,
        "",
        "Study / Year / Finding:",
        ...lines,
        "",
        "Summary:",
        text.trim(),
        "",
        `Reviewed ${today()}.`,
      ].join("\n");
    },
  },
  {
    id: "bottom-line",
    label: "Clinical bottom line",
    description: "Bottom-line-up-front with inline citation numbers.",
    format: (input) => {
      const text = bodyText(input);
      const cites = filterCitations(text, input.citations);
      const cited = cites
        .map((c, i) => `[${c.n ?? i + 1}] ${c.title}${c.source ? ` — ${c.source}` : ""}`)
        .join("\n");
      return [
        `Bottom line — ${input.question}`,
        "",
        text.trim(),
        "",
        cited ? `Sources:\n${cited}` : "",
      ].filter(Boolean).join("\n");
    },
  },
  {
    id: "assessment-plan",
    label: "Assessment & Plan excerpt",
    description: "Formatted for pasting into the A/P section of a note.",
    format: (input) => {
      const text = bodyText(input);
      const cites = filterCitations(text, input.citations);
      const src = cites.slice(0, 3)
        .map((c, i) => `[${c.n ?? i + 1}] ${parseStudyName(c.title, c.source)} ${parseYear(c.source)}`)
        .join("; ");
      return [
        `# Evidence review (${today()})`,
        `Question: ${input.question}`,
        "",
        "Assessment:",
        text.trim(),
        "",
        `Plan supported by: ${src || "clinician review of attached sources"}.`,
      ].join("\n");
    },
  },
  {
    id: "citation-list",
    label: "Citations only",
    description: "Just the numbered source list.",
    format: (input) => {
      const text = bodyText(input);
      const cites = filterCitations(text, input.citations);
      if (!cites.length) return "(no citations attached)";
      return cites
        .map((c, i) => {
          const n = c.n ?? i + 1;
          return `[${n}] ${c.title}${c.source ? ` — ${c.source}` : ""}${c.url ? ` (${c.url})` : ""}`;
        })
        .join("\n");
    },
  },
];
