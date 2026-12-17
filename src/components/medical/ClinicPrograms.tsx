import { useState, type FormEvent } from 'react';
import { ClipboardList } from 'lucide-react';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ClinicProgram } from '@/lib/api/database.types';

type Programs = { clinic: string; practiceId: string; manager: boolean; programs: ClinicProgram[] };
type Cursor = { patient: string; source: string };
type Preview = {
  items: Array<
    Cursor & {
      name: string;
      dob: string | null;
      last: string | null;
      label: string;
      stamp: string;
      due: string;
    }
  >;
  next: Cursor | null;
};
const style = 'block w-full rounded-md border bg-background p-2';
export function ClinicPrograms({ onOpenPatient }: { onOpenPatient?: (patientId: string) => void }) {
  const ui = useUiTranslation();
  const api = useWorkflowClient('clinic-programs');
  const [data, setData] = useState<Programs | null>(null);
  const [programId, choose] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [after, page] = useState<Cursor>();
  const [selected, select] = useState<string[]>([]);
  const [confirmed, confirm] = useState(false);
  const [created, count] = useState(0);
  const [kind, change] = useState('lab');
  const [retire, retiring] = useState(false);
  const recall = kind === 'lab' || kind === 'vaccine';
  const names = {
    lab: ui('Lab monitoring'),
    vaccine: ui('Immunization recall'),
    fax: ui('Filed incoming fax'),
    insurance: ui('Insurance form draft'),
    referral: ui('Referral awaiting a package'),
    letter: ui('Unfiled correspondence'),
  };
  const active = data?.programs.find((r) => r.id === programId)?.settings;
  function reset() {
    setPreview(null);
    select([]);
    confirm(false);
    count(0);
    retiring(false);
  }
  async function load(action = 'list', body: object = {}) {
    reset();
    choose('');
    setData(await api.run<Programs>('programs/' + action, body));
  }
  async function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const settings = {
      kind,
      name: values.get('name'),
      reference: values.get('reference'),
      draft: values.get('draft'),
      dueDays: Number(values.get('dueDays')),
      ...(recall || kind === 'insurance' ? { match: values.get('match') } : {}),
      ...(recall
        ? {
            minAge: Number(values.get('minAge')),
            maxAge: Number(values.get('maxAge')),
            interval: Number(values.get('interval')),
            includeMissing: values.has('includeMissing'),
          }
        : {}),
    };
    const result = await api.run<Programs>('programs/approve', {
      practiceId: data?.practiceId,
      settings,
      confirmed: true,
    });
    if (result) {
      reset();
      setData(result);
      choose(result.programs[0].id);
    }
  }
  async function review(cursor?: Cursor) {
    reset();
    page(cursor);
    setPreview(await api.run<Preview>('programs/preview', { programId, after: cursor }));
  }
  async function queue() {
    confirm(false);
    const result = await api.run<{ created: number }>('programs/queue', {
      programId,
      after,
      stamps: selected,
      confirmed: true,
    });
    if (result) {
      reset();
      count(result.created);
    }
  }
  return (
    <details className="rounded-xl border bg-card p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        <ClipboardList className="mr-2 inline size-5 text-primary" />
        {ui('Preventive recalls and office workflows')}
      </summary>
      <fieldset className="mt-3 space-y-3" disabled={api.busy}>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="outline" onClick={() => load()}>
            {ui('Load clinic protocols')}
          </Button>
          {data?.clinic}
        </div>
        {data && (
          <>
            <label className="block">
              {ui('Approved clinic protocol')}
              <select
                className={style}
                value={programId}
                onChange={(e) => {
                  reset();
                  choose(e.target.value);
                }}
              >
                <option value="">{ui('Choose a protocol')}</option>
                {data.programs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.settings.name}
                  </option>
                ))}
              </select>
            </label>
            {active && (
              <>
                <div className="rounded-md bg-muted p-3">
                  <p className="font-semibold">
                    {names[active.kind]} · {active.match}{' '}
                    {active.interval &&
                      ui('Ages {min} to {max} · {days} days since last record', {
                        min: active.minAge!,
                        max: active.maxAge!,
                        days: active.interval,
                      })}
                  </p>
                  {active.includeMissing && <p>{ui('Includes charts without a matching record.')}</p>}
                  <p className="my-2 whitespace-pre-wrap">{active.draft}</p>
                  <p className="text-xs">
                    {active.reference} · {ui('Review within {count} days', { count: active.dueDays })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => review()}>
                    {ui('Preview matching charts')}
                  </Button>
                  {data.manager && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        retire
                          ? load('retire', { practiceId: data.practiceId, programId, confirmed: true })
                          : retiring(true)
                      }
                    >
                      {retire ? ui('Confirm retirement') : ui('Retire protocol')}
                    </Button>
                  )}
                </div>
                {preview && (
                  <>
                    <p className="text-muted-foreground">
                      {ui(
                        'Check each chart before adding review tasks. This does not contact patients, sign forms or deliver documents.',
                      )}
                    </p>
                    {!preview.items.length && <p>{ui('No matching items')}</p>}
                    {preview.items.map((r) => (
                      <div key={r.stamp} className="flex flex-wrap items-center gap-2 border-t py-2">
                        <label className="flex flex-1 items-center gap-3">
                          <input
                            type="checkbox"
                            checked={selected.includes(r.stamp)}
                            onChange={(e) => {
                              confirm(false);
                              select(
                                e.target.checked
                                  ? [...selected, r.stamp]
                                  : selected.filter((k) => k !== r.stamp),
                              );
                            }}
                          />
                          <span>
                            <strong>{r.name}</strong> · {r.dob}
                            <span className="block">
                              {r.label} · {r.last ?? ui('No matching record')} · {ui('Due')} {r.due}
                            </span>
                          </span>
                        </label>
                        {onOpenPatient && (
                          <Button variant="outline" size="sm" onClick={() => onOpenPatient(r.patient)}>
                            {ui('Open chart')}
                          </Button>
                        )}
                      </div>
                    ))}
                    {!!selected.length && (
                      <>
                        <label className="block">
                          <input
                            type="checkbox"
                            checked={confirmed}
                            onChange={(e) => confirm(e.target.checked)}
                          />{' '}
                          {ui('I reviewed the selected charts, source dates and draft.')}
                        </label>
                        <Button size="sm" disabled={!confirmed} onClick={queue}>
                          {ui('Create review tasks')} ({selected.length})
                        </Button>
                      </>
                    )}
                    {preview.next && (
                      <Button
                        size="sm"
                        disabled={!!selected.length}
                        variant="outline"
                        onClick={() => review(preview.next!)}
                      >
                        {ui('Next page')}
                      </Button>
                    )}
                  </>
                )}
                {!!created && (
                  <p role="status">
                    {ui('Drafts added to Tasks for review · {count}. Nothing was sent.', { count: created })}
                  </p>
                )}
              </>
            )}
            {data.manager && (
              <details>
                <summary className="cursor-pointer font-medium">
                  {ui('Approve a new clinic protocol')}
                </summary>
                <form className="mt-3 grid gap-3 md:grid-cols-2" onSubmit={approve}>
                  <label>
                    {ui('Workflow')}
                    <select className={style} value={kind} onChange={(e) => change(e.target.value)}>
                      {Object.entries(names).map(([k, n]) => (
                        <option key={k} value={k}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {ui('Protocol name')}
                    <Input required name="name" minLength={3} maxLength={90} />
                  </label>
                  {(recall || kind === 'insurance') && (
                    <label>
                      {ui('Exact test, vaccine or form name')}
                      <Input name="match" required minLength={2} maxLength={120} />
                    </label>
                  )}
                  {recall && (
                    <>
                      <label>
                        {ui('Minimum age')}
                        <Input name="minAge" type="number" required min={0} max={125} />
                      </label>
                      <label>
                        {ui('Maximum age')}
                        <Input name="maxAge" type="number" required min={0} max={125} />
                      </label>
                      <label>
                        {ui('Interval in days')}
                        <Input name="interval" type="number" required min={1} max={36500} />
                      </label>
                      <label className="md:col-span-2">
                        <input name="includeMissing" type="checkbox" />{' '}
                        {ui('Include charts with no matching record for manual review')}
                      </label>
                    </>
                  )}
                  <label>
                    {ui('Days until review is due')}
                    <Input name="dueDays" type="number" required min={0} max={365} />
                  </label>
                  <label>
                    {ui('Clinic approval reference')}
                    <Input name="reference" required minLength={3} maxLength={120} />
                  </label>
                  <label className="md:col-span-2">
                    {ui('Draft wording or review checklist without patient details')}
                    <textarea className={style} required name="draft" minLength={5} maxLength={1800} />
                  </label>
                  <label className="md:col-span-2">
                    <input type="checkbox" required />{' '}
                    {ui('I approve this protocol for use by clinicians in this clinic.')}
                  </label>
                  <Button size="sm" type="submit">
                    {ui('Approve protocol')}
                  </Button>
                </form>
              </details>
            )}
          </>
        )}
        {api.error && <p role="alert">{api.error}</p>}
      </fieldset>
    </details>
  );
}
