import { useState, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import {
  unmatchedMeasures,
  findCue,
  specialtySteps,
  type Specialty,
  type ReviewCue,
} from '@/lib/specialtyReview';

export function SpecialtyReview({
  owner,
  body,
  editor,
  template,
  transcript,
}: {
  owner?: string;
  transcript?: string;
  body: string;
  editor: RefObject<HTMLTextAreaElement>;
  template?: string | null;
}) {
  const ui = useUiTranslation();
  const names = {
    procedure: ui('Procedure review'),
    dermatology: ui('Dermatology'),
    endocrine: ui('Endocrinology'),
    family: ui('Family medicine'),
    psych: ui('Psychiatry consultation'),
    cardio: ui('Cardiology / internal medicine consult'),
    child: ui('Pediatrics / well-child visit'),
    emergency: ui('Emergency / urgent care'),
  };
  const labels: Record<ReviewCue, string> = {
    consent: ui('Consent and alternatives'),
    technique: ui('Site and technique'),
    complications: ui('Complications and aftercare'),
    lesion: ui('Appearance and distribution'),
    monitoring: ui('Monitoring'),
    concern: ui('Reason for visit'),
    medicines: ui('Medications'),
    plan: ui('Follow-up'),
    mental: ui('Mental status'),
    safety: ui('Safety discussion'),
    collateral: ui('Collateral history'),
    heart: ui('Cardiac measurements'),
    function: ui('Symptoms and function'),
    growth: ui('Growth and development'),
    prevention: ui('Prevention and screening'),
    disposition: ui('Disposition'),
    tests: ui('Investigations'),
    precautions: ui('Return precautions'),
  };
  const [mode, change] = useState<Specialty>(() => {
    const storedNames: Record<string, Specialty> = {
      'Psychiatry consultation': 'psych',
      'Mental health visit': 'psych',
      'Cardiology / internal medicine consult': 'cardio',
      'Emergency / urgent care': 'emergency',
      'Pediatrics / well-child visit': 'child',
      'Pediatric visit': 'child',
      'Well-baby visit': 'child',
    };
    if (template && Object.prototype.hasOwnProperty.call(storedNames, template)) return storedNames[template];
    if (template === ui('Pediatric visit') || template === ui('Well-baby visit')) return 'child';
    if (template === ui('Mental health visit')) return 'psych';
    return (Object.keys(names) as Specialty[]).find((id) => template === names[id]) ?? 'family';
  });
  const missing = unmatchedMeasures(body, transcript ?? '');
  const found = specialtySteps[mode].filter((cue) => findCue(body, cue)).length;
  return (
    <details className="min-w-0 space-y-3 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">{ui('Specialty review')}</summary>
      <select
        className="w-full rounded border bg-background p-2"
        value={mode}
        aria-label={ui('Specialty review')}
        onChange={(e) => change(e.target.value as Specialty)}
      >
        {(Object.keys(names) as Specialty[]).map((k) => (
          <option key={k} value={k}>
            {names[k]}
          </option>
        ))}
      </select>
      <p className="text-xs text-muted-foreground">
        {ui('English word matches only. Review each topic yourself. Editing resets the checklist.')}
      </p>
      <div className="rounded-lg bg-muted/50 p-2">
        <p>
          {ui('Topic coverage')} · {found} / {specialtySteps[mode].length}
        </p>
        <progress
          aria-label={ui('Topic coverage')}
          max={specialtySteps[mode].length}
          value={found}
          className="w-full"
        />
        <p className="text-xs">{ui('Word matches do not verify accuracy or completeness.')}</p>
        {missing.length > 0 && (
          <div className="mt-2">
            <p>
              {ui('Measurements without an exact transcript match')} · {missing.length}
            </p>
            <div className="flex max-h-36 flex-wrap gap-1 overflow-auto">
              {missing.map((m) => (
                <Button
                  key={m.offset}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (editor.current?.value === body) {
                      editor.current.focus();
                      editor.current.setSelectionRange(m.offset, m.offset + m.value.length);
                    }
                  }}
                >
                  {m.value}
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
      <Steps owner={owner} mode={mode} key={mode} body={body} editor={editor} labels={labels} />
    </details>
  );
}

const ORDER_KEY = 'gptdoc.review-order.v1';
function readOrders(): Record<string, ReviewCue[]> {
  const value: unknown = JSON.parse(localStorage.getItem(ORDER_KEY) ?? '{}');
  if (!value || Array.isArray(value) || typeof value !== 'object') return {};
  const valid = new Set<string>(Object.values(specialtySteps).flat());
  return Object.fromEntries(
    Object.entries(value).filter(
      ([key, order]) =>
        /^[a-z0-9-]{1,64}\.[a-z]+$/i.test(key) && Array.isArray(order) && order.every((k) => valid.has(k)),
    ),
  );
}

function Steps({
  owner,
  body,
  mode,
  editor,
  labels,
}: {
  body: string;
  owner?: string;
  mode: Specialty;
  editor: RefObject<HTMLTextAreaElement>;
  labels: Record<ReviewCue, string>;
}) {
  const ui = useUiTranslation();
  const [state, set] = useState<{
    body: string;
    done: ReviewCue[];
    positions: Partial<Record<ReviewCue, number>>;
  }>({ body, done: [], positions: {} });
  if (state.body !== body) set({ body, done: [], positions: {} });
  const standard: readonly ReviewCue[] = specialtySteps[mode];
  // The only value stored is an ordered subset of fixed catalog keys.
  const storageKey = owner ? owner + '.' + mode : null;
  const [priority, sort] = useState<ReviewCue[]>(() => {
    try {
      const saved = storageKey && readOrders()[storageKey];
      return Array.isArray(saved) ? Array.from(new Set(saved.filter((k) => standard.includes(k)))) : [];
    } catch {
      return [];
    }
  });
  const [failed, warn] = useState(false);
  function prioritize(next: ReviewCue[]) {
    sort(next);
    try {
      if (storageKey) {
        const orders = readOrders();
        if (next.length) orders[storageKey] = next;
        else delete orders[storageKey];
        localStorage.setItem(ORDER_KEY, JSON.stringify(orders));
      }
      warn(false);
    } catch {
      warn(true);
    }
  }
  const steps = [...priority, ...standard.filter((k) => !priority.includes(k))];
  return (
    <div className="space-y-2">
      <p aria-live="polite">
        {ui('Reviewed')} · {state.done.length} / {steps.length}
      </p>
      {storageKey && (
        <details className="rounded border p-2">
          <summary className="cursor-pointer">{ui('Personalize review order on this device')}</summary>
          {steps.map((k) => (
            <label className="block py-1" key={k}>
              <input
                type="checkbox"
                checked={priority.includes(k)}
                onChange={(e) =>
                  prioritize(e.target.checked ? [...priority, k] : priority.filter((v) => v !== k))
                }
              />{' '}
              {priority.includes(k) && <span>{priority.indexOf(k) + 1} · </span>}
              {labels[k]}
            </label>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => prioritize([])}>
            {ui('Reset order')}
          </Button>
          {failed && <p role="alert">{ui('Preference could not be saved.')}</p>}
        </details>
      )}
      {steps.map((id) => {
        const hit = findCue(body, id, state.positions[id]) ?? findCue(body, id);
        return (
          <div key={id} className="space-y-1 border-t pt-2">
            <label className="font-medium">
              <input
                type="checkbox"
                checked={state.done.includes(id)}
                onChange={(e) =>
                  set({
                    ...state,
                    done: e.target.checked ? [...state.done, id] : state.done.filter((k) => k !== id),
                  })
                }
              />{' '}
              {labels[id]}
            </label>
            {hit ? (
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <p translate="no" className="min-w-0 flex-1 break-words text-muted-foreground">
                  {hit.excerpt}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const field = editor.current;
                    if (!field || field.value !== body) return;
                    field.focus();
                    field.setSelectionRange(hit.start, hit.end);
                    set({ ...state, positions: { ...state.positions, [id]: hit.end } });
                  }}
                >
                  {ui('Locate in note')}
                </Button>
              </div>
            ) : (
              <p className="text-muted-foreground">{ui('No matching wording')}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
