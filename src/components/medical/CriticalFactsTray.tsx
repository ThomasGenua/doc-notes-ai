import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ClipboardCheck, FileQuestion, Loader2, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import {
  normalizeFacts,
  checkFacts,
  proposeAddToSection,
  type CriticalFact,
  type FactCategory,
  type ProposedEdit,
} from "@/lib/criticalFacts";

/**
 * The facts a clinician must not lose, and where each one ended up.
 *
 * The grounding panel starts from the note and asks whether it is supported.
 * This starts from the ENCOUNTER and asks a narrower question about the things
 * that change management: an allergy, a dose, a side, a return precaution.
 *
 * IT WRITES NOTHING. Confirm and Dismiss are review state and never leave the
 * browser. "Add to section" builds a proposed edit, shows both texts, and
 * applies only when the clinician presses Apply — and it is not offered at all
 * on a signed note, because a signed note is immutable and offering an action
 * that cannot succeed is worse than not offering it.
 *
 * There are no audio timestamps here. The transcription route returns text
 * only, with no segment or word timings, so a timestamp would have to be
 * approximated from position in the transcript — and an approximate jump into
 * a recording is worse than none, because it looks exact.
 */

const CATEGORY_LABEL: Record<FactCategory, string> = {
  allergy: "Allergy",
  medication: "Medication",
  symptom: "Symptom",
  measurement: "Measurement",
  laterality: "Side",
  timing: "Timing",
  "follow-up": "Follow-up",
  "safety-netting": "Safety-netting",
  referral: "Referral",
};

interface CriticalFactsTrayProps {
  transcript: string;
  note: string;
  patientId?: string | null;
  /** The patient's consent for AI processing is on file; the review is not sent without it. */
  aiConsented: boolean;
  /** The template's headings, so a proposal targets a real section. */
  headings: readonly string[];
  /** Signed notes are immutable; the tray reviews but cannot propose. */
  locked?: boolean;
  /** Applies an approved proposal. Absent means proposals cannot be applied. */
  onApplyEdit?: (nextNote: string) => void;
}

type Verdict = "confirmed" | "dismissed";

