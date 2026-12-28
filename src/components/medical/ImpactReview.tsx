import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatClinicTime } from '@/lib/clinicTime';
import type { ClinicalImpact, ChartReview, EvidenceAssessment } from '@/lib/api/database.types';

const date = (at: string) => formatClinicTime(new Date(at), 'yyyy-MM-dd HH:mm');
const input = 'w-full rounded border bg-background p-2';

function useDispositionLabels() {
  const ui = useUiTranslation();
  return { revisit: ui('Revisit decision'), unchanged: ui('No change'), uncertain: ui('Uncertain') };
}

export function DecisionReview({
  decisions,
  onReview,
}: {
  decisions: ChartReview['decisions'];
  onReview: (a?: EvidenceAssessment) => void;
}) {
  const ui = useUiTranslation(),
    labels = useDispositionLabels();
  const [id, select] = useState(''),
    [applicability, applies] = useState(''),
    [limitations, limit] = useState('');
  const [disposition, choose] = useState<EvidenceAssessment['disposition'] | ''>('');
  const decision = decisions.find((d) => d.id === id);
  return (
    <div className="space-y-2 pt-1">
      {decisions.length > 0 && (
        <label>
          {ui('Related decision')}
          <select
            className={input}
            value={id}
            onChange={(e) => {
              select(e.target.value);
              applies('');
              limit('');
              choose('');
            }}
          >
            <option value="">—</option>
            {decisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title} · {date(d.at)}
              </option>
            ))}
          </select>
        </label>
      )}
      {decision ? (
        <div className="space-y-2">
          <p className="whitespace-pre-wrap break-words">
            {[decision.choice, decision.criteria].filter(Boolean).join('\n')}
          </p>
          <label>
            {ui('How the study applies to this patient')}
            <textarea
              className={input}
              maxLength={1200}
              value={applicability}
              onChange={(e) => applies(e.target.value)}
            />
          </label>
          <label>
            {ui('Limitations and exclusions')}
            <textarea
              className={input}
              maxLength={1200}
              value={limitations}
              onChange={(e) => limit(e.target.value)}
            />
          </label>
          <select
            aria-label={ui('Assessment')}
            className={input}
            value={disposition}
            onChange={(e) => choose(e.target.value as typeof disposition)}
          >
            <option value="">—</option>
            {Object.entries(labels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            disabled={!disposition || applicability.trim().length < 3 || limitations.trim().length < 3}
            onClick={() =>
              disposition &&
              onReview({
                decisionId: decision.id,
                version: decision.version,
                applicability,
                limitations,
                disposition,
              })
            }
          >
            {ui('Save assessment and mark reviewed')}
          </Button>
        </div>
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={() => onReview()}>
          {ui('Mark reviewed for this chart')}
        </Button>
      )}
    </div>
  );
}

export function DecisionHistory({ items }: { items: ChartReview['assessments'] }) {
  const ui = useUiTranslation(),
    labels = useDispositionLabels();
  if (!items.length) return null;
  return (
    <details className="rounded border p-3">
      <summary className="cursor-pointer font-medium">
        {ui('Evidence assessments')} · {items.length}
      </summary>
      <div className="max-h-72 divide-y overflow-auto">
        {items.map((item, i) => (
          <article key={i} className="whitespace-pre-wrap break-words py-2">
            <strong>
              {item.decision} · {labels[item.disposition]}
            </strong>{' '}
            · {date(item.at)}
            {item.changed && <p className="font-bold">{ui('Decision changed since review')}</p>}
            <a
              className="block underline"
              href={'https://pubmed.ncbi.nlm.nih.gov/' + item.pmid + '/'}
              target="_blank"
              rel="noreferrer"
            >
              {item.publication}
            </a>
            <p>{item.applicability}</p>
            <p>
              {ui('Limitations and exclusions')} · {item.limitations}
            </p>
          </article>
        ))}
      </div>
    </details>
  );
}

