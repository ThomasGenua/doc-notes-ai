import { useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export function ReportPanel({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="min-w-0 rounded-xl border bg-card p-4 text-sm text-card-foreground"
      onToggle={(e) => {
        if (e.target === e.currentTarget) setOpen(e.currentTarget.open);
      }}
    >
      <summary className="cursor-pointer font-semibold">
        <Icon className="mx-2 inline size-4 text-primary" aria-hidden />
        {title}
      </summary>
      {open && <div className="mt-4 space-y-4 min-w-0 break-words">{children}</div>}
    </details>
  );
}
export function Metric({
  label,
  value,
  attention,
}: {
  label: string;
  value: ReactNode;
  attention?: boolean;
}) {
  return (
    <div className={`min-w-0 rounded-lg p-3 ${attention ? 'bg-warning/15' : 'bg-muted/60'}`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 font-semibold tabular-nums text-base">{value}</div>
    </div>
  );
}
export const tiles = 'grid gap-2 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))]';
export const control = 'max-w-full rounded-md border bg-background p-2';
