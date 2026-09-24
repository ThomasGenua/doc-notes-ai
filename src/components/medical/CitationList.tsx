import { ExternalLink, ShieldCheck, ShieldAlert, ShieldQuestion, Loader2 } from "lucide-react";
import {
  type Citation,
  VERIFICATION_PRESENTATION,
  citationHref,
  summarizeVerification,
  verificationWording,
} from "@/lib/citations";
import { useUiTranslation } from "@/hooks/useUiTranslation";

export type { Citation };

interface Props {
  citations: Citation[];
  title?: string;
  /** True while verification is in flight, so the list says so rather than looking unchecked. */
  verifying?: boolean;
}

const TONE_CLASSES: Record<string, string> = {
  positive: "text-success",
  warning: "text-warning",
  danger: "text-destructive",
  neutral: "text-muted-foreground",
};

function VerificationBadge({ citation }: { citation: Citation }) {
  const ui = useUiTranslation();
  const v = citation.verification;
  if (!v) return null;

  const presentation = VERIFICATION_PRESENTATION[v.status];
  const wording = verificationWording(v.status, ui);
  const Icon =
    v.status === "verified" ? ShieldCheck : v.status === "mismatch" ? ShieldAlert : ShieldQuestion;

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-medium ${TONE_CLASSES[presentation.tone]}`}
      title={wording.description}
    >
      <Icon className="w-3 h-3 shrink-0" />
      {wording.label}
    </span>
  );
}

/**
 * Renders the sources behind an AI answer, with what could be confirmed about
 * each one.
 *
 * Citations here come from a language model recalling literature, not from a
 * retrieval index, so some of them are wrong. The badges exist so a clinician
 * can see which is which at a glance instead of taking a well-formatted
 * reference on trust. A mismatch — a real identifier resolving to a different
 * paper — is called out inline, because that is the shape a fabricated
 * citation usually takes and the one most likely to be believed.
 */
export function CitationList({ citations, title, verifying = false }: Props) {
  const ui = useUiTranslation();
  if (!citations || citations.length === 0) return null;

  const summary = summarizeVerification(citations);

  return (
    <div className="mt-4 border-t border-border pt-3">
      <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          {title ?? ui("Sources")}
        </p>
        {verifying ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Loader2 className="w-3 h-3 animate-spin" />
            {ui("Checking sources…")}
          </span>
        ) : summary.checked ? (
          <span
            className={`text-[11px] font-medium ${
              summary.problems > 0 ? TONE_CLASSES.warning : TONE_CLASSES.positive
            }`}
          >
            {summary.problems > 0
              ? ui("{verified}/{total} verified · {problems} to check", {
                  verified: summary.verified,
                  total: summary.total,
                  problems: summary.problems,
                })
              : ui("{verified}/{total} verified", { verified: summary.verified, total: summary.total })}
          </span>
        ) : null}
      </div>

      <ol className="space-y-2">
        {citations.map((c, i) => {
          const n = c.n ?? i + 1;
          const href = citationHref(c);
          const v = c.verification;
          return (
            <li key={i} className="text-xs flex gap-2">
              <span className="font-mono text-muted-foreground shrink-0">[{n}]</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <p className="text-foreground break-words">{c.title}</p>
                  <VerificationBadge citation={c} />
                </div>
                {c.source && <p className="text-muted-foreground">{c.source}</p>}

                {/* Shown only when it disagrees: seeing the registry's own
                    title is what lets a clinician judge the discrepancy. */}
                {v?.status === "mismatch" && v.resolvedTitle && (
                  <p className="text-destructive mt-0.5">
                    {ui("That identifier resolves to: “{title}”", { title: v.resolvedTitle })}
                  </p>
                )}

                {href && (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-primary hover:underline break-all"
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="truncate">{href}</span>
                  </a>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {summary.checked && (
        <p className="text-[11px] text-muted-foreground mt-3">
          {ui(
            "Sources are checked against PubMed and Crossref. “Not found” does not prove a source is invented — guidelines, book chapters and very recent papers may not resolve.",
          )}
        </p>
      )}
    </div>
  );
}