type Item = ClinicalImpact['corrections'][number];
export function ImpactReview({
  patientId,
  onOpenNote,
}: {
  patientId: string;
  onOpenNote?: (id: string) => void;
}) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(patientId);
  const [data, set] = useState<ClinicalImpact | null>(null);
  const [review, select] = useState<{ row: Item; outcome: NonNullable<Item['outcome']> } | null>(null);
  const categories = {
    letter: ui('Letter'),
    referral: ui('Referral'),
    packet: ui('Visit packet'),
    instructions: ui('Patient instructions'),
    handoff: ui('EMR handoff'),
    claim: ui('OHIP claim'),
    partner: ui('Partner claim'),
  };
  const outcomes = { addressed: ui('Follow-up completed'), unaffected: ui('Unaffected') };
  async function read(save = false) {
    const input =
      save && review
        ? {
            patientId,
            category: review.row.category,
            artifact: review.row.artifact,
            addendum: review.row.addendum,
            outcome: review.outcome,
            confirmed: true,
          }
        : { patientId };
    const result = await client.run<ClinicalImpact>(
      save ? 'continuity/resolve-impact' : 'continuity/chart-impact',
      input,
    );
    if (result) {
      set(result);
      select(null);
    }
  }
  return (
    <details
      className="rounded border p-3"
      onToggle={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.currentTarget.open) void read();
        else {
          client.invalidate();
          set(null);
          select(null);
        }
      }}
    >
      <summary className="cursor-pointer font-medium">{ui('Corrections and treatment history')}</summary>
      {client.busy && <p role="status">{ui('Loading…')}</p>}
      {client.error && <p role="alert">{client.error}</p>}
      {data && (
        <div className="mt-3 space-y-2">
          <h5 className="font-semibold">
            {ui('Linked records created before an addendum')} ·{' '}
            {data.corrections.filter((r) => !r.outcome).length} {ui('To review')}
          </h5>
          <div className="max-h-72 divide-y overflow-auto">
            {data.corrections.map((r) => (
              <article className="space-y-1 py-2" key={r.addendum + r.category + r.artifact}>
                <p>
                  <strong>{categories[r.category]}</strong> · {date(r.created)} · {r.artifact.slice(0, 8)}
                </p>
                <p>
                  {ui('Addendum')} · {date(r.amended)}
                </p>
                <div className="flex flex-wrap gap-1">
                  {onOpenNote && (
                    <Button type="button" variant="outline" size="sm" onClick={() => onOpenNote(r.note)}>
                      {ui('Open note')}
                    </Button>
                  )}
                  {r.outcome ? (
                    <span>{outcomes[r.outcome]}</span>
                  ) : review?.row === r ? (
                    <div>
                      <p>{ui('Record this review only. Handle any required contact separately.')}</p>
                      <Button type="button" size="sm" disabled={client.busy} onClick={() => read(true)}>
                        {ui('Confirm')} · {outcomes[review.outcome]}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={client.busy}
                        onClick={() => select(null)}
                      >
                        {ui('Cancel')}
                      </Button>
                    </div>
                  ) : (
                    (['unaffected', 'addressed'] as const).map((outcome) => (
                      <Button
                        key={outcome}
                        type="button"
                        disabled={client.busy}
                        variant="outline"
                        size="sm"
                        onClick={() => select({ row: r, outcome })}
                      >
                        {outcomes[outcome]}
                      </Button>
                    ))
                  )}
                </div>
              </article>
            ))}
          </div>
          <h5 className="font-semibold">
            {ui('Prescriptions')} · {data.medication.length}
          </h5>
          <div className="max-h-48 divide-y overflow-auto">
            {data.medication.map((r, i) => (
              <p key={i} className="py-1">
                {date(r.at)} · {[r.name, r.dosage, r.frequency, r.status].filter(Boolean).join(' · ')}
              </p>
            ))}
          </div>
          <h5 className="font-semibold">
            {ui('Screening scores')} · {data.symptoms.length}
          </h5>
          <div className="max-h-48 divide-y overflow-auto">
            {data.symptoms.map((r, i) => {
              const previous = data.symptoms.slice(i + 1).find((p) => p.name === r.name);
              return (
                <p key={i} className="py-1">
                  {r.name} · {date(r.at)} · <strong>{r.score}</strong>{' '}
                  {previous && previous.at !== r.at && <> (Δ {r.score - previous.score})</>}
                </p>
              );
            })}
          </div>
          {data.partial && <p role="status">{ui('Showing up to 100 records per group.')}</p>}
        </div>
      )}
    </details>
  );
}
