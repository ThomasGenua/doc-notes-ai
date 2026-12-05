import { useState } from "react";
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
import { format } from "date-fns";
import { CLINIC_TIME_ZONE, formatClinicTime } from "@/lib/clinicTime";

interface CheckInDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientName: string;
  appointmentTime: Date;
  onConfirm: (notes?: string) => Promise<boolean>;
}

export function CheckInDialog({
  open,
  onOpenChange,
  patientName,
  appointmentTime,
  onConfirm,
}: CheckInDialogProps) {
  const [notes, setNotes] = useState("");
  const [arrivalTime] = useState(new Date());

  const [saving, setSaving] = useState(false);
  const handleConfirm = async () => {
    if (saving) return;
    setSaving(true);
    try {
      if (await onConfirm(notes || undefined)) onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={next => { if (!saving) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-primary" />
            Patient Check-In
          </DialogTitle>
          <DialogDescription>
            Confirm arrival for {patientName}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="flex items-center justify-between p-3 bg-muted rounded-lg">
            <div className="flex items-center gap-2 text-sm">
              <Clock className="w-4 h-4 text-muted-foreground" />
              <span className="text-muted-foreground">Scheduled:</span>
              <span className="font-medium">
                {formatClinicTime(appointmentTime, "h:mm a")} {CLINIC_TIME_ZONE}
              </span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Arrived:</span>
              <span className="font-medium text-primary">{format(arrivalTime, "h:mm a")}</span>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="check-in-notes">Check-in Notes (optional)</Label>
            <Textarea
              id="check-in-notes"
              placeholder="Any notes about the patient's arrival..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={saving} onClick={handleConfirm}>
            <UserCheck className="w-4 h-4 mr-2" />
            Confirm Check-In
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
