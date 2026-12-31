import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type {
  OntarioBook,
  OntarioBookPreview,
  OntarioFeeCoverage,
  OntarioFeeProbe,
} from '@/lib/api/database.types';
import { formatClinicTime } from '@/lib/clinicTime';

type Props = {
  practiceId: string;
  book: OntarioBook;
  preview: (OntarioBookPreview & { input: { schedule: unknown } | { restore: string } }) | null;
};

export function FeeRulePreview({ practiceId, book, preview }: Props) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('fee-rule-test-' + practiceId);
  const periods = (preview ?? book).periods;
  const today = formatClinicTime(new Date(), 'yyyy-MM-dd');
  const [day, setDay] = useState(
    periods.some((p) => p.from <= today && p.through >= today) ? today : (periods[0]?.from ?? today),
  );
  const [code, setCode] = useState('');
  const [result, show] = useState<OntarioFeeProbe | null>(null);
  const rule = result?.rule;
  const cases = {
    performed: ui('Documented service'),
    negative: ui('Negated service'),
    planned: ui('Planned service'),
    alreadySelected: ui('Already on this claim'),
    elsewhere: ui('Already billed that day'),
    withoutBase: ui('Without the base fee'),
  };
  function reset() {
    show(null);
    client.setError('');
  }
  async function simulate(phrase = 0, base?: string) {
    reset();
    const response = await client.run<OntarioFeeProbe>('ohip/fee-probe', {
      practiceId,
      version: book.version,
      day,
      phrase,
      ...(code ? { code } : {}),
      ...(base ? { base } : {}),
      ...(preview ? { proposal: { ...preview.input, checksum: preview.checksum } } : {}),
    });
    if (response?.rule) setCode(response.rule.code);
    show(response);
  }
  function coverage(name: string, info: OntarioFeeCoverage | null) {
    return (
      <div className="flex-1 min-w-40 rounded-md bg-muted p-3 space-y-1">
        <h4 className="font-medium">{name}</h4>
        {info ? (
          <>
            <p className="text-xs break-words">{info.source}</p>
            <p>
              {ui('Fees with review phrases')} · {info.configured} / {info.fees}
            </p>
            <p>
              {ui('Shared phrases')} · {info.shared}
            </p>
            <p>
              {ui('Rules without a price')} · {info.missingRate}
            </p>
          </>
        ) : (
          <p>{ui('The fee book does not cover the service date.')}</p>
        )}
      </div>
    );
  }
  function codes(values: string[], available: boolean) {
    if (!available) return '—';
    if (!values.length) return ui('No match');
    return (
      <div className="flex gap-1 flex-wrap">
        {values.map((v) => (
          <span
            className={
              v === code
                ? 'bg-primary text-primary-foreground rounded px-1 font-medium'
                : 'rounded border px-1'
            }
            key={v}
          >
            {v}
          </span>
        ))}
      </div>
    );
  }
  return (
    <details className="border rounded-lg p-3 text-sm">
      <summary className="cursor-pointer font-medium">{ui('Test fee suggestions')}</summary>
      <fieldset disabled={client.busy} className="pt-3 space-y-3 min-w-0">
        <p className="text-xs text-muted-foreground">
          {ui('Uses fee book phrases only. No chart is read and no claim is changed.')}
        </p>
        <div className="flex gap-2 flex-wrap items-end">
          <label>
            {ui('Service date')}
            <Input
              type="date"
              value={day}
              onChange={(e) => {
                reset();
                setDay(e.target.value);
              }}
            />
          </label>
          <label>
            {ui('Fee code')}
            <Input
              className="w-32"
              value={code}
              maxLength={5}
              autoComplete="off"
              onChange={(e) => {
                reset();
                setCode(e.target.value.toUpperCase().trim());
              }}
            />
          </label>
          <Button
            type="button"
            size="sm"
            disabled={!day || (!!code && !/^[A-Z]\d{3}[A-Z]$/.test(code))}
            onClick={() => void simulate()}
          >
            {ui('Run examples')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {ui('Leave the code blank to try the first configured rule.')}
        </p>
        {client.busy && <p role="status">{ui('Loading…')}</p>}
        {client.error && <p role="alert">{client.error}</p>}
        {result && (
          <>
            <div className="flex flex-wrap gap-2">
              {coverage(ui('Current'), result.current)}
              {result.comparing && coverage(ui('Proposed'), result.proposed)}
            </div>
            {!rule ? (
              <p role="status">{ui('No matching review rule for this date and code.')}</p>
            ) : (
              <>
                <h4 className="font-semibold">
                  {rule.code} · {rule.description}
                </h4>
                {result.comparing && (
                  <p className="text-xs text-muted-foreground">
                    {ui('Choose inputs from either fee book. Both columns use the same example.')}
                  </p>
                )}
                <label className="grid gap-1">
                  {ui('Review phrase')}
                  <select
                    className="min-w-0 border rounded bg-background p-2"
                    value={rule.phrase}
                    onChange={(e) => void simulate(Number(e.target.value), rule.base ?? undefined)}
                  >
                    {rule.phrases.map((p, i) => (
                      <option key={i} value={i}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
                {!!rule.bases.length && (
                  <label className="grid gap-1">
                    {ui('Base fee')}
                    <select
                      className="border rounded bg-background p-2"
                      value={rule.base ?? ''}
                      onChange={(e) => void simulate(rule.phrase, e.target.value)}
                    >
                      {rule.bases.map((b) => (
                        <option key={b}>{b}</option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr>
                        <th className="py-2">{ui('Example')}</th>
                        <th>{ui('Current')}</th>
                        {result.comparing && <th>{ui('Proposed')}</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {rule.cases.map((c) => (
                        <tr key={c.kind}>
                          <th scope="row" className="font-normal py-2 pr-3">
                            {cases[c.kind]}
                          </th>
                          <td>{codes(c.current, !!result.current)}</td>
                          {result.comparing && <td>{codes(c.proposed, !!result.proposed)}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-muted-foreground">
                  {ui(
                    'Up to 20 matches per example. Verify other matching codes and fee rules before approval.',
                  )}
                </p>
              </>
            )}
          </>
        )}
      </fieldset>
    </details>
  );
}
