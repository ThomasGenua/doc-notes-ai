import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface SoapDiffDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  previous: string;
  next: string;
  onKeepNew: () => void;
  onRevert: () => void;
}

type DiffOp = { type: "same" | "add" | "del"; text: string };

// Simple LCS-based line diff
function diffLines(a: string, b: string): DiffOp[] {
  const aLines = a.split("\n");
  const bLines = b.split("\n");
  const m = aLines.length;
  const n = bLines.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = aLines[i] === bLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aLines[i] === bLines[j]) {
      ops.push({ type: "same", text: aLines[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "del", text: aLines[i++] });
    } else {
      ops.push({ type: "add", text: bLines[j++] });
    }
  }
  while (i < m) ops.push({ type: "del", text: aLines[i++] });
  while (j < n) ops.push({ type: "add", text: bLines[j++] });
  return ops;
}

export function SoapDiffDialog({ open, onOpenChange, previous, next, onKeepNew, onRevert }: SoapDiffDialogProps) {
  const ops = diffLines(previous || "", next || "");
  const added = ops.filter((o) => o.type === "add").length;
  const removed = ops.filter((o) => o.type === "del").length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3 flex-wrap">
            <span>SOAP diff</span>
            <span className="text-xs font-normal text-muted-foreground">
              <span className="text-emerald-600 dark:text-emerald-400">+{added}</span>{" "}
              <span className="text-destructive">-{removed}</span> lines changed
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto rounded-lg border border-border bg-muted/30 font-mono text-xs">
          {ops.length === 0 ? (
            <div className="p-6 text-center text-muted-foreground">No changes.</div>
          ) : (
            ops.map((op, idx) => (
              <div
                key={idx}
                className={cn(
                  "flex gap-2 px-3 py-1 whitespace-pre-wrap break-words",
                  op.type === "add" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                  op.type === "del" && "bg-destructive/10 text-destructive line-through opacity-80",
                )}
              >
                <span className="select-none w-4 shrink-0 text-muted-foreground">
                  {op.type === "add" ? "+" : op.type === "del" ? "−" : " "}
                </span>
                <span className="flex-1">{op.text || " "}</span>
              </div>
            ))
          )}
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onRevert}>
            Revert to previous
          </Button>
          <Button variant="medical" onClick={onKeepNew}>
            Keep regenerated
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
