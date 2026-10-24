import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { UserCheck, Clock } from "lucide-react";
import { CLINIC_TIME_ZONE, formatClinicTime } from "@/lib/clinicTime";

interface CheckInDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientName: string;
  appointmentTime: Date;
  onConfirm: (notes?: string) => void;
}

export function CheckInDialog({
  open,
  onOpenChange,
  patientName,
  appointmentTime,
  onConfirm,
}: CheckInDialogProps) {
  const ui = useUiTranslation();
  const [notes, setNotes] = useState("");
  const [arrivalTime, setArrivalTime] = useState(() => new Date());

  // The dialog stays mounted between patients: without this the second patient
  // of the day is "Arrived" at the time the first dialog mounted, and carries
  // the first patient's unsent note.
  useEffect(() => {
    if (!open) return;
    setArrivalTime(new Date());
    setNotes("");
  }, [open]);

  const handleConfirm = () => {
    onConfirm(notes || undefined);
    setNotes("");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-primary" />{ui("Patient Check-In")}</DialogTitle>
          <DialogDescription>
            {ui('Confirm arrival for {name}', { name: patientName })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="flex items-center justify-between p-3 bg-muted rounded-lg">
            <div className="flex items-center gap-2 text-sm">
              <Clock className="w-4 h-4 text-muted-foreground" />
              <span className="text-muted-foreground">{ui("Scheduled:")}</span>
              <span className="font-medium">
                {formatClinicTime(appointmentTime, "h:mm a")} {CLINIC_TIME_ZONE}
              </span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">{ui("Arrived:")}</span>
              <span className="font-medium text-primary">{formatClinicTime(arrivalTime, "h:mm a")}</span>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="check-in-notes">{ui("Check-in Notes (optional)")}</Label>
            <Textarea
              id="check-in-notes"
              placeholder={ui("Any notes about the patient's arrival...")}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{ui("Cancel")}</Button>
          <Button onClick={handleConfirm}>
            <UserCheck className="w-4 h-4 mr-2" />{ui("Confirm Check-In")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
