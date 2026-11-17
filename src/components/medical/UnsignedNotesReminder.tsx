import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { UNSIGNED_NOTE_STATUSES, isOverdueUnsigned, unsignedAge, unsignedCutoff, unsignedSince } from '@/lib/unsignedNotes';

interface Row { id: string; patient_name: string | null; created_at: string; appointment_id?: string | null; since?: string }
const LIMIT = 10;
/** Read past the shown ten, so pre-charts for visits still ahead don't crowd out overdue notes. */
const SCAN = 50;

/** Private nudge: notes left unsigned for more than a day. Opening one never signs it. */
export function UnsignedNotesReminder({ onOpenNote }: { onOpenNote: (id: string) => void }) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    let live = true;
    void (async () => {
      const now = new Date();
      const { data, error, count } = await supabase
        .from('patient_notes')
        .select('id, patient_name, created_at, appointment_id', { count: 'exact' })
        .eq('physician_id', user.id)
        .in('status', [...UNSIGNED_NOTE_STATUSES])
        .lte('created_at', unsignedCutoff(now).toISOString())
        .order('created_at', { ascending: true })
        .limit(SCAN);
      if (!live) return;
      if (error) { setFailed(true); return; }
      const fetched = (data ?? []) as unknown as Row[];
      // A note written ahead of its visit (a portal pre-chart) starts its
      // clock at the visit, so read those visits' times and drop the ones not
      // yet a day past.
      const visitIds = [...new Set(fetched.map((r) => r.appointment_id).filter((v): v is string => !!v))];
      const visitAt = new Map<string, string>();
      if (visitIds.length) {
        const visits = await supabase.from('appointments').select('id, scheduled_at').in('id', visitIds);
        if (!live) return;
        if (visits.error) { setFailed(true); return; }
        for (const v of (visits.data ?? []) as unknown as Array<{ id: string; scheduled_at: string }>) visitAt.set(v.id, v.scheduled_at);
      }
      const due = fetched
        .map((r) => ({ ...r, since: unsignedSince(r.created_at, r.appointment_id ? visitAt.get(r.appointment_id) : null) }))
        .filter((r) => isOverdueUnsigned({ status: 'draft', created_at: r.since }, now))
        .sort((a, b) => new Date(a.since).getTime() - new Date(b.since).getTime());
      setRows(due.slice(0, LIMIT));
      setTotal(Math.max(due.length, (count ?? fetched.length) - (fetched.length - due.length)));
    })();
    return () => { live = false; };
  }, [user?.id]);

  if (failed) return <section className="rounded-lg border p-4"><p role="status" className="text-sm text-destructive">{ui('Unsigned notes could not be checked.')}</p></section>;
  if (!rows || rows.length === 0) return null;
  const now = new Date();
  return (
    <section aria-label={ui('Unsigned notes')} className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold">{ui('Notes unsigned for more than a day')}</h2>
        <Badge variant="destructive">{total}</Badge>
      </div>
      <ul className="divide-y">
        {rows.map((r) => {
          const age = unsignedAge(r.since ?? r.created_at, now);
          return (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="font-medium truncate">{r.patient_name || ui('No patient linked yet')}</p>
                <p className="text-sm text-muted-foreground">
                  {age.unit === 'days' ? ui('{count} days unsigned', { count: age.value }) : ui('{count} hours unsigned', { count: age.value })}
                </p>
              </div>
              <Button size="sm" onClick={() => onOpenNote(r.id)}>{ui('Review & sign')}</Button>
            </li>
          );
        })}
      </ul>
      {total > rows.length && <p className="text-sm text-muted-foreground">{ui('Showing the oldest {count}.', { count: rows.length })}</p>}
    </section>
  );
}
