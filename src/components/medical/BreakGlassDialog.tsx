import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";

interface BreakGlassDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
  patientName?: string;
  onGranted?: () => void;
}

export function BreakGlassDialog({ open, onOpenChange, patientId, patientName, onGranted }: BreakGlassDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    if (!user) return;
    if (reason.trim().length < 10) {
      toast({ title: "Reason required", description: "Please describe why you need emergency access (10+ characters).", variant: "destructive" });
      return;
    }
    setSubmitting(true);
    const { error } = await supabase.from("break_glass_access").insert({
      physician_id: user.id,
      patient_id: patientId,
      reason: reason.trim(),
    });
    if (error) {
      toast({ title: "Access denied", description: error.message, variant: "destructive" });
      setSubmitting(false);
      return;
    }
    await supabase.from("audit_logs").insert({
      physician_id: user.id,
      action: "BREAK_GLASS",
      table_name: "patients",
      record_id: patientId,
      patient_id: patientId,
      patient_name: patientName ?? null,
      new_values: { reason: reason.trim(), duration_hours: 4 },
    });
    toast({ title: "Emergency access granted", description: "4-hour access logged. This action is permanently recorded." });
    setReason("");
    setSubmitting(false);
    onOpenChange(false);
    onGranted?.();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" /> Break-Glass Access
          </DialogTitle>
          <DialogDescription>
            You are requesting emergency access to a patient outside your assigned panel
            {patientName ? ` (${patientName})` : ""}. This event is permanently logged and reviewed by administrators.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="bg-reason">Clinical reason for access</Label>
          <Textarea
            id="bg-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={4}
            placeholder="e.g. Covering for Dr. Smith — patient presented to ED with acute symptoms..."
          />
          <p className="text-xs text-muted-foreground">Access expires in 4 hours.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>Cancel</Button>
          <Button variant="destructive" onClick={handleSubmit} disabled={submitting}>
            {submitting ? "Granting…" : "Grant Emergency Access"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
