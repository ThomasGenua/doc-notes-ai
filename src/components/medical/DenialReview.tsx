import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { DenialSummary } from '@/lib/api/database.types';

export function DenialReview({
  history,
  codes,
  reasons,
}: {
  history?: DenialSummary[];
  codes?: string[];
  reasons?: Record<string, string>;
}) {
  const ui = useUiTranslation();
  const selected = codes && new Set(codes.map((c) => c.trim().toUpperCase()));
  const matches = history?.filter((row) => !selected || selected.has(row.code));
  if (!matches?.length) return null;
  const results = (
    <div className="max-h-52 space-y-2 overflow-y-auto text-sm">
      <p className="text-xs text-muted-foreground">
        {ui(
          'Your last 365 days of local reports and partner line receipts. Check current rules before submission.',
        )}
      </p>
      {matches.map((row) => (
        <div key={row.code} className="border-t pt-2">
          <div className="flex flex-wrap justify-between gap-2">
            <strong translate="no">{row.code}</strong>
            <span>
              {ui('Rejected')} · {row.rejected} / {row.total}
            </span>
          </div>
          {row.reasons.map((r) => (
            <p className="break-words" key={r.code} translate="no">
              {r.code} × {r.count} {reasons?.[r.code] && ' · ' + reasons[r.code]}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
  return selected ? (
    <section role="status" className="rounded-lg border border-warning/60 bg-warning/10 p-3">
      <h4 className="mb-1 font-semibold">{ui('Earlier rejections for these fees')}</h4>
      {results}
    </section>
  ) : (
    <details className="space-y-2 rounded-lg border p-3">
      <summary className="cursor-pointer font-medium">
        {ui('Rejections by fee code')} ({matches.length})
      </summary>
      {results}
    </details>
  );
}
