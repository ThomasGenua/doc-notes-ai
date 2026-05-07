import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { Sparkles, RefreshCw, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

interface PreChartBriefDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appointmentId: string;
  patientName?: string;
}

export function PreChartBriefDialog({ open, onOpenChange, appointmentId, patientName }: PreChartBriefDialogProps) {
  const [brief, setBrief] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [cached, setCached] = useState(false);
  const { toast } = useToast();

  const generate = async (force = false) => {
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("pre-chart-brief", {
        body: { appointmentId, force },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      setBrief(data.brief);
      setCached(!!data.cached);
    } catch (e) {
      toast({
        title: "Couldn't generate brief",
        description: e instanceof Error ? e.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  // Auto-generate on open
  const handleOpenChange = (next: boolean) => {
    onOpenChange(next);
    if (next && !brief && !loading) generate(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            Pre-charting brief{patientName ? ` — ${patientName}` : ""}
          </DialogTitle>
          <DialogDescription>
            One-paragraph summary of what to know before this visit.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-[160px] rounded-md border bg-muted/40 p-4 text-sm leading-relaxed whitespace-pre-wrap">
          {loading ? (
            <div className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Reading the chart…
            </div>
          ) : brief ? (
            brief
          ) : (
            <div className="text-muted-foreground">No brief yet.</div>
          )}
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            {cached ? "Cached — click refresh for the latest." : brief ? "Freshly generated." : ""}
          </span>
          <Button variant="outline" size="sm" onClick={() => generate(true)} disabled={loading}>
            <RefreshCw className="h-4 w-4 mr-2" />
            Regenerate
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
