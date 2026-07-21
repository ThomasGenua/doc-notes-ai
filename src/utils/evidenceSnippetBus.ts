// Shared bus for passing an Evidence snippet as extra context to CDS /
// Treatment Suggestions. Persists in sessionStorage so it survives view
// switches within the same tab, and fires a custom event so open widgets
// can react immediately.

export type SnippetTarget = "cds" | "treatment";

export interface SnippetCitation {
  n?: number;
  title: string;
  source?: string;
  url?: string;
}

export interface EvidenceSnippet {
  text: string;
  question?: string;
  sourceLabel?: string;
  citations?: SnippetCitation[];
  savedAt: number;
}

const KEY = (t: SnippetTarget) => `lovable.evidenceSnippet.${t}`;
const EVENT = "lovable:evidence-snippet";

export function setEvidenceSnippet(target: SnippetTarget, snippet: EvidenceSnippet) {
  try {
    sessionStorage.setItem(KEY(target), JSON.stringify(snippet));
    window.dispatchEvent(new CustomEvent(EVENT, { detail: { target } }));
  } catch (e) {
    console.error("setEvidenceSnippet failed", e);
  }
}

export function getEvidenceSnippet(target: SnippetTarget): EvidenceSnippet | null {
  try {
    const raw = sessionStorage.getItem(KEY(target));
    return raw ? (JSON.parse(raw) as EvidenceSnippet) : null;
  } catch {
    return null;
  }
}

export function clearEvidenceSnippet(target: SnippetTarget) {
  try {
    sessionStorage.removeItem(KEY(target));
    window.dispatchEvent(new CustomEvent(EVENT, { detail: { target } }));
  } catch {
    /* noop */
  }
}

export function onEvidenceSnippetChange(
  target: SnippetTarget,
  cb: (snippet: EvidenceSnippet | null) => void,
) {
  const handler = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (!detail || detail.target === target) cb(getEvidenceSnippet(target));
  };
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}

export function formatSnippetForPrompt(s: EvidenceSnippet): string {
  const parts = [
    "The clinician attached the following Evidence excerpt as additional context.",
    "Weight it appropriately and cite from it if you incorporate its guidance.",
  ];
  if (s.question) parts.push(`Original question: ${s.question}`);
  if (s.sourceLabel) parts.push(`Source: ${s.sourceLabel}`);
  parts.push("Excerpt:", s.text);
  if (s.citations && s.citations.length) {
    parts.push(
      "",
      "Originating sources from the Evidence snippet (reuse these numbers/URLs in your citations when the recommendation derives from them):",
      ...s.citations.map(
        (c, i) =>
          `[${c.n ?? i + 1}] ${c.title}${c.source ? ` — ${c.source}` : ""}${c.url ? ` (${c.url})` : ""}`,
      ),
    );
  }
  return parts.join("\n");
}
