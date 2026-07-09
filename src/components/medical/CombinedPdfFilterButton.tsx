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
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    setBusy(true);
    try {
      const all = await loadRecords();
      let filtered = [...all];
      if (from) {
        const f = new Date(from).getTime();
        filtered = filtered.filter((r) => +new Date(r.date) >= f);
      }
      if (to) {
        // include full end day
        const t = new Date(to).getTime() + 24 * 60 * 60 * 1000 - 1;
        filtered = filtered.filter((r) => +new Date(r.date) <= t);
      }
      filtered.sort((a, b) => +new Date(b.date) - +new Date(a.date));
      const n = parseInt(limit, 10);
      if (!isNaN(n) && n > 0) filtered = filtered.slice(0, n);

      if (filtered.length === 0) {
        toast({ title: "No screenings match your filters" });
        return;
      }
      generateCombinedScreeningPdf({ title, records: filtered });
      setOpen(false);
    } catch (e: any) {
      toast({ title: "Could not generate PDF", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size={buttonSize} variant={buttonVariant} disabled={disabled}>
          <FileDown className="w-4 h-4 mr-2" /> {buttonLabel}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-3" align="end">
        <div>
          <h4 className="text-sm font-semibold">Combined PDF filters</h4>
          <p className="text-xs text-muted-foreground">
            Choose which screenings to include.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label htmlFor="pdf-from" className="text-xs">From</Label>
            <Input id="pdf-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="pdf-to" className="text-xs">To</Label>
            <Input id="pdf-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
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
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button size="sm" variant="ghost" onClick={() => { setFrom(""); setTo(""); setLimit("20"); }}>
            Reset
          </Button>
          <Button size="sm" onClick={generate} disabled={busy}>
            {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Generate
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
