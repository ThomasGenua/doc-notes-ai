import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FileDown, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  generateCombinedScreeningPdf,
  type ScreeningPdfRecord,
} from "@/utils/screeningPdf";

interface Props {
  title: string;
  /** Called on generate. Return all candidate records (unfiltered). */
  loadRecords: () => Promise<ScreeningPdfRecord[]> | ScreeningPdfRecord[];
  buttonLabel?: string;
  buttonVariant?: "default" | "outline" | "secondary";
  buttonSize?: "sm" | "default";
  disabled?: boolean;
}

export default function CombinedPdfFilterButton({
  title,
  loadRecords,
  buttonLabel = "Combined PDF",
  buttonVariant = "outline",
  buttonSize = "sm",
  disabled,
}: Props) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [limit, setLimit] = useState<string>("20");
  const [status, setStatus] = useState<"idle" | "loading" | "rendering" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const busy = status === "loading" || status === "rendering";

  const generate = async () => {
    setStatus("loading");
    setErrorMsg(null);
    try {
      const all = await loadRecords();
      let filtered = [...all];
      if (from) {
        const f = new Date(from).getTime();
        filtered = filtered.filter((r) => +new Date(r.date) >= f);
      }
      if (to) {
        const t = new Date(to).getTime() + 24 * 60 * 60 * 1000 - 1;
        filtered = filtered.filter((r) => +new Date(r.date) <= t);
      }
      filtered.sort((a, b) => +new Date(b.date) - +new Date(a.date));
      const n = parseInt(limit, 10);
      if (!isNaN(n) && n > 0) filtered = filtered.slice(0, n);

      if (filtered.length === 0) {
        setStatus("idle");
        toast({ title: "No screenings match your filters" });
        return;
      }
      setStatus("rendering");
      // Yield so the spinner paints before the sync jsPDF work blocks the thread.
      await new Promise((r) => setTimeout(r, 30));
      generateCombinedScreeningPdf({ title, records: filtered });
      setStatus("idle");
      toast({ title: "PDF ready", description: `${filtered.length} screening${filtered.length === 1 ? "" : "s"} downloaded.` });
      setOpen(false);
    } catch (e: any) {
      const msg = e?.message || "Unexpected error while generating the PDF.";
      setErrorMsg(msg);
      setStatus("error");
      toast({ title: "Could not generate PDF", description: msg, variant: "destructive" });
    }
  };

  return (
    <Popover open={open} onOpenChange={(v) => { if (!busy) setOpen(v); }}>
      <PopoverTrigger asChild>
        <Button size={buttonSize} variant={buttonVariant} disabled={disabled || busy}>
          {busy ? (
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
          ) : (
            <FileDown className="w-4 h-4 mr-2" />
          )}
          {busy ? (status === "loading" ? "Loading…" : "Building PDF…") : buttonLabel}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(20rem,calc(100vw-2rem))] space-y-3" align="end" collisionPadding={12}>
        <div>
          <h4 className="text-sm font-semibold">Combined PDF filters</h4>
          <p className="text-xs text-muted-foreground">
            Choose which screenings to include.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor="pdf-from" className="text-xs">From</Label>
            <Input id="pdf-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} disabled={busy} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="pdf-to" className="text-xs">To</Label>
            <Input id="pdf-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} disabled={busy} />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="pdf-limit" className="text-xs">Most recent N (0 = all)</Label>
          <Input
            id="pdf-limit"
            type="number"
            min={0}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            disabled={busy}
          />
        </div>

        {status === "loading" && (
          <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-2 text-xs text-muted-foreground">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Loading screenings…
          </div>
        )}
        {status === "rendering" && (
          <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-2 text-xs text-muted-foreground">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Building PDF, this can take a moment…
          </div>
        )}
        {status === "error" && errorMsg && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
            <div className="font-medium">PDF generation failed</div>
            <div className="opacity-90 break-words">{errorMsg}</div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => { setFrom(""); setTo(""); setLimit("20"); setErrorMsg(null); setStatus("idle"); }}
            disabled={busy}
          >
            Reset
          </Button>
          <Button size="sm" onClick={generate} disabled={busy}>
            {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {status === "error" ? "Retry" : busy ? (status === "loading" ? "Loading…" : "Building…") : "Generate"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
