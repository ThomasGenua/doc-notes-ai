import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { UNSIGNED_NOTE_STATUSES, unsignedAge, unsignedCutoff } from '@/lib/unsignedNotes';

interface Row { id: string; patient_name: string | null; created_at: string }
const LIMIT = 10;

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
      const { data, error, count } = await supabase
        .from('patient_notes')
        .select('id, patient_name, created_at', { count: 'exact' })
        .eq('physician_id', user.id)
        .in('status', [...UNSIGNED_NOTE_STATUSES])
        .lte('created_at', unsignedCutoff(new Date()).toISOString())
        .order('created_at', { ascending: true })
        .limit(LIMIT);
      if (!live) return;
      if (error) { setFailed(true); return; }
      setRows((data ?? []) as unknown as Row[]);
      setTotal(count ?? (data?.length ?? 0));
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
          const age = unsignedAge(r.created_at, now);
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
