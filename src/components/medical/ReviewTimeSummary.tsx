import { useEffect, useState } from 'react';
import { Timer } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import {
  REVIEW_SUMMARY_DAYS,
  summarizeReviewTime,
  wholeMinutes,
  type ApprovalEvent,
  type ReviewTimeSummary as Summary,
} from '@/lib/reviewTimeSummary';

/**
 * How long the clinician's own note review took this week, as measured.
 *
 * The only "time saved" figure in the app was an assumed 8 minutes per note on
 * a screen the pilot does not ship. This shows what is actually recorded at
 * signing instead, and says what it is not. Nothing renders until there is a
 * signed note to describe, and a failed read renders nothing rather than zero.
 */
export function ReviewTimeSummary() {
  const ui = useUiTranslation();
  const [summary, setSummary] = useState<Summary | null>(null);

  useEffect(() => {
    let live = true;
    const since = new Date(Date.now() - REVIEW_SUMMARY_DAYS * 24 * 60 * 60 * 1000).toISOString();
    void (async () => {
      const { data, error } = await supabase
        .from('pilot_metric_events')
        .select('note_id, duration_ms, created_at')
        .eq('event', 'note_approved')
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(1000);
      if (!live) return;
      if (error) {
        console.error('review time summary could not be loaded');
        return;
      }
      setSummary(summarizeReviewTime((data ?? []) as ApprovalEvent[]));
    })();
    return () => { live = false; };
  }, []);

  if (!summary || summary.signed === 0) return null;

  const minutes = (ms: number) => {
    const whole = wholeMinutes(ms);
    return whole === null ? ui('under a minute') : ui('{minutes} min', { minutes: whole });
  };
  const unmeasured = summary.signed - summary.measured;

  return (
    <Card data-testid="review-time-summary">
      <CardHeader className="pb-2">
        <CardTitle as="h2" className="text-lg flex items-center gap-2">
          <Timer className="w-5 h-5 text-primary" aria-hidden="true" />
          {ui('Your note review, last 7 days')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-foreground">
          {ui(summary.signed === 1 ? '{count} note signed' : '{count} notes signed', { count: summary.signed })}
        </p>
        {summary.medianMs !== null && (
          <p className="text-foreground">
            {ui('Typical review: {time} per note (median); {total} in all.', {
              time: minutes(summary.medianMs),
              total: minutes(summary.totalMs),
            })}
          </p>
        )}
        {unmeasured > 0 && (
          <p className="text-muted-foreground">
            {ui(unmeasured === 1 ? 'Review time was not recorded for 1 note.' : 'Review time was not recorded for {count} notes.', { count: unmeasured })}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {ui('Measured while each note was open and in use before signing, idle time excluded. This is time spent reviewing, not an estimate of time saved.')}
        </p>
      </CardContent>
    </Card>
  );
}
