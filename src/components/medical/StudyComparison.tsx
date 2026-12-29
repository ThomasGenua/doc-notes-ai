import {
  comparisonFields,
  type StudyComparison as Row,
} from '../../../server/src/clinical/connected/research-comparison-model';
import type { EvidenceSource } from '@/lib/researchWorkbench';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import {
  conflictingGuidance,
  comparisonRows,
  comparisonValid,
  comparisonLabels,
  type Comparisons,
} from '@/lib/studyComparison';
export function StudyComparisonTable({ rows }: { rows: Row[] }) {
  const ui = useUiTranslation();
  if (!rows.length) return null;
  // Historical worksheets predate the certainty field. Display it only when
  // someone actually recorded it, just as the canonical saved text does.
  const visibleFields = comparisonFields.filter(
    (field) => !['certainty', 'guidance'].includes(field) || rows.some((row) => !!row.cells[field]),
  );
  const conflicts = conflictingGuidance(rows);
  return (
    <div className="overflow-x-auto">
      {!!conflicts.size && (
        <p role="status" className="rounded border p-2 font-medium">
          {ui(
            'Regional recommendations differ. Check population, certainty, timing and applicability before interpreting a conflict.',
          )}
        </p>
      )}
      <table className="w-full text-sm border-collapse">
        <caption>{ui('Clinician-entered study comparison')}</caption>
        <thead>
          <tr>
            <th className="p-2">{ui('Comparison field')}</th>
            {rows.map((r) => (
              <th className="min-w-48 p-2 text-left" key={r.pmid}>
                <a
                  className="underline"
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  translate="no"
                >
                  {r.title}
                </a>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visibleFields.map((field) => (
            <tr key={field}>
              <th className="p-2 text-left align-top">{ui(comparisonLabels[field])}</th>
              {rows.map((row) => (
                <td
                  key={row.pmid}
                  className={
                    field === 'guidance' && conflicts.has(row.pmid)
                      ? 'border bg-accent p-2 align-top font-semibold'
                      : 'border p-2 align-top'
                  }
                >
                  {row.cells[field] ? (
                    <>
                      <p className="whitespace-pre-wrap" translate="no">
                        {row.cells[field]!.value}
                      </p>
                      <details>
                        <summary>{ui('Supporting excerpt')}</summary>
                        <blockquote translate="no">{row.cells[field]!.quote}</blockquote>
                      </details>
                    </>
                  ) : (
                    ui('Not reported in this comparison')
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {ui('Missing entries do not mean absence of an outcome or harm. This is not a full-text review.')}
      </p>
    </div>
  );
}
export function StudyComparisonEditor({
  sources,
  values,
  onChange,
  reviewed,
  onReview,
}: {
  sources: EvidenceSource[];
  values: Comparisons;
  onChange: (v: Comparisons) => void;
  reviewed: boolean;
  onReview: (v: boolean) => void;
}) {
  const ui = useUiTranslation(),
    rows = comparisonRows(sources, values),
    valid = comparisonValid(sources, rows);
  return (
    <details className="min-w-0 border rounded p-3 space-y-3">
      <summary>{ui('Compare selected studies')}</summary>
      <p>
        {ui(
          'Enter only source-supported observations. Every filled field needs an exact, unique abstract excerpt.',
        )}
      </p>
      {sources.map((source) => (
        <details className="border rounded p-2 space-y-2" key={source.pmid}>
          <summary translate="no">{source.title}</summary>
          {comparisonFields.map((field) => {
            const cell = values[source.pmid]?.[field] ?? { value: '', quote: '' };
            const update = (patch: Partial<typeof cell>) =>
              onChange({
                ...values,
                [source.pmid]: { ...values[source.pmid], [field]: { ...cell, ...patch } },
              });
            return (
              <fieldset className="min-w-0 border p-2" key={field}>
                <legend>{ui(comparisonLabels[field])}</legend>
                {field === 'guidance' ? (
                  <Guidance value={cell.value} change={(value) => update({ value })} />
                ) : (
                  <label className="block">
                    {ui('Clinician observation')}
                    <textarea
                      aria-label={`${ui(comparisonLabels[field])} — ${source.pmid}`}
                      className="block w-full border rounded p-2"
                      maxLength={600}
                      value={cell.value}
                      onChange={(e) => update({ value: e.target.value })}
                    />
                  </label>
                )}
                <label className="block">
                  {ui('Supporting excerpt')}
                  <textarea
                    aria-label={`${ui('Supporting excerpt')} — ${ui(comparisonLabels[field])} — ${source.pmid}`}
                    className="block w-full border rounded p-2"
                    maxLength={240}
                    value={cell.quote}
                    onChange={(e) => update({ quote: e.target.value })}
                  />
                </label>
              </fieldset>
            );
          })}
        </details>
      ))}
      {!valid && (
        <p role="alert">{ui('Complete each observation and match its excerpt exactly before saving.')}</p>
      )}
      <StudyComparisonTable rows={rows} />
      <label className="block">
        <input
          type="checkbox"
          checked={reviewed}
          disabled={!rows.length || !valid}
          onChange={(e) => onReview(e.target.checked)}
        />{' '}
        {ui('I reviewed this exact comparison and its supporting excerpts.')}
      </label>
    </details>
  );
}

function Guidance({ value, change }: { value: string; change: (v: string) => void }) {
  const ui = useUiTranslation(),
    [region = '', stance = '', topic = ''] = value.split('|');
  function write(a: string, b: string, c: string) {
    change(a || b || c ? [a, b, c].join('|') : '');
  }
  return (
    <div className="space-y-2">
      <p>{ui('Use the same action label across regions. Record source population and strength above.')}</p>
      <select
        aria-label={ui('Region')}
        value={region}
        onChange={(e) => write(e.target.value, stance, topic)}
        className="rounded border bg-background p-2"
      >
        <option value="">{ui('Region')}</option>
        <option value="CA">{ui('Canada')}</option>
        <option value="US">{ui('United States')}</option>
        <option value="INT">{ui('International')}</option>
      </select>
      <select
        aria-label={ui('Recommendation')}
        value={stance}
        onChange={(e) => write(region, e.target.value, topic)}
        className="rounded border bg-background p-2"
      >
        <option value="">{ui('Recommendation')}</option>
        <option value="for">{ui('For')}</option>
        <option value="against">{ui('Against')}</option>
        <option value="conditional">{ui('Conditional')}</option>
        <option value="insufficient">{ui('Insufficient evidence')}</option>
      </select>
      <input
        aria-label={ui('Action')}
        className="block w-full rounded border bg-background p-2"
        placeholder={ui('Action')}
        value={topic}
        maxLength={180}
        onChange={(e) => write(region, stance, e.target.value.replace(/\|/g, ''))}
      />
    </div>
  );
}
