import { Check, X, Play, LogIn } from 'lucide-react';

const ROWS: { label: string; demo: string; real: string; demoOk: boolean }[] = [
  { label: 'Data you see', demo: 'Fictional sample patients & notes', real: 'Your own patient records', demoOk: false },
  { label: 'Saving changes', demo: 'Nothing is saved — resets on exit', real: 'Everything saved securely to your account', demoOk: false },
  { label: 'Exploring every screen', demo: 'Full access, read-only', real: 'Full access', demoOk: true },
  { label: 'AI features', demo: 'Canned sample output', real: 'Live AI on your own data', demoOk: false },
  { label: 'Account needed', demo: 'No sign-up, no email', real: 'Email or Google sign-in', demoOk: true },
];

/**
 * Side-by-side explainer of demo mode vs. a real account. Shown on the auth
 * screen before entering demo, and from the demo banner while inside it.
 */
export function DemoExplainer({ compact = false }: { compact?: boolean }) {
  return (
    <div className="rounded-lg border border-border bg-muted/40 overflow-hidden text-left">
      <div className="grid grid-cols-[1.1fr_1fr_1fr] gap-px bg-border">
        <div className="bg-card px-2 py-2 text-[11px] font-medium text-muted-foreground" />
        <div className="bg-card px-2 py-2 flex items-center gap-1 text-[11px] font-semibold">
          <Play className="w-3 h-3 text-primary shrink-0" /> Demo mode
        </div>
        <div className="bg-card px-2 py-2 flex items-center gap-1 text-[11px] font-semibold">
          <LogIn className="w-3 h-3 text-primary shrink-0" /> Real account
        </div>
        {ROWS.map((row) => (
          <>
            <div key={`${row.label}-l`} className="bg-card px-2 py-2 text-[11px] text-muted-foreground">{row.label}</div>
            <div key={`${row.label}-d`} className="bg-card px-2 py-2 text-[11px] text-foreground flex gap-1">
              {row.demoOk
                ? <Check className="w-3 h-3 text-primary shrink-0 mt-0.5" />
                : <X className="w-3 h-3 text-muted-foreground shrink-0 mt-0.5" />}
              <span>{row.demo}</span>
            </div>
            <div key={`${row.label}-r`} className="bg-card px-2 py-2 text-[11px] text-foreground flex gap-1">
              <Check className="w-3 h-3 text-primary shrink-0 mt-0.5" />
              <span>{row.real}</span>
            </div>
          </>
        ))}
      </div>
      {!compact && (
        <p className="px-3 py-2 text-[11px] text-muted-foreground border-t border-border">
          To leave demo mode, use <span className="font-medium text-foreground">Exit demo</span> in the banner at the
          top of the screen — that clears the sample data and returns you to sign-in.
        </p>
      )}
    </div>
  );
}
