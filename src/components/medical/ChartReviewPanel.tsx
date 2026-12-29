import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatClinicTime } from '@/lib/clinicTime';
import { ImpactReview, DecisionReview, DecisionHistory } from './ImpactReview';
import { SupportingPacket } from './SupportingPacket';
import type { ChartReview, EvidenceAssessment } from '@/lib/api/database.types';

export function ChartReviewPanel({
  patientId,
  onOpenNote,
}: {
  patientId: string;
  onOpenNote?: (id: string) => void;
}) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(patientId);
  const [data, set] = useState<ChartReview | null>(null);
  const [years, select] = useState(3),
    [query, search] = useState('');
  async function load(n: number, update?: ChartReview['updates'][number], assessment?: EvidenceAssessment) {
    set(null);
    select(n);
    const result = await client.run<ChartReview>(
      update ? 'continuity/review-citation' : 'continuity/chart-review',
      {
        patientId,
        years: n,
        ...(assessment ? { assessment } : {}),
        ...(update ? { event: update.id, generation: update.generation, confirmed: true } : {}),
      },
    );
    set(result);
  }
  const term = query.trim().toLowerCase();
  return (
    <details
      className="space-y-3 rounded-lg border p-3"
      onToggle={(e) => {
        if (e.currentTarget !== e.target) return;
        if (e.currentTarget.open) void load(years);
        else {
          client.invalidate();
          set(null);
          search('');
        }
      }}
    >
      <summary className="cursor-pointer font-semibold">
        {ui('Longitudinal review and linked evidence')}
      </summary>
      <div className="flex flex-wrap gap-2">
        {[1, 3, 5].map((n) => (
          <Button
            key={n}
            size="sm"
            variant={years === n ? 'default' : 'outline'}
            disabled={client.busy}
            onClick={() => load(n)}
          >
            {n} · {ui('Years')}
          </Button>
        ))}
      </div>
      {client.busy && <p role="status">{ui('Loading…')}</p>}
      {client.error && <p role="alert">{client.error}</p>}
      {data && (
        <>
          <h4 className="font-semibold">
            {ui('Research alerts for this chart')} · {data.updates.length}
          </h4>
          {data.updates.length > 0 && (
            <p>
              {ui(
                'Matches are not clinical recommendations. Newly added to PubMed does not necessarily mean newly published.',
              )}
            </p>
          )}
          {data.updates.map((row) => (
            <article className="space-y-1 rounded border p-2" key={row.id}>
              <strong>{row.name}</strong> · {formatClinicTime(new Date(row.at), 'yyyy-MM-dd')}
              <a
                className="block underline"
                href={'https://pubmed.ncbi.nlm.nih.gov/' + row.pmid + '/'}
                target="_blank"
                rel="noreferrer"
              >
                {row.title}
              </a>
              {row.notices.map((notice, i) => (
                <p key={i} className="font-medium">
                  {notice}
                </p>
              ))}
              {!!row.priorDecisions?.length&&<p className="rounded bg-muted p-2"><strong>{ui('Prior decisions citing this publication')}</strong> · <span translate="no">{row.priorDecisions.join(' · ')}</span></p>}
              <DecisionReview decisions={data.decisions ?? []} onReview={(a) => load(years, row, a)} />
            </article>
          ))}
          <DecisionHistory items={data.assessments ?? []} />
          <ImpactReview key={patientId} patientId={patientId} onOpenNote={onOpenNote} />
          {data.visits.length > 0 && (
            <SupportingPacket key={'support-' + patientId} patientId={patientId} visits={data.visits} />
          )}
          <Input
            type="search"
            aria-label={ui('Find a visit or test')}
            placeholder={ui('Find a visit or test')}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <h4 className="font-semibold">{ui('First and latest results with matching units')}</h4>
          <div className="max-h-56 divide-y overflow-auto">
            {data.labs
              .filter((r) => r.name.toLowerCase().includes(term))
              .map((r) => (
                <p key={JSON.stringify([r.name, r.unit])} className="py-1 tabular-nums">
                  <strong>{r.name}</strong> · {ui('Observations')} {r.samples} {r.flagged && ui('Flagged')}
                  <span className="block">
                    {r.firstDay} · {r.baseline} {r.unit} → {r.lastDay} · {r.latest} {r.unit}
                  </span>
                </p>
              ))}
          </div>
          <h4 className="font-semibold">
            {ui('Signed visits')} · {data.total}
          </h4>
          <div className="max-h-72 divide-y overflow-auto">
            {data.visits
              .filter((r) => [r.diagnosis, r.label].join(' ').toLowerCase().includes(term))
              .map((v) => (
                <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0 flex-1 break-words">
                    <span className="text-xs text-muted-foreground">
                      {formatClinicTime(new Date(v.at), 'yyyy-MM-dd')} · {ui('Addenda')} {v.addenda}
                    </span>
                    <p>{[v.label, v.diagnosis].filter(Boolean).join(' · ') || '—'}</p>
                  </div>
                  {onOpenNote && (
                    <Button size="sm" variant="outline" onClick={() => onOpenNote(v.id)}>
                      {ui('Open note')}
                    </Button>
                  )}
                </div>
              ))}
          </div>
          {data.partial && (
            <p role="status">{ui('Showing up to 100 visits, 50 tests and 30 research updates.')}</p>
          )}
        </>
      )}
    </details>
  );
}
