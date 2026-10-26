import { useState } from 'react';
import { addDays } from 'date-fns';
import { Calendar } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { clinicToday } from '@/lib/clinicTime';
import type { Patient } from '@/types/medical';
import { BookAppointmentDialog } from './BookAppointmentDialog';

/**
 * Books the patient's next visit from the note they are reading.
 * The dialog is the same one the chart uses. This note is not changed.
 */
export function BookNextVisit({ patient }: { patient: Patient }) {
  const ui = useUiTranslation();
  const [open, setOpen] = useState(false);
  if (patient.archivedAt) return null;
  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpen(true)}>
        <Calendar className="w-4 h-4 mr-2" />{ui('Book next visit')}
      </Button>
      <p className="text-xs text-muted-foreground">{ui('Books another visit for this patient. It does not change this note.')}</p>
      <BookAppointmentDialog
        open={open}
        onOpenChange={setOpen}
        patients={[patient]}
        selectedDate={addDays(clinicToday(), 1)}
        presetPatientId={patient.id}
        onBooked={() => {}}
      />
    </div>
  );
}
