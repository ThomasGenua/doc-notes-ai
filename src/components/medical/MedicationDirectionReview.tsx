import { useMemo, type RefObject } from 'react';
import { Pill } from 'lucide-react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import {
  reviewDirections,
  type DirectionChange,
  type DirectionInput,
  type DirectionReview,
  type Passage,
} from '@/lib/medicationDirections';
import { Button } from '@/components/ui/button';

const labels: Record<DirectionChange, string> = {
  dose: 'Dose or strength',
  action: 'Medication action',
  route: 'Route of administration',
  frequency: 'Dosing frequency',
  timing: 'Timing',
  duration: 'Duration',
  prn: 'As-needed use',
  count: 'Number of mentions',
  multiple: 'Multiple directions',
  added: 'Added to draft',
  missing: 'Missing from draft',
};

type ReviewProps = {
  rows: DirectionReview[];
  onLocate?: (passage: Passage) => void;
  collapsible?: boolean;
};

export function MedicationDirectionReview({ rows, onLocate, collapsible }: ReviewProps) {
  const ui = useUiTranslation();
  if (!rows.length) return null;
  const title = ui('Review medication directions');
  const heading = (
    <span className="inline-flex flex-wrap items-center gap-2 font-semibold">
      <Pill aria-hidden="true" className="h-4 w-4 shrink-0" />
      {title}
      <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs tabular-nums">{rows.length}</span>
    </span>
  );
  const content = (
    <>
      <p className="text-xs text-muted-foreground">
        {ui(
          'These are wording differences. Check the medicine, timing and context. Text matching can miss changes.',
        )}
      </p>
      <div className="space-y-2 max-h-72 overflow-y-auto" tabIndex={0} role="region" aria-label={title}>
        {rows.map(({ name, changes, passages }) => (
          <article key={name} className="rounded-lg border border-border bg-background p-3 space-y-2">
            <header className="flex items-center gap-2 flex-wrap">
              <strong translate="no">{name}</strong>
              {changes.map((key) => (
                <span key={key} className="text-xs rounded-md bg-warning/15 px-2 py-1 font-medium">
                  {ui(labels[key])}
                </span>
              ))}
            </header>
            <div>
              <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))]">
                <div className="space-y-2 empty:hidden">
                  {(
                    [
                      ['source', ui('Visit sources')],
                      ['finding', ui('Dictated findings')],
                      ['baseline', ui('Earlier note')],
                    ] as const
                  ).map(
                    ([origin, label]) =>
                      passages[origin].length > 0 && (
                        <div key={origin}>
                          <p className="text-xs text-muted-foreground">{label}</p>
                          {passages[origin].map((m) => (
                            <p key={m.start} translate="no" className="whitespace-pre-wrap">
                              {m.text}
                            </p>
                          ))}
                        </div>
                      ),
                  )}
                </div>
                <div className="rounded-md bg-muted/60 border-l-2 border-primary p-2 space-y-1">
                  <p className="text-xs text-muted-foreground">{ui('Current draft')}</p>
                  {passages.draft.length === 0 && (
                    <p className="italic">{ui('No matching dose found in the draft.')}</p>
                  )}
                  {passages.draft.map((m) => (
                    <div key={m.start}>
                      <p translate="no" className="whitespace-pre-wrap">
                        {m.text}
                      </p>
                      {onLocate && (
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="px-0 h-auto mt-1 whitespace-normal"
                          onClick={() => onLocate(m)}
                        >
                          {ui('Find in note')}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </article>
        ))}
      </div>
    </>
  );
  const classes =
    'min-w-0 break-words rounded-lg border border-warning/50 bg-warning/5 p-3 text-sm space-y-2';
  return collapsible ? (
    <details className={classes}>
      <summary className="cursor-pointer">{heading}</summary>
      {content}
    </details>
  ) : (
    <section className={classes}>
      <h4>{heading}</h4>
      {content}
    </section>
  );
}

export function EditorDirectionReview({
  editor,
  draft,
  baseline,
  source,
  finding,
}: DirectionInput & { editor: RefObject<HTMLTextAreaElement> }) {
  const rows = useMemo(
    () => reviewDirections({ draft, baseline, source, finding }),
    [draft, baseline, source, finding],
  );
  return (
    <MedicationDirectionReview
      rows={rows}
      collapsible
      onLocate={({ start, end, text }) => {
        const field = editor.current;
        if (!field || field.disabled || field.value !== draft || field.value.slice(start, end) !== text)
          return;
        field.scrollIntoView?.({ block: 'center' });
        field.focus();
        field.setSelectionRange(start, end);
        field.scrollTop = Math.max(
          0,
          (start / field.value.length) * field.scrollHeight - field.clientHeight / 2,
        );
      }}
    />
  );
}
