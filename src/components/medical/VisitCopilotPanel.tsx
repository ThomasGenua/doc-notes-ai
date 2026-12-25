import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, Code2, Copy, Loader2, MessageSquareText, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { supabase } from '@/integrations/supabase/client';
import { gatewayErrorMessage } from '@/lib/scribe';
import { auditVisitCompleteness } from '@/lib/visitCompleteness';

interface CopilotCitation {
  source: 'note' | 'transcript';
  quote: string;
  verified: boolean;
}

interface CopilotAnswer {
  question: string;
  answer: string;
  citations: CopilotCitation[];
  missingFromVisit: boolean;
}

interface CodeSuggestion {
  code: string;
  description: string;
  quote: string;
  rationale: string;
  quoteVerified: boolean;
}

interface VisitCopilotPanelProps {
  patientId: string | null;
  note: string;
  transcript?: string | null;
  signed: boolean;
}

const QUICK_QUESTIONS = [
  'What medications were started, stopped or changed?',
  'What follow-up timing or return precautions were documented?',
  'What allergies or pertinent negatives were stated?',
  'What labs, imaging or referrals were ordered or reviewed?',
  'Were any red flags or safety concerns discussed?',
] as const;

export function VisitCopilotPanel({ patientId, note, transcript, signed }: VisitCopilotPanelProps) {
  const ui = useUiTranslation();
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [codingBusy, setCodingBusy] = useState(false);
  const [answers, setAnswers] = useState<CopilotAnswer[]>([]);
  const [codes, setCodes] = useState<CodeSuggestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const canRun = Boolean(patientId) && note.trim().length > 0;
  const completeness = useMemo(() => auditVisitCompleteness(note, transcript), [note, transcript]);
  const completenessFlagCount =
    (completeness.blanksCount > 0 ? 1 : 0) +
    completeness.lateralityWarnings.length +
    (completeness.transcriptNumbersOmitted.length > 0 ? 1 : 0) +
    (completeness.missingFollowUpNotice ? 1 : 0);

  const askVisit = async (overrideQuestion?: string) => {
    const q = (overrideQuestion ?? question).trim();
    if (!canRun || !q || asking) return;
    setAsking(true);
    setError(null);
    try {
      const { data, error: err } = await supabase.functions.invoke('visit-copilot', {
        body: {
          mode: 'ask',
          patientId,
          question: q,
          note,
          transcript: transcript?.trim() ? transcript : null,
          signed,
          aiConsent: true,
        },
      });
      if (err) throw err;
      const result = data as { answer?: string; citations?: CopilotCitation[]; missingFromVisit?: boolean } | null;
      if (!result || typeof result.answer !== 'string' || !result.answer.trim()) {
        throw new Error(ui('The service returned nothing to show.'));
      }
      setAnswers((prev) => [
        {
          question: q,
          answer: result.answer!.trim(),
          citations: Array.isArray(result.citations) ? result.citations : [],
          missingFromVisit: Boolean(result.missingFromVisit),
        },
        ...prev.slice(0, 7),
      ]);
      setQuestion('');
    } catch (e) {
      setError(gatewayErrorMessage(e, ui('Visit assistant could not answer right now.')));
    } finally {
      setAsking(false);
    }
  };

  const suggestDiagnosisCodes = async () => {
    if (!canRun || codingBusy) return;
    setCodingBusy(true);
    setError(null);
    try {
      const { data, error: err } = await supabase.functions.invoke('visit-copilot', {
        body: {
          mode: 'icd10-suggestions',
          patientId,
          note,
          transcript: transcript?.trim() ? transcript : null,
          signed,
          aiConsent: true,
        },
      });
      if (err) throw err;
      const result = data as { codes?: CodeSuggestion[] } | null;
      setCodes(Array.isArray(result?.codes) ? result!.codes : []);
    } catch (e) {
      setError(gatewayErrorMessage(e, ui('Diagnosis code suggestions could not be generated.')));
    } finally {
      setCodingBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="h-4 w-4 text-primary" />
          {ui('Ask this visit')}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {ui('Ask questions answered only from this visit’s note and transcript with verbatim quotes, or inspect quote-backed diagnosis code suggestions for manual review.')}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {!patientId ? (
          <p className="text-sm text-muted-foreground">{ui('Attach this note to a patient first.')}</p>
        ) : (
          <>
            {note.trim().length > 0 && (
              <details className="rounded-md border bg-muted/20 p-2.5 text-xs space-y-2">
                <summary className="cursor-pointer flex items-center justify-between gap-2 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <ClipboardCheck className="h-3.5 w-3.5 text-primary" />
                    {ui('Instant chart completeness check (no AI)')}
                  </span>
                  <Badge variant={completenessFlagCount === 0 ? 'secondary' : 'outline'}>
                    {completenessFlagCount === 0
                      ? ui('No flags detected')
                      : ui('{count} item(s) to review', { count: completenessFlagCount })}
                  </Badge>
                </summary>
                <div className="space-y-1.5 pt-1">
                  {completenessFlagCount === 0 ? (
                    <p className="text-muted-foreground">
                      {ui('No remaining blanks, unspecified paired-organ laterality, or omitted transcript numbers were detected.')}
                    </p>
                  ) : (
                    <>
                      {completeness.blanksCount > 0 && (
                        <p className="flex items-start gap-1.5 text-amber-800 dark:text-amber-300">
                          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                          <span>{ui('Blanks (***) left to fill: {count}.', { count: completeness.blanksCount })}</span>
                        </p>
                      )}
                      {completeness.lateralityWarnings.map((w) => (
                        <p key={w.structure} className="flex items-start gap-1.5 text-amber-800 dark:text-amber-300">
                          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                          <span>
                            {ui('Check laterality for "{structure}":', { structure: w.structure })}{' '}
                            <span className="text-muted-foreground" translate="no">“{w.excerpt}”</span>
                          </span>
                        </p>
                      ))}
                      {completeness.transcriptNumbersOmitted.length > 0 && (
                        <p className="flex items-start gap-1.5 text-amber-800 dark:text-amber-300">
                          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                          <span>
                            {ui('Numbers spoken in transcript not found in note:')}{' '}
                            <span translate="no">{completeness.transcriptNumbersOmitted.join(', ')}</span>
                          </span>
                        </p>
                      )}
                      {completeness.missingFollowUpNotice && (
                        <p className="flex items-start gap-1.5 text-muted-foreground">
                          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                          <span>{ui('Plan section does not mention follow-up timing or return precautions (advisory only).')}</span>
                        </p>
                      )}
                    </>
                  )}
                </div>
              </details>
            )}

            <div className="flex flex-wrap gap-1.5">
              {QUICK_QUESTIONS.map((q) => (
                <Button
                  key={q}
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={asking || !canRun}
                  onClick={() => void askVisit(q)}
                >
                  {ui(q)}
                </Button>
              ))}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="visit-copilot-question">{ui('Question about this visit')}</Label>
              <Textarea
                id="visit-copilot-question"
                rows={2}
                maxLength={600}
                value={question}
                disabled={asking}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={ui('e.g. Did the patient mention when they stopped ramipril?')}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="medical" disabled={!canRun || !question.trim() || asking} onClick={() => void askVisit()}>
                {asking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MessageSquareText className="mr-2 h-4 w-4" />}
                {ui(asking ? 'Checking visit…' : 'Ask visit')}
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={!canRun || codingBusy} onClick={() => void suggestDiagnosisCodes()}>
                {codingBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Code2 className="mr-2 h-4 w-4" />}
                {ui(codingBusy ? 'Reviewing note…' : 'Review diagnosis code suggestions')}
              </Button>
            </div>

            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

            {answers.length > 0 && (
              <div className="space-y-2.5" aria-live="polite">
                {answers.map((item, idx) => (
                  <article key={idx} className="rounded-md border bg-muted/30 p-3 space-y-1.5 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-medium" translate="no">{item.question}</p>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs gap-1 shrink-0"
                        onClick={async () => {
                          const quoteLines = item.citations.map((c) => `> "${c.quote}" (${c.source})`).join('\n');
                          const text = [item.answer, quoteLines].filter(Boolean).join('\n\n');
                          try {
                            await navigator.clipboard.writeText(text);
                            setCopiedIdx(idx);
                            setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 2000);
                          } catch {
                            setError(ui('Could not copy. Please try again.'));
                          }
                        }}
                      >
                        <Copy className="h-3 w-3" />
                        {ui(copiedIdx === idx ? 'Copied' : 'Copy answer')}
                      </Button>
                    </div>
                    <p className="whitespace-pre-wrap" translate="no">{item.answer}</p>
                    {item.missingFromVisit && (
                      <Badge variant="secondary">{ui('Not documented in this visit')}</Badge>
                    )}
                    {item.citations.length > 0 && (
                      <ul className="space-y-1 pt-1">
                        {item.citations.map((cite, cIdx) => (
                          <li key={cIdx} className="border-l-2 border-primary/50 pl-2 text-xs space-y-0.5">
                            <span className="font-medium">
                              {ui(cite.source === 'transcript' ? 'Transcript quote' : 'Note quote')}
                              {cite.verified ? ' ✓' : ` (${ui('verify wording')})`}
                            </span>
                            <blockquote className="text-muted-foreground" translate="no">“{cite.quote}”</blockquote>
                          </li>
                        ))}
                      </ul>
                    )}
                  </article>
                ))}
              </div>
            )}

            {codes !== null && (
              <section className="rounded-md border p-3 space-y-2" aria-label={ui('Diagnosis code suggestions')}>
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-medium">{ui('Diagnosis code suggestions (review only)')}</h4>
                  <Badge variant="outline">{ui('Not added to claims')}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {ui('Diagnosis codes only — provincial fee schedule codes are never auto-filled. Confirm every code independently against the current classification.')}
                </p>
                {codes.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{ui('No clearly supported diagnosis codes were found in this note.')}</p>
                ) : (
                  <ul className="space-y-2">
                    {codes.map((c, idx) => (
                      <li key={`${c.code}-${idx}`} className="rounded border bg-background p-2 text-xs space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <code className="rounded bg-muted px-1.5 py-0.5 font-semibold" translate="no">{c.code}</code>
                          <span className="font-medium" translate="no">{c.description}</span>
                          {c.quoteVerified && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {ui('Quote matched')}
                            </span>
                          )}
                        </div>
                        {c.quote && <blockquote className="border-l pl-2 text-muted-foreground" translate="no">“{c.quote}”</blockquote>}
                        {c.rationale && <p className="text-muted-foreground" translate="no">{c.rationale}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