export function CriticalFactsTray({
  transcript,
  note,
  patientId,
  aiConsented,
  headings,
  locked = false,
  onApplyEdit,
}: CriticalFactsTrayProps) {
  const ui = useUiTranslation();
  const { toast } = useToast();
  const [facts, setFacts] = useState<CriticalFact[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [verdicts, setVerdicts] = useState<Record<number, Verdict>>({});
  const [proposal, setProposal] = useState<{ edit: ProposedEdit; factIndex: number } | null>(null);

  /**
   * A review describes the text it was run against. The clinician edits the
   * note BECAUSE of what this said, so a result that outlived the edit would
   * be reporting on text it never read — the same failure the grounding panel
   * had, and the same fix.
   */
  useEffect(() => {
    setFacts(null);
    setVerdicts({});
    setProposal(null);
  }, [transcript, note]);

  const run = async () => {
    if (!aiConsented) return;
    if (!transcript.trim() || !note.trim()) {
      toast({
        title: ui("Nothing to review"),
        description: ui("A transcript and a note are both needed."),
        variant: "destructive",
      });
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("extract-critical-facts", {
        body: {
          transcript,
          note,
          patientId: patientId ?? null,
          // extract-critical-facts is consent-gated server-side, and without
          // this flag every invocation was refused with a 403 — the tray has
          // never returned a fact. The control is the server's lookup against
          // patient_ai_consent_events for the patientId above; this only
          // asserts the caller knows a transcript is being sent.
          aiConsent: aiConsented,
        },
      });
      if (error) throw error;
      // Quotes are re-read against the transcript, as everywhere else: a
      // fabricated quote here would send the clinician hunting for an allergy
      // nobody mentioned.
      setFacts(checkFacts(normalizeFacts(data), transcript));
    } catch (e) {
      toast({
        title: ui("Review could not run"),
        description: e instanceof Error ? e.message : "The encounter review failed.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const needsAttention = useMemo(
    () => (facts ?? []).filter((f) => f.placement !== "in-note").length,
    [facts],
  );

  const propose = (fact: CriticalFact, index: number) => {
    const heading = headings[0];
    if (!heading) return;
    const edit = proposeAddToSection(note, heading, fact.summary);
    if (!edit) {
      toast({
        title: ui("Section not found"),
        description: `The note has no “${heading}” heading to add this to.`,
        variant: "destructive",
      });
      return;
    }
    setProposal({ edit, factIndex: index });
  };

  const applyProposal = () => {
    if (!proposal || !onApplyEdit) return;
    onApplyEdit(proposal.edit.after);
    setVerdicts((prev) => ({ ...prev, [proposal.factIndex]: "confirmed" }));
    setProposal(null);
    toast({ title: ui("Added to the note"), description: ui("Review it before signing.") });
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          {facts && needsAttention > 0 ? (
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          ) : (
            <ClipboardCheck className="w-4 h-4 text-muted-foreground" />
          )}{ui("Critical facts from the encounter")}</CardTitle>
      </CardHeader>

      <CardContent className="space-y-3">
        {!facts && (
          <p className="text-sm text-muted-foreground">{ui("Compare allergies, medications, measurements, laterality, timing, follow-up, safety-netting and referrals with the encounter. Advisory only; this does not validate clinical care.")}</p>
        )}

        {facts && (
          <p className="text-sm text-muted-foreground">
            {facts.length === 0
              ? ui("Nothing extracted. That is not the same as nothing being said — read the note.")
              : needsAttention === 0
                ? ui('All {count} facts appear in the note.', { count: facts.length })
                : ui('{count} of {total} need a look.', { count: needsAttention, total: facts.length })}
          </p>
        )}

        {facts && facts.length > 0 && (
          <ul className="space-y-2">
            {facts.map((fact, i) => {
              const verdict = verdicts[i];
              return (
                <li
                  key={`${fact.category}-${i}`}
                  className={`rounded-md border border-border p-3 space-y-1.5 ${
                    verdict === "dismissed" ? "opacity-50" : "bg-muted/40"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{CATEGORY_LABEL[fact.category]}</Badge>
                    {fact.placement === "contradicted" && (
                      <Badge variant="outline" className="border-destructive/30 bg-destructive/10 text-destructive">{ui("Note disagrees")}</Badge>
                    )}
                    {fact.placement === "absent" && (
                      <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400">{ui("Not in the note")}</Badge>
                    )}
                    {verdict && (
                      <span className="text-xs text-muted-foreground">
                        {verdict === "confirmed" ? ui("Confirmed") : ui("Dismissed")}
                      </span>
                    )}
                  </div>

                  <p className="text-sm text-foreground break-words">{fact.summary}</p>
                  <p className="text-xs text-muted-foreground italic break-words">{ui("Encounter: “")}{fact.quote}”
                  </p>
                  {fact.placement === "contradicted" && fact.noteText && (
                    <p className="text-xs text-muted-foreground break-words">{ui("Note: “")}{fact.noteText}”
                    </p>
                  )}

                  {!verdict && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button type="button" size="sm" variant="outline" className="gap-1.5"
                        onClick={() => setVerdicts((p) => ({ ...p, [i]: "confirmed" }))}>
                        <Check className="w-3.5 h-3.5" />{ui("Confirm")}</Button>
                      <Button type="button" size="sm" variant="ghost" className="gap-1.5"
                        onClick={() => setVerdicts((p) => ({ ...p, [i]: "dismissed" }))}>
                        <X className="w-3.5 h-3.5" />{ui("Dismiss")}</Button>
                      {/* Only where the note is still editable and the fact is
                          missing from it. Offering this on a signed note would
                          be offering an action that cannot succeed. */}
                      {!locked && onApplyEdit && fact.placement === "absent" && (
                        <Button type="button" size="sm" variant="outline"
                          onClick={() => propose(fact, i)}>
                          {headings.length > 0
                            ? ui("Add to {heading}", { heading: headings[0] })
                            : ui("Add to note")}
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {!aiConsented && (
          <p className="text-xs text-muted-foreground" role="status">{ui("Record the patient's consent before sending a transcript to the AI service.")}</p>
        )}
        <Button variant="outline" size="sm" onClick={run} disabled={loading || !aiConsented}>
          {loading ? (
            <><Loader2 className="w-4 h-4 mr-2 animate-spin" />{ui("Reviewing")}</>
          ) : (
            <><FileQuestion className="w-4 h-4 mr-2" />{ui(facts ? "Review again" : "Review encounter")}</>
          )}
        </Button>
      </CardContent>

      {/* The proposal, as a diff. Nothing has been written at this point. */}
      <Dialog open={Boolean(proposal)} onOpenChange={(o) => !o && setProposal(null)}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{ui("Proposed addition")}</DialogTitle>
            <DialogDescription>
              {ui('Nothing changed yet. This adds one line to “{section}”.', { section: proposal?.edit.heading ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <pre className="text-xs whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3 max-h-72 overflow-y-auto">
            {proposal?.edit.after}
          </pre>
          <div className="flex gap-2">
            <Button type="button" onClick={applyProposal}>{ui("Apply to note")}</Button>
            <Button type="button" variant="ghost" onClick={() => setProposal(null)}>{ui("Cancel")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
