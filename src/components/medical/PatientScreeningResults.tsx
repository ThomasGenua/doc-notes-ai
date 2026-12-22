import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { formatUiInstantDate } from '@/lib/clinicTime';
import { SCREENING_LEVELS, screeningResult, type ScreeningResult, type ScreeningRow } from '@/lib/portalScreenings';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';

/** Per instrument table. A chart shows recent answers; older ones stay on the record. */
const SHOWN = 10;

/**
 * What the patient answered on the portal by themselves: depression, anxiety
 * and social needs questionnaires, newest first.
 *
 * Nothing in the live app showed these. They sit at the top of the chart
 * because an answer here can be the reason to call the patient today, and the
 * card is absent, not empty, for a patient who never sent one.
 */
export function PatientScreeningResults({ patientId }: { patientId: string }) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const [results, setResults] = useState<ScreeningResult[]>([]);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const current = ++request.current;
    const [mood, needs] = await Promise.all([
      supabase
        .from('behavioral_screenings')
        .select('id, screening_type, responses, total_score, severity, completed_at, notes')
        .eq('patient_id', patientId)
        .eq('completed_by', 'patient')
        .order('completed_at', { ascending: false })
        .limit(SHOWN),
      supabase
        .from('sdoh_screenings')
        .select('id, screening_type, responses, total_score, risk_level, completed_at, notes')
        .eq('patient_id', patientId)
        .eq('completed_by', 'patient')
        .order('completed_at', { ascending: false })
        .limit(SHOWN),
    ]);
    if (current !== request.current) return;
    // Either one missing could be the one that matters, so neither is shown as "none".
    setFailed(Boolean(mood.error || needs.error));
    const rows = [...(mood.data ?? []), ...(needs.data ?? [])] as ScreeningRow[];
    setResults(rows.map(screeningResult).sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')));
  }, [patientId]);

  useEffect(() => {
    void load();
    return () => { request.current += 1; };
  }, [load]);

  if (!failed && results.length === 0) return null;

  return (
    <section className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card" aria-labelledby="portal-screenings">
      <div className="flex items-center gap-3">
        <ClipboardList className="w-5 h-5 text-muted-foreground" />
        <h2 id="portal-screenings" className="font-medium text-foreground">{ui('Questionnaires from the patient portal')}</h2>
      </div>
      {failed && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
          {ui('Questionnaires from the patient portal could not be loaded.')}
          <Button size="sm" variant="outline" onClick={() => void load()}>{ui('Try again')}</Button>
        </div>
      )}
      {results.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {ui('Answered by the patient without a clinician present. Questions are shown in the words the patient read.')}
        </p>
      )}
      {results.map((result, index) => (
        <details key={result.id} className="rounded-lg border border-border p-3" open={index === 0 || result.selfHarm || result.unsafeHome}>
          <summary className="cursor-pointer text-sm">
            <span className="font-medium" translate="no">{result.name}</span>
            {result.completedAt && <> · {formatUiInstantDate(result.completedAt, language)}</>}
            {result.score !== null && <> · {ui('Score {score}', { score: result.score })}</>}
            {result.level && <> ({ui(SCREENING_LEVELS[result.level])})</>}
          </summary>
          {(result.selfHarm || result.unsafeHome) && (
            <p className="mt-3 flex items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {result.selfHarm ? ui('Reported thoughts of self-harm') : ui('Does not feel safe at home')}
            </p>
          )}
          <dl className="mt-3 space-y-2 text-sm">
            {result.answers.map((entry) => (
              <div key={entry.question} className="sm:flex sm:justify-between sm:gap-4">
                <dt lang="en" translate="no">{entry.question}</dt>
                <dd className="font-medium sm:text-right" lang={entry.answer ? 'en' : undefined}>{entry.answer ?? ui('Not answered')}</dd>
              </div>
            ))}
          </dl>
          {result.note && (
            <p className="mt-3 whitespace-pre-wrap text-sm">
              <span className="text-muted-foreground">{ui('The patient added')}: </span>
              <span translate="no">{result.note}</span>
            </p>
          )}
        </details>
      ))}
    </section>
  );
}
