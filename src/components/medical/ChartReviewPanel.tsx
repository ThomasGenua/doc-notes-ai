import { Questionnaire } from './Postvisit';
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
              {!!row.priorDecisions?.length && (
                <p className="rounded bg-muted p-2">
                  <strong>{ui('Prior decisions citing this publication')}</strong> ·{' '}
                  <span translate="no">{row.priorDecisions.join(' · ')}</span>
                </p>
              )}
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
          {!!data.medicationChanges?.length && (
            <details>
              <summary>
                {ui('Prescription changes by medication name')} · {data.medicationChanges.length}
              </summary>
              {data.medicationChanges
                .filter((r) => r.name.toLowerCase().includes(term))
                .map((r) => (
                  <div className="border-t py-2" key={r.id}>
                    <strong>{r.name}</strong>
                    <p>
                      {r.earlier.slice(0, 10)} · {[r.dose, r.freq, r.previous].join(' · ')} →{' '}
                      {r.at.slice(0, 10)} · {[r.dosage, r.frequency, r.status].join(' · ')}
                    </p>
                    <Sources patientId={patientId} kind="prescription" before={r.prior} after={r.id} />
                  </div>
                ))}
            </details>
          )}
          <h4 className="font-semibold">{ui('First and latest results with matching units')}</h4>
          <div className="max-h-56 divide-y overflow-auto">
            {data.labs
              .filter((r) => r.name.toLowerCase().includes(term))
              .map((r) => (
                <div key={JSON.stringify([r.name, r.unit])} className="py-1 tabular-nums">
                  <strong>{r.name}</strong> · {ui('Observations')} {r.samples} {r.flagged && ui('Flagged')}
                  <span className="block">
                    {r.firstDay} · {r.baseline} {r.unit} → {r.lastDay} · {r.latest} {r.unit}
                  </span>
                  {!!r.flags && (
                    <span>
                      {ui('Flagged')} · {r.flags}/{r.samples}
                    </span>
                  )}
                  {r.id && r.original && (
                    <Sources patientId={patientId} kind="lab" before={r.original} after={r.id} />
                  )}
                </div>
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
                    {changedDiagnosis(data.visits, v) && (
                      <strong>{ui('Diagnosis differs from previous signed visit')}</strong>
                    )}
                    <p>{[v.label, v.diagnosis].filter(Boolean).join(' · ') || '—'}</p>
                  </div>
                  <Questionnaire patientId={patientId} noteId={v.id} />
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

function changedDiagnosis(visits: ChartReview['visits'], visit: ChartReview['visits'][number]) {
  const previous = visits[visits.indexOf(visit) + 1];
  return (
    previous?.diagnosis?.trim() &&
    visit.diagnosis?.trim() &&
    previous.diagnosis.trim().toLowerCase() !== visit.diagnosis.trim().toLowerCase()
  );
}
function Sources({
  patientId,
  kind,
  before,
  after,
}: {
  patientId: string;
  kind: 'lab' | 'prescription';
  before: string;
  after: string;
}) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(before + after);
  const [value, set] = useState('');
  return (
    <div>
      {[before, after].map((id, i) => (
        <Button
          key={id}
          size="sm"
          variant="link"
          disabled={client.busy}
          onClick={async () => {
            set('');
            const response = await client.run<{ text: string }>('continuity/read', {
              kind,
              patientId,
              sourceId: id,
            });
            if (response) set(response.text);
          }}
        >
          {i ? ui('Latest source') : ui('Earlier source')}
        </Button>
      ))}
      {client.error && <p role="alert">{client.error}</p>}
      {value && (
        <div className="whitespace-pre-line break-words rounded bg-muted p-2">
          {value}{' '}
          <Button size="sm" variant="ghost" onClick={() => set('')}>
            {ui('Close')}
          </Button>
        </div>
      )}
    </div>
  );
}
