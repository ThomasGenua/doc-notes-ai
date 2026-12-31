import { ResultReviewHost } from './ResultReviewDialog';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useReviewDisclosure } from '@/hooks/useReviewDisclosure';
import { ReferralMonitor } from './ReferralMonitor';
import { loopState, type LoopStage } from '@/lib/referralLoop';

const PAGE_SIZE = 100;

interface ReferralRecord {
  id: string;
  patient_id: string | null;
  patient_name: string;
  specialist_name: string;
  status: string;
  urgency: string;
  created_at: string;
  sent_at: string | null;
  report_received_at: string | null;
  acknowledged_at: string | null;
  provider_confirmed_at: string | null;
}

interface ReferralAttentionRow {
  id: string;
  patient_id: string | null;
  patient_name: string;
  specialist_name: string;
  stage: LoopStage;
  daysWaiting: number;
  overdue: boolean;
}

interface ReferralResult {
  owner: string;
  rows: ReferralAttentionRow[];
  more: boolean;
  error: boolean;
}

/** Outstanding referral loops, separate from the documentation check's claim. */
export function ReferralAttention({ onOpenPatient }: { onOpenPatient?: (patientId: string) => void }) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const owner = user?.id;
  const [tracking, setTracking] = useReviewDisclosure();
  const [epoch, setEpoch] = useState(0);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [result, setResult] = useState<ReferralResult | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    if (!owner) {
      setResult(null);
      setLoading(false);
      return;
    }

    void (async () => {
      try {
        const referrals: ReferralRecord[] = [];
        // Read one extra row so a full page is never presented as complete.
        for (let offset = 0; offset <= limit; offset += PAGE_SIZE) {
          const end = Math.min(offset + PAGE_SIZE - 1, limit);
          const { data, error } = await supabase.from('referrals')
            .select('id,patient_id,patient_name,specialist_name,status,urgency,created_at,sent_at,report_received_at,acknowledged_at,provider_confirmed_at')
            .eq('physician_id', owner)
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(offset, end);
          if (cancelled) return;
          if (error) throw new Error('Referral read failed');
          const page = (data ?? []) as unknown as ReferralRecord[];
          referrals.push(...page);
          if (page.length < end - offset + 1) break;
        }
        const rows = referrals.slice(0, limit).flatMap(row => {
          const loop = loopState({
            status: row.status,
            urgency: row.urgency,
            createdAt: row.created_at,
            sentAt: row.sent_at,
            providerConfirmedAt: row.provider_confirmed_at,
            reportReceivedAt: row.report_received_at,
            acknowledgedAt: row.acknowledged_at,
          });
          if (!loop.overdue && loop.stage !== 'awaiting-review') return [];
          return [{
            id: row.id,
            patient_id: row.patient_id,
            patient_name: row.patient_name,
            specialist_name: row.specialist_name,
            stage: loop.stage,
            daysWaiting: Math.floor(loop.daysWaiting ?? 0),
            overdue: loop.overdue,
          }];
        });
        if (!cancelled) setResult({ owner, rows, more: referrals.length > limit, error: false });
      } catch {
        if (!cancelled) setResult({ owner, rows: [], more: false, error: true });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [owner, epoch, limit]);

  const current = result?.owner === owner ? result : null;
  if (!owner) return null;

  return <ResultReviewHost key={owner}><Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle className="text-base">{ui('Referral follow-up')}</CardTitle>
      <Button type="button" size="sm" variant="outline" aria-expanded={tracking} onClick={() => setTracking(!tracking)}>
        {tracking ? ui('Close') : ui('Track all referrals')}
      </Button>
      {!tracking && <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => { setLimit(PAGE_SIZE); setEpoch(value => value + 1); }}>
        {ui('Refresh referral follow-up')}
      </Button>}
    </CardHeader>
    <CardContent className="space-y-2">
      <p className="text-xs text-muted-foreground">{ui('This list is not part of the documentation check above.')}</p>
      {tracking ? <ReferralMonitor key={owner} onOpenPatient={onOpenPatient} onReportChange={() => setEpoch(value => value + 1)} /> : loading ? <p role="status">{ui('Checking referral follow-up…')}</p>
        : current?.error || !current ? <p role="alert">{ui('Referral follow-up could not be checked. Do not treat this as an empty list. Refresh to retry.')}</p>
          : <>
            {!current.rows.length && <p>{ui(current.more ? 'No outstanding follow-up in the loaded referrals; more referrals remain.' : 'No outstanding referral follow-up.')}</p>}
            <ul className="space-y-2">{current.rows.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{row.patient_name} · {row.specialist_name} · <span className={row.overdue ? 'text-destructive font-medium' : ''}>{loopLabel(row, ui)}</span></span>
              {row.patient_id && onOpenPatient && <Button type="button" size="sm" variant="outline" onClick={() => onOpenPatient(row.patient_id!)}>{ui('Open the chart')}</Button>}
            </li>)}</ul>
            {current.more && <div className="space-y-2">
              <p className="text-sm">{ui('More referrals remain to be checked. This list may be incomplete.')}</p>
              <Button type="button" variant="outline" onClick={() => setLimit(value => value + PAGE_SIZE)}>{ui('Load more referrals')}</Button>
            </div>}
          </>}
    </CardContent>
  </Card></ResultReviewHost>;
}

function loopLabel(loop: Pick<ReferralAttentionRow, 'stage' | 'daysWaiting' | 'overdue'>, ui: ReturnType<typeof useUiTranslation>): string {
  if (loop.stage === 'awaiting-review') {
    return loop.overdue ? ui('Report unread for {days} days', { days: loop.daysWaiting }) : ui('Awaiting report review');
  }
  if (loop.stage === 'awaiting-report') {
    return loop.overdue ? ui('Referral follow-up overdue for {days} days', { days: loop.daysWaiting }) : ui('Awaiting report');
  }
  return loop.overdue ? ui('Referral not sent for {days} days', { days: loop.daysWaiting }) : ui('Not yet sent');
}
