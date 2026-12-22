import { useEffect, useState } from 'react';
import { FilePenLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useDemoMode } from '@/hooks/useDemoMode';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { formatClinicTime } from '@/lib/clinicTime';
import { hasWords, latestNewNoteDraft, type NewNoteDraft } from '@/lib/newNoteDraft';
import type { Patient } from '@/types/medical';

/**
 * Above the notes list: a new note was started and never saved.
 *
 * It is on no chart and in no list, so somebody whose computer died or who was
 * signed out looks here, does not find it, and writes the visit again.
 */
export function StartedNoteNotice({ patients, onOpen }: { patients: Patient[]; onOpen: () => void }) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const [draft, setDraft] = useState<NewNoteDraft | null>(null);
  const userId = user?.id ?? null;

  useEffect(() => {
    setDraft(null);
    if (!userId || isDemoMode) return;
    let cancelled = false;
    void latestNewNoteDraft(userId).then(({ data }) => {
      if (!cancelled && data && hasWords(data)) setDraft(data);
    });
    return () => { cancelled = true; };
  }, [userId, isDemoMode]);

  if (!draft) return null;
  const chart = patients.find((patient) => patient.id === draft.patientId);
  const date = formatClinicTime(new Date(draft.updatedAt), 'yyyy-MM-dd HH:mm');
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-warning/40 bg-warning/10 px-4 py-2 text-sm">
      <FilePenLine className="h-4 w-4 shrink-0 text-warning" aria-hidden />
      <p className="min-w-0 flex-1">
        <span className="font-medium">{ui('You started a note and did not save it')}</span>{' '}
        <span className="text-muted-foreground">
          {chart
            ? ui('For {name}, last typed {date}.', { name: `${chart.firstName} ${chart.lastName}`, date })
            : ui('Last typed {date}. No patient is chosen.', { date })}
        </span>
      </p>
      <Button type="button" size="sm" variant="outline" onClick={onOpen}>{ui('Open it')}</Button>
    </div>
  );
}
