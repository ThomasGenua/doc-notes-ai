import { useEffect, useRef, useState } from "react";
import { ShieldCheck, ShieldAlert, Loader2, AlertTriangle, FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api/client";
import {
  normalizeClaims,
  normalizeOmissions,
  checkEvidence,
  checkOmissions,
  isInconclusive,
  summarize,
  type GroundedClaim,
  type ClaimStatus,
  type NoteOmission,
} from "@/lib/grounding";

interface NoteGroundingPanelProps {
  /** The transcript the note was generated from. */
  transcript: string;
  /** The generated note, as shown to the clinician. */
  note: string;
  /**
   * Chart material that was available to the generator — allergies,
   * medications, active problems. Content traced here is correct even though
   * it was never said aloud, and without it every chart-derived line in the
   * note would be reported as unsupported.
   */
  chartContext?: string;
  /** Names the patient in the PHI disclosure the server records before sending. */
  patientId?: string | null;
}

const STATUS_STYLE: Record<ClaimStatus, { label: string; className: string }> = {
  contradicted: {
    label: "Contradicted",
    className: "bg-destructive/10 text-destructive border-destructive/30",
  },
  unsupported: {
    label: "Not in transcript",
    className: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
  },
  chart: { label: "From chart", className: "bg-muted text-muted-foreground border-border" },
  supported: { label: "In transcript", className: "bg-muted text-muted-foreground border-border" },
};

/**
 * Checks a generated note against the transcript before the clinician signs it.
 *
 * voice-to-note is told to write "Not documented" rather than invent, and until
 * now nothing checked whether it did. The note is the legal record of the
 * encounter and gets read downstream as fact, so an invented finding is a
 * different class of problem from an invented citation.
 *
 * Two deliberate choices about how this is presented:
 *
 * Only the findings are listed. A panel that also enumerated every correctly
 * supported line would bury two flags in forty rows, and the clinician would
 * stop opening it — the failure mode of every alert in this product.
 *
 * It never blocks signing. It runs on a model's reading of the transcript, so
 * it can miss a real problem and can flag a correct paraphrase. Gating the
 * signature on it would give it an authority it has not earned, and would make
 * a model outage a documentation outage.
 */
export function NoteGroundingPanel({
  transcript,
  note,
  chartContext,
  patientId,
}: NoteGroundingPanelProps) {
  const { toast } = useToast();
  const [claims, setClaims] = useState<GroundedClaim[] | null>(null);
  const [omissions, setOmissions] = useState<NoteOmission[]>([]);
  const [inconclusive, setInconclusive] = useState(false);
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);

  /**
   * A result describes the text it was run against, and nothing else.
   *
   * The clinician edits the note precisely BECAUSE the check flagged
   * something, so leaving the old result on screen means the reassuring
   * version of it outlives the text it was about — and the more they fix, the
   * more confidently it reassures them about a note it never read.
   */
  useEffect(() => {
    setClaims(null);
    setOmissions([]);
    setInconclusive(false);
    setLoading(false);
    return () => { requestId.current += 1; };
  }, [transcript, note, chartContext, patientId]);

  const runCheck = async () => {
    if (!transcript.trim() || !note.trim()) {
      toast({
        title: "Nothing to check",
        description: "A transcript and a generated note are both needed.",
        variant: "destructive",
      });
      return;
    }

    const id = ++requestId.current;
    setLoading(true);
    try {
      const { data, error } = await api.functions.invoke("verify-note-grounding", {
        body: {
          transcript,
          note,
          chartContext: chartContext ?? "",
          patientId: patientId ?? null,
          aiConsent: true,
        },
      });
      if (id !== requestId.current) return;
      if (error) throw error;

      // checkEvidence re-reads the model's own quotes against the sources. A
      // claim marked supported on the strength of a quote that is not actually
      // there is the one output worse than no check at all.
      const parsed = normalizeClaims(data);
      // Zero claims from a note with content is not a clean note; it is a
      // check that did not complete. Rendering that as a pass would be the
      // most dangerous output this panel has.
      setInconclusive(isInconclusive(data, note, parsed));
      setClaims(checkEvidence(parsed, { transcript, chart: chartContext ?? "" }));
      // Omissions are checked against the TRANSCRIPT alone. The chart is
      // already in the record, so its content being absent from this note is
      // not an omission — and quoting it here would flag every chart-derived
      // fact the clinician correctly left out of a visit note.
      setOmissions(checkOmissions(normalizeOmissions(data), transcript));
    } catch {
      if (id !== requestId.current) return;
      toast({
        title: "Check failed",
        description: "Could not check the note against the transcript.",
        variant: "destructive",
      });
    }
    setLoading(false);
  };

  const summary = claims ? summarize(claims, omissions) : null;
  const findings = claims?.filter((c) => c.status === "contradicted" || c.status === "unsupported") ?? [];

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          {summary && (!summary.clean || inconclusive) ? (
            <ShieldAlert className="w-4 h-4 text-destructive" />
          ) : (
            <ShieldCheck className="w-4 h-4 text-muted-foreground" />
          )}
          Check note against transcript
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-3">
        {!claims && (
          <p className="text-sm text-muted-foreground">
            Checks the note against the transcript{chartContext?.trim() ? " and the supplied chart information" : ""}.
            Review the findings alongside the source before finalizing the note.
          </p>
        )}

        {summary && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {inconclusive ? (
              <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                <AlertTriangle className="w-4 h-4" />
                Check inconclusive — nothing was returned for this note. Read it yourself.
              </span>
            ) : summary.clean ? (
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <ShieldCheck className="w-4 h-4" />
                No issues were flagged by this check. It is advisory, and does not mean the note
                is correct.
              </span>
            ) : (
              <>
                {summary.contradicted > 0 && (
                  <Badge variant="outline" className={STATUS_STYLE.contradicted.className}>
                    {summary.contradicted} contradicted
                  </Badge>
                )}
                {summary.unsupported > 0 && (
                  <Badge variant="outline" className={STATUS_STYLE.unsupported.className}>
                    {summary.unsupported} not in transcript
                  </Badge>
                )}
                <span className="text-muted-foreground">of {summary.total} assertions</span>
              </>
            )}
          </div>
        )}

        {findings.length > 0 && (
          <ul className="space-y-2">
            {findings.map((claim, i) => (
              <li
                key={`${claim.status}-${i}`}
                className="rounded-md border border-border bg-muted/40 p-3 space-y-1.5"
              >
                <div className="flex items-start gap-2">
                  {claim.status === "contradicted" ? (
                    <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                  ) : (
                    <FileQuestion className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1 min-w-0">
                    <p className="text-sm text-foreground break-words">{claim.text}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className={STATUS_STYLE[claim.status].className}>
                        {STATUS_STYLE[claim.status].label}
                      </Badge>
                      <span className="text-xs text-muted-foreground capitalize">{claim.section}</span>
                    </div>
                    {claim.status === "contradicted" &&
                      (claim.evidence ? (
                        <p className="text-xs text-muted-foreground italic break-words">
                          Source says: “{claim.evidence}”
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground break-words">
                          Evidence unverified — the quoted source text could not be found. The
                          warning still stands; check this against the transcript yourself.
                        </p>
                      ))}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        {omissions.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              Discussed in the encounter, not found in the note. These are prompts to check, not
              defects — content can be deliberately left out, and this cannot tell the difference.
            </p>
            <ul className="space-y-2">
              {omissions.map((omission, i) => (
                <li
                  key={`omission-${i}`}
                  className="rounded-md border border-border bg-muted/40 p-3 space-y-1.5"
                >
                  <div className="flex items-start gap-2">
                    <FileQuestion className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <p className="text-sm text-foreground break-words">{omission.summary}</p>
                      <Badge variant="outline" className={STATUS_STYLE.unsupported.className}>
                        Possibly not documented
                      </Badge>
                      <p className="text-xs text-muted-foreground italic break-words">
                        Transcript says: “{omission.quote}”
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <Button variant="outline" size="sm" onClick={runCheck} disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />Checking
            </>
          ) : (
            <>
              <ShieldCheck className="w-4 h-4 mr-2" />
              {claims ? "Re-check" : "Check note"}
            </>
          )}
        </Button>
      </CardContent>
    </Card>
  );
}
