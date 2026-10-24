import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
// One diff implementation, shared with the refinement flow. Two renderings of
// "what changed in this note" would be worse than one: a clinician approving a
// change needs the same reading every time, whatever produced the change.
import { diffLines, diffStat } from "@/lib/diff";

interface SoapDiffDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  previous: string;
  next: string;
  onKeepNew: () => void;
  onRevert: () => void;
  title?: string;
  keepLabel?: string;
}

export function SoapDiffDialog({ open, onOpenChange, previous, next, onKeepNew, onRevert,
  title = 'SOAP diff', keepLabel = 'Keep regenerated' }: SoapDiffDialogProps) {
  const ui = useUiTranslation();
  const ops = diffLines(previous || "", next || "");
  const { added, removed } = diffStat(ops);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3 flex-wrap">
            <span>{title}</span>
            <span className="text-xs font-normal text-muted-foreground">
              <span className="text-success dark:text-success">+{added}</span>{" "}
              <span className="text-destructive">-{removed}</span>{ui("lines changed")}</span>
          </DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto rounded-lg border border-border bg-muted/30 font-mono text-xs">
          {ops.length === 0 ? (
            <div className="p-6 text-center text-muted-foreground">{ui("No changes.")}</div>
          ) : (
            ops.map((op, idx) => (
              <div
                key={idx}
                className={cn(
                  "flex gap-2 px-3 py-1 whitespace-pre-wrap break-words",
                  op.type === "add" && "bg-success/10 text-success dark:text-success",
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
          <Button variant="ghost" onClick={onRevert}>{ui("Revert to previous")}</Button>
          <Button variant="medical" onClick={onKeepNew}>
            {ui(keepLabel)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
