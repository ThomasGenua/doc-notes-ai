import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { LicensedReview } from '@/lib/api/database.types';

type Findings = {
  findings: { kind: string; statement: string; citations: { id: string; quote: string }[] }[];
};
export function LicensedComparison({ review, scope }: { review: LicensedReview; scope: string }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient(scope + ':comparison');
  const sources = [
    ...new Map(
      review.results
        .flatMap((r) => r.articles)
        .filter((a) => a.modelAllowed && a.passage.length >= 15)
        .map((a) => [a.id, a]),
    ).values(),
  ];
  const [checked, setChecked] = useState<string[]>([]),
    [question, setQuestion] = useState('');
  const [consent, setConsent] = useState(false),
    [result, setResult] = useState<Findings | null>(null);
  if (!sources.length) return null;
  function clear() {
    setResult(null);
    setConsent(false);
  }
  return (
    <details className="space-y-2 rounded border p-3">
      <summary>{ui('Compare licensed findings')}</summary>
      <fieldset disabled={client.busy} className="space-y-2">
        {sources.map((a) => (
          <label key={a.id} className="block">
            <input
              type="checkbox"
              checked={checked.includes(a.id)}
              disabled={!checked.includes(a.id) && checked.length >= 6}
              onChange={(e) => {
                clear();
                setChecked(e.target.checked ? [...checked, a.id] : checked.filter((v) => v !== a.id));
              }}
            />{' '}
            {a.title}
          </label>
        ))}
        <label className="block">
          {ui('Research question')}
          <input
            className="block w-full rounded border p-2"
            value={question}
            maxLength={600}
            onChange={(e) => {
              setQuestion(e.target.value);
              clear();
            }}
          />
        </label>
        <label className="block">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          {ui(
            'Send this general question and selected passages to the clinic’s licensed research processor. My question contains no patient information.',
          )}
        </label>
        <Button
          disabled={!consent || !checked.length || question.trim().length < 5}
          onClick={async () =>
            setResult(
              await client.run<Findings>('licensed-research/brief', {
                confirmed: true,
                noPatientData: true,
                question,
                sources: sources
                  .filter((a) => checked.includes(a.id))
                  .map(({ id, version, passage }) => ({ id, version, passage })),
              }),
            )
          }
        >
          {ui('Generate cited comparison')}
        </Button>
      </fieldset>
      {result && (
        <section>
          <h4>{ui('Model-assisted evidence comparison')}</h4>
          {!result.findings.length && <p>{ui('The selected passages did not answer this question.')}</p>}
          {result.findings.map((f, i) => (
            <article key={i} className="my-2">
              <p>
                {f.kind} · {f.statement}
              </p>
              {f.citations.map((c, j) => {
                const source = sources.find((a) => a.id === c.id);
                return (
                  source && (
                    <blockquote key={j} className="border-l-2 pl-2">
                      {c.quote}{' '}
                      <a href={source.url} className="underline" target="_blank" rel="noreferrer">
                        {source.citation}
                      </a>
                    </blockquote>
                  )
                );
              })}
            </article>
          ))}
        </section>
      )}
      {client.error && <p role="alert">{client.error}</p>}
    </details>
  );
}
