import { useState } from 'react';
import type { HypeRehearsal } from '@/lib/api/database.types';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { cad, downloadReport } from '@/lib/recoveryWeeks';
import { centrePath, stamp, useReport } from './useClinicReport';
import { control, tiles } from './ReportPanel';

export function HypeSetup({ practiceId }: { practiceId: string }) {
  const { data, busy, submit, status } = useReport<HypeRehearsal>(centrePath('sandbox'), { practiceId });
  return (
    <>
      {status}
      {data && (
        <Setup
          key={data.version}
          data={data}
          busy={busy}
          onSave={(fields, test) =>
            void submit(
              centrePath(test ? 'sandbox-test' : 'sandbox-save'),
              { ...fields, version: data.version, practiceId, confirmed: true },
              true,
            )
          }
        />
      )}
    </>
  );
}
function Setup({
  data,
  busy,
  onSave,
}: {
  data: HypeRehearsal;
  busy: boolean;
  onSave: (fields: Pick<HypeRehearsal, 'mapping' | 'checklist'>, test: boolean) => void;
}) {
  const ui = useUiTranslation(),
    [mapping, setMapping] = useState(data.mapping),
    [checklist, setChecklist] = useState(data.checklist),
    [confirmed, confirm] = useState(false);
  const columns = Object.values(mapping).map((x) => x.toLowerCase());
  const valid =
    columns.every((x) => /^[a-z][a-z0-9_]{0,39}$/.test(x) && !['prototype', 'constructor'].includes(x)) &&
    new Set(columns).size === 6;
  const fields = [
    ['requestId', ui('Request ID')],
    ['day', ui('Service date')],
    ['code', ui('Fee code')],
    ['diagnosis', ui('Diagnosis')],
    ['units', ui('Units')],
    ['amount', ui('Amount in cents')],
  ] as const;
  const steps = [
    ['transport', ui('Transport agreed')],
    ['privacy', ui('Privacy review complete')],
    ['receipt', ui('Receipt format agreed')],
    ['corrections', ui('Corrections agreed')],
  ] as const;
  const edited =
    fields.some(([key]) => mapping[key] !== data.mapping[key]) ||
    steps.some(([key]) => checklist[key] !== data.checklist[key]);
  const status = (ok: boolean) => (ok ? ui('Configured') : ui('Not configured'));
  return (
    <>
      <p className="rounded-lg bg-muted p-3">
        {ui('HYPE live filing is disabled.')}{' '}
        {ui('The rehearsal uses synthetic claims. Only a configured health check can contact the sandbox.')}
      </p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {(
          [
            [ui('Partner'), data.configured],
            [ui('Service lines'), data.protocol],
            [ui('Receipts'), data.receipts],
            [ui('Sandbox health check'), data.probe],
          ] as const
        ).map(([label, ok]) => (
          <li key={label}>
            {label} · <strong>{status(ok)}</strong>
          </li>
        ))}
      </ul>
      <fieldset className="space-y-3" disabled={busy}>
        <legend className="font-semibold">{ui('Partner onboarding')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {steps.map(([k, label]) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={checklist[k]}
                onChange={(e) => {
                  setChecklist({ ...checklist, [k]: e.target.checked });
                  confirm(false);
                }}
              />{' '}
              {label}
            </label>
          ))}
        </div>
        <h4 className="font-semibold">{ui('Field mapping')}</h4>
        <div className={tiles}>
          {fields.map(([k, label]) => (
            <label key={k}>
              {label}
              <input
                className={control + ' w-full block'}
                value={mapping[k]}
                maxLength={40}
                autoComplete="off"
                onChange={(e) => {
                  setMapping({ ...mapping, [k]: e.target.value });
                  confirm(false);
                }}
              />
            </label>
          ))}
        </div>
        {!valid && (
          <p role="alert">
            {ui(
              'Use distinct column names starting with a letter. Use only letters, digits and underscores.',
            )}
          </p>
        )}
        <label className="block">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={!valid}
            onChange={(e) => confirm(e.target.checked)}
          />{' '}
          {ui('I checked the mapping and used no patient data or credentials.')}
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!confirmed || !valid}
            onClick={() => onSave({ mapping, checklist }, false)}
          >
            {ui('Save')}
          </Button>
          <Button
            type="button"
            disabled={!confirmed || !valid}
            onClick={() => onSave({ mapping, checklist }, true)}
          >
            {ui('Save and run rehearsal')}
          </Button>
        </div>
      </fieldset>
      {!edited && (
        <>
          <details className="rounded-md border p-2">
            <summary className="cursor-pointer">{ui('Synthetic example')}</summary>
            <pre className="my-2 overflow-auto text-xs" translate="no">
              {JSON.stringify(data.example, null, 2)}
            </pre>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                downloadReport(
                  'hype-synthetic.json',
                  JSON.stringify(data.example, null, 2),
                  'application/json',
                )
              }
            >
              {ui('Download JSON')}
            </Button>
          </details>
          {data.checkedAt && (
            <p role="status">
              {ui('Last rehearsal')} · {stamp(data.checkedAt)}
            </p>
          )}
          {data.result && (
            <div className="space-y-2 rounded-lg bg-muted/50 p-3" role="status">
              <p>
                <strong>{ui('Sandbox health check')}</strong> ·{' '}
                {data.result.connection === 'reachable'
                  ? ui('Reachable')
                  : data.result.connection === 'failed'
                    ? ui('Failed')
                    : ui('Not configured')}
              </p>
              <p>
                {ui('Synthetic payments')} · {ui('Passed')} {data.result.cases.length}
              </p>
              {data.result.cases.map((c) => (
                <p key={c.exercise} className="flex flex-wrap justify-between gap-2">
                  <span translate="no">{c.exercise}</span>
                  <span className="tabular-nums">
                    {cad(c.firstPaidCents)} → {cad(c.currentPaidCents)}
                  </span>
                </p>
              ))}
            </div>
          )}
        </>
      )}
      <h4 className="font-semibold">{ui('My partner claims')}</h4>
      {!data.stages.length && <p>{ui('No claims')}</p>}
      {data.stages.map((s) => (
        <p key={s.stage}>
          {s.stage} · {s.count} · {ui('Billed')} {cad(s.billed)} · {ui('Paid')} {cad(s.paid)} ·{' '}
          {ui('Outstanding')} {cad(Math.max(0, s.billed - s.paid))}
        </p>
      ))}
    </>
  );
}
