import { useState } from 'react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { apiPost } from '@/lib/api/client';
import type { DrugReference } from '@/lib/api/database.types';
import { Button } from '@/components/ui/button';
const units = { CrCl: 'CrCl (mL/min)', eGFR: 'eGFR (mL/min/1.73 m²)' };
export function DrugReferencePanel({ din }: { din: string }) {
  const ui = useUiTranslation(),
    [data, setData] = useState<DrugReference | null>(null);
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const [metric, setMetric] = useState<keyof typeof units>('CrCl'),
    [value, setValue] = useState('');
  async function read() {
    setData(null);
    setFailed(false);
    setBusy(true);
    setValue('');
    try {
      const { data: r } = await apiPost<DrugReference>('/terminology/drug-reference', { din });
      if (r?.din === din) {
        setMetric(r.renal[0].metric);
        setData(r);
      } else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const valid = /^\d+(?:[.,]\d+)?$/.test(value);
  const n = Number(value.replace(',', '.'));
  const rules = data?.renal.filter((r) => r.metric === metric) ?? [];
  const match = rules.find((r) => valid && n >= r.lower && (r.upper === null || n < r.upper));
  return (
    <section className="space-y-2 rounded border p-3 text-sm">
      <Button type="button" variant="outline" onClick={read} disabled={busy}>
        {ui('Renal guidance and contraindications')}
      </Button>
      {failed && <p role="alert">{ui('No current licensed reference. Check the product monograph.')}</p>}
      {data && (
        <>
          <a
            href={data.source}
            className="block underline"
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            translate="no"
          >
            {data.name} · {data.din} · {data.publisher} · {data.edition} · {data.effective} – {data.expires}
          </a>
          <h4 className="font-semibold">{ui('Contraindications')}</h4>
          <ul className="list-disc pl-5" translate="no">
            {data.contraindications.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
          <p>
            {ui(
              'Verify the product, indication and units. Values stay in this browser. No dose is selected.',
            )}
          </p>
          <label>
            {ui('Renal measure')}{' '}
            <select
              value={metric}
              onChange={(e) => {
                setValue('');
                setMetric(e.target.value as keyof typeof units);
              }}
            >
              {[...new Set(data.renal.map((r) => r.metric))].map((k) => (
                <option key={k} value={k}>
                  {units[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            {units[metric]}{' '}
            <input
              className="rounded border p-1"
              value={value}
              inputMode="decimal"
              autoComplete="off"
              maxLength={10}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          {value && !match && <p role="alert">{ui('No matching range. Check the source.')}</p>}
          {rules.map((r) => (
            <p
              key={r.lower}
              className={r === match ? 'rounded border-2 border-primary p-2 font-semibold' : ''}
            >
              {r === match && <span>{ui('Matching range')} · </span>}
              <span translate="no">
                ≥ {r.lower} {r.upper !== null && <> · {'<'} {r.upper}</>} · {units[metric]} · {r.text}
              </span>
            </p>
          ))}
        </>
      )}
    </section>
  );
}
