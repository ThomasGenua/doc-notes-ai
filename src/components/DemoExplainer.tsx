import { Fragment } from 'react';
import { Check, X, Play, LogIn, AlertTriangle } from 'lucide-react';
import { useUiTranslation } from '@/hooks/useUiTranslation';

type Ui = ReturnType<typeof useUiTranslation>;

// Each string is written out in a ui() call so the catalog check can see it.
function rows(ui: Ui): { label: string; demo: string; real: string; demoOk: boolean }[] {
  return [
    { label: ui('Data you see'), demo: ui('Fictional sample patients & notes'), real: ui('Your own patient records'), demoOk: false },
    { label: ui('Saving changes'), demo: ui('Nothing is saved — resets on exit'), real: ui('Everything saved securely to your account'), demoOk: false },
    { label: ui('Screens'), demo: ui('The pilot screens, read-only'), real: ui('The pilot screens'), demoOk: true },
    { label: ui('The scribe'), demo: ui('Sample notes, not from your recording'), real: ui('Drafts from your own recordings'), demoOk: false },
    { label: ui('Account needed'), demo: ui('No sign-up, no email'), real: ui('Email or Google sign-in'), demoOk: true },
  ];
}

function demoLimits(ui: Ui): string[] {
  return [
    ui('Nothing is faxed, emailed or sent to anyone'),
    ui('Drafted notes are canned samples, not generated from a recording'),
    ui('Uploads, exports and PDFs use fictional records'),
  ];
}

/** Short "what demo can't do" notice, reusable in the banner dialog. */
export function DemoLimitsNotice() {
  const ui = useUiTranslation();
  return (
    <div className="rounded-lg border border-border bg-muted/40 p-3 text-left">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
        <AlertTriangle className="w-3.5 h-3.5 text-primary shrink-0" /> {ui("What demo can't do")}
      </p>
      <ul className="mt-1.5 space-y-1">
        {demoLimits(ui).map((item) => (
          <li key={item} className="flex gap-1.5 text-[11px] text-muted-foreground">
            <X className="w-3 h-3 shrink-0 mt-0.5" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}


/**
 * Side-by-side explainer of demo mode vs. a real account. Shown on the auth
 * screen before entering demo, and from the demo banner while inside it.
 */
export function DemoExplainer({ compact = false }: { compact?: boolean }) {
  const ui = useUiTranslation();
  return (
    <div className="rounded-lg border border-border bg-muted/40 overflow-hidden text-left">
      <div className="grid grid-cols-[1.1fr_1fr_1fr] gap-px bg-border">
        <div className="bg-card px-2 py-2 text-[11px] font-medium text-muted-foreground" />
        <div className="bg-card px-2 py-2 flex items-center gap-1 text-[11px] font-semibold">
          <Play className="w-3 h-3 text-primary shrink-0" /> {ui('Demo mode')}
        </div>
        <div className="bg-card px-2 py-2 flex items-center gap-1 text-[11px] font-semibold">
          <LogIn className="w-3 h-3 text-primary shrink-0" /> {ui('Real account')}
        </div>
        {rows(ui).map((row) => (
          <Fragment key={row.label}>
            <div className="bg-card px-2 py-2 text-[11px] text-muted-foreground">{row.label}</div>
            <div className="bg-card px-2 py-2 text-[11px] text-foreground flex gap-1">
              {row.demoOk
                ? <Check className="w-3 h-3 text-primary shrink-0 mt-0.5" />
                : <X className="w-3 h-3 text-muted-foreground shrink-0 mt-0.5" />}
              <span>{row.demo}</span>
            </div>
            <div className="bg-card px-2 py-2 text-[11px] text-foreground flex gap-1">
              <Check className="w-3 h-3 text-primary shrink-0 mt-0.5" />
              <span>{row.real}</span>
            </div>
          </Fragment>
        ))}
      </div>
      {!compact && (
        <p className="px-3 py-2 text-[11px] text-muted-foreground border-t border-border">
          {ui('To leave demo mode, use Exit demo in the banner at the top of the screen — that clears the sample data and returns you to sign-in.')}
        </p>
      )}
    </div>
  );
}
