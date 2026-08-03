import { Fragment } from 'react';
import { Check, X, Play, LogIn, AlertTriangle } from 'lucide-react';

const ROWS: { label: string; demo: string; real: string; demoOk: boolean }[] = [
  { label: 'Data you see', demo: 'Fictional sample patients & notes', real: 'Your own patient records', demoOk: false },
  { label: 'Saving changes', demo: 'Nothing is saved — resets on exit', real: 'Everything saved securely to your account', demoOk: false },
  { label: 'Exploring every screen', demo: 'Full access, read-only', real: 'Full access', demoOk: true },
  { label: 'AI features', demo: 'Canned sample output', real: 'Live AI on your own data', demoOk: false },
  { label: 'Account needed', demo: 'No sign-up, no email', real: 'Email or Google sign-in', demoOk: true },
];

export const DEMO_LIMITS = [
  'Prescriptions are simulated — nothing is sent to a pharmacy',
  'Claims, eligibility and billing results are sample data only',
  'Lab orders, referrals and patient messages are not delivered',
  'AI answers are canned examples, not live clinical output',
  'Uploads, exports and PDFs use fictional records',
];

/** Short "what demo can't do" notice, reusable in the banner dialog. */
export function DemoLimitsNotice() {
  return (
    <div className="rounded-lg border border-border bg-muted/40 p-3 text-left">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
        <AlertTriangle className="w-3.5 h-3.5 text-primary shrink-0" /> What demo can&apos;t do
      </p>
      <ul className="mt-1.5 space-y-1">
        {DEMO_LIMITS.map((item) => (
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
          To leave demo mode, use <span className="font-medium text-foreground">Exit demo</span> in the banner at the
          top of the screen — that clears the sample data and returns you to sign-in.
        </p>
      )}
    </div>
  );
}
