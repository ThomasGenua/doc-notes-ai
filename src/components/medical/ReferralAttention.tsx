import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { loopState } from '@/lib/referralLoop';

/** Outstanding referrals, listed beside the documentation check and not part of its claim. */
export function ReferralAttention({ onOpenPatient }: { onOpenPatient?: (patientId: string) => void }) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [rows, setRows] = useState<Array<{ id: string; patient_id: string | null; patient_name: string; specialist_name: string; label: string }>>([]);
  useEffect(() => {
    if (!user) return;
    void supabase.from('referrals').select('id,patient_id,patient_name,specialist_name,specialty,urgency,status,created_at,sent_at,report_received_at,acknowledged_at,provider_confirmed_at').eq('physician_id', user.id).limit(100).then(({ data }) => {
      const items = ((data ?? []) as Array<Record<string, string | null>>).map(row => ({ row, loop: loopState({
        status: String(row.status), urgency: String(row.urgency), createdAt: String(row.created_at),
        sentAt: row.sent_at, providerConfirmedAt: row.provider_confirmed_at, reportReceivedAt: row.report_received_at, acknowledgedAt: row.acknowledged_at,
      }) })).filter(item => item.loop.overdue || item.loop.stage === 'awaiting-review').slice(0, 20);
      setRows(items.map(item => ({ id: String(item.row.id), patient_id: item.row.patient_id, patient_name: String(item.row.patient_name), specialist_name: String(item.row.specialist_name), label: item.loop.stage })));
    });
  }, [user]);
  if (!rows.length) return null;
  return <Card>
    <CardHeader><CardTitle className="text-base">{ui('Referral follow-up')}</CardTitle></CardHeader>
    <CardContent className="space-y-2">
      <p className="text-xs text-muted-foreground">{ui('This list is not part of the documentation check above.')}</p>
      <ul className="space-y-2">{rows.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>{row.patient_name} · {row.specialist_name} · {row.label}</span>
        {row.patient_id && onOpenPatient && <Button type="button" size="sm" variant="outline" onClick={() => onOpenPatient(row.patient_id!)}>{ui('Open the chart')}</Button>}
      </li>)}</ul>
    </CardContent>
  </Card>;
}
