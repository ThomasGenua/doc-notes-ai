import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { unsavedWork } from '@/lib/unsavedWork';
import type { ReportOption } from './ReportCatalog';
import { ResultFollowthroughPanel } from './ResultFollowthroughPanel';

type Target = { patientId: string; patient: string; source: ReportOption; onReturn: () => void };
const Context = createContext<((target: Target) => void) | null>(null);

// The editor lives outside the transient chart comparison / queue. Hiding the
// tab clears those previews without losing an in-progress communication record.
export function ResultReviewHost({ children }: { children: ReactNode }) {
  const ui = useUiTranslation();
  const [target, show] = useState<Target | null>(null);
  function close() {
    show(null);
    target?.onReturn();
  }
  return (
    <Context.Provider value={show}>
      {children}
      {target && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) void unsavedWork.request(close);
          }}
        >
          <DialogContent
            className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl text-sm"
            onInteractOutside={(e) => e.preventDefault()}
          >
            <DialogHeader>
              <DialogTitle>{ui('Results follow-up')}</DialogTitle>
              <DialogDescription className="break-words">
                {target.patient} · {target.source.day} · {target.source.label}
              </DialogDescription>
            </DialogHeader>
            <ResultFollowthroughPanel
              key={target.patientId + target.source.kind + target.source.id}
              patientId={target.patientId}
              initialSource={target.source}
              singleSource
              onClose={close}
            />
          </DialogContent>
        </Dialog>
      )}
    </Context.Provider>
  );
}

export function ResultReviewButton({ onReturn, tracked, ...target }: Target & { tracked?: boolean }) {
  const ui = useUiTranslation();
  const open = useContext(Context);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  if (!open) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        void unsavedWork.request(() => {
          if (alive.current)
            open({
              ...target,
              onReturn: () => {
                if (alive.current) onReturn();
              },
            });
        });
      }}
    >
      {tracked ? ui('Resume follow-up') : ui('Results follow-up')}
    </Button>
  );
}
