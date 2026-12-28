import { lazy, Suspense, useDeferredValue, useMemo, useState } from 'react';
import { liveVisit } from '@/lib/liveVisit';
import type { Specialty } from '@/lib/specialtyReview';
import { useVisitChecklist } from '@/hooks/useVisitChecklist';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
const Guidance = lazy(() =>
  import('./AskCanadianGuidance').then((m) => ({ default: m.AskCanadianGuidance })),
);

export function LiveVisit({
  text,
  template,
  canadian,
  locate,
}: {
  text: string;
  template?: string | null;
  canadian: boolean;
  locate: (start: number, end: number) => void;
}) {
  const ui = useUiTranslation();
  const [expanded, expand] = useState(false);
  return (
    <section className="space-y-2 rounded-lg border border-primary/25 bg-primary/5 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{ui('Live visit prompts')}</strong>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          {expanded ? ui('Close') : ui('Open')}
        </Button>
      </div>
      {expanded && <LiveRows text={text} template={template} canadian={canadian} locate={locate} />}
    </section>
  );
}
function LiveRows({ text, template, canadian, locate }: Parameters<typeof LiveVisit>[0]) {
  const ui = useUiTranslation();
  const { names, labels, mode, change } = useVisitChecklist(template);
  const snapshot = useDeferredValue(text);
  const { cues, topics, questions } = useMemo(
    () => liveVisit(snapshot, mode, canadian),
    [snapshot, mode, canadian],
  );
  const [topic, open] = useState('');
  const missing = cues.filter((c) => !c.hit);
  const prompts = {
    concern: ui('When did the concern start?'),
    medicines: ui('What medications and allergies should we review?'),
    tests: ui('Are any tests or reports pending?'),
    plan: ui('Who will follow up, and when?'),
    precautions: ui('What changes should prompt a return?'),
  };
  return (
    <>
      <p className="text-xs text-muted-foreground">
        {ui(
          'English transcript cues update as speech arrives. A keyword can appear in a denial. Check the source.',
        )}
      </p>
      <select
        aria-label={ui('Specialty')}
        className="w-full rounded border bg-background p-2"
        value={mode}
        onChange={(e) => change(e.target.value as Specialty)}
      >
        {(Object.keys(names) as Specialty[]).map((k) => (
          <option key={k} value={k}>
            {names[k]}
          </option>
        ))}
      </select>
      {missing.length > 0 && (
        <div className="rounded-md border bg-background p-2">
          <span className="text-xs font-semibold">{ui('No keyword yet')}</span>
          <ul className="ml-5 list-disc">
            {missing.map(({ id }) => (
              <li key={id}>{prompts[id as keyof typeof prompts] ?? labels[id]}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {cues.map(
          ({ id, hit }) =>
            hit && (
              <Button
                key={id}
                type="button"
                variant="outline"
                size="sm"
                title={hit.excerpt}
                disabled={text !== snapshot}
                onClick={() => locate(hit.start, hit.end)}
              >
                {labels[id]}
              </Button>
            ),
        )}
      </div>
      {!!questions.length && (
        <div>
          <p className="font-medium">{ui('Questions heard')}</p>
          {questions.map((q) => (
            <button
              type="button"
              key={q.start}
              className="block w-full break-words py-1 text-left underline"
              translate="no"
              disabled={text !== snapshot}
              onClick={() => locate(q.start, q.end)}
            >
              {q.excerpt}
            </button>
          ))}
        </div>
      )}
      {canadian && !!topics.length && (
        <div className="space-y-1 border-t pt-2">
          <p>
            {ui(
              'The selection stays on this device. Only public topic wording is suggested. Review or edit the general question before lookup.',
            )}
          </p>
          {topics.map((q) => (
            <button
              type="button"
              key={q}
              className="block text-left font-medium text-primary underline"
              translate="no"
              onClick={() => open(topic === q ? '' : q)}
            >
              {q}
            </button>
          ))}
          {topics.includes(topic) && (
            <Suspense fallback={<p>{ui('Loading…')}</p>}>
              <Guidance key={topic} standalone={false} seed={topic} />
            </Suspense>
          )}
        </div>
      )}
    </>
  );
}
