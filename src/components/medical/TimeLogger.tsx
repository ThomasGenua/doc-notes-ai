import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Play, Pause, Save, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";

/**
 * Reusable start/stop timer that persists accumulated minutes back to a row.
 * Used by RPM (rpm_enrollments.total_care_minutes-like column via numeric field)
 * and BHM (bhm_caseload.total_contact_minutes).
 */
interface Props {
  table: "bhm_caseload" | "rpm_enrollments";
  rowId: string;
  minutesColumn: string; // e.g. "total_contact_minutes"
  currentMinutes: number;
  billingHint?: string; // shown next to the timer, e.g. "99457: 20+ min/mo"
  onSaved?: (newMinutes: number) => void;
  compact?: boolean;
}

export function TimeLogger({
  table,
  rowId,
  minutesColumn,
  currentMinutes,
  billingHint,
  onSaved,
  compact,
}: Props) {
  const [running, setRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [saving, setSaving] = useState(false);
  const startedAt = useRef<number | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      if (startedAt.current) {
        setElapsedSec(Math.floor((Date.now() - startedAt.current) / 1000));
      }
    }, 1000);
    return () => clearInterval(t);
  }, [running]);

  const toggle = () => {
    if (running) {
      setRunning(false);
    } else {
      startedAt.current = Date.now() - elapsedSec * 1000;
      setRunning(true);
    }
  };

  const save = async () => {
    if (elapsedSec <= 0) return;
    const addMinutes = Math.max(1, Math.round(elapsedSec / 60));
    setSaving(true);
    const newTotal = (currentMinutes || 0) + addMinutes;
    const { error } = await (supabase as any)
      .from(table)
      .update({ [minutesColumn]: newTotal })
      .eq("id", rowId);
    setSaving(false);
    if (error) {
      toast({ title: "Could not save time", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: `Logged ${addMinutes} min`, description: `Total: ${newTotal} min` });
    setElapsedSec(0);
    setRunning(false);
    startedAt.current = null;
    onSaved?.(newTotal);
  };

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const ss = String(elapsedSec % 60).padStart(2, "0");

  return (
    <div className={`flex items-center gap-2 ${compact ? "text-xs" : "text-sm"}`}>
      <Button
        size={compact ? "sm" : "sm"}
        variant={running ? "secondary" : "outline"}
        onClick={toggle}
        className="h-8"
      >
        {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
      </Button>
      <span className="font-mono tabular-nums">
        {mm}:{ss}
      </span>
      <Button
        size="sm"
        variant="ghost"
        onClick={save}
        disabled={saving || elapsedSec <= 0}
        className="h-8"
      >
        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
      </Button>
      {billingHint && !compact && (
        <span className="text-xs text-muted-foreground">{billingHint}</span>
      )}
    </div>
  );
}
