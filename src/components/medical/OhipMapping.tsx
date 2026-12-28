import { useState } from 'react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { mapPartnerTable, paymentColumns, readPartnerTable, type ColumnSelection } from '@/lib/ohipVendor';

export function OhipMapping({
  revised,
  reset,
  apply,
  reading,
}: {
  revised: boolean;
  reset: () => void;
  apply: (csv: string) => void;
  reading: (value: boolean) => void;
}) {
  const ui = useUiTranslation();
  const [table, setTable] = useState<ReturnType<typeof readPartnerTable> | null>(null);
  const [columns, map] = useState<ColumnSelection>({
    batch: '',
    claim: '',
    line: '',
    fee: '',
    billed_cents: '',
    outcome: '',
    paid_cents: '',
    reason: '',
  });
  const [unit, setUnit] = useState<'cad' | 'cents'>('cents');
  const [failed, fail] = useState(false);
  const label = (k: string) => (revised && k === 'batch' ? 'payment_version' : k);
  async function choose(file?: File) {
    reset();
    setTable(null);
    fail(false);
    if (!file) return;
    reading(true);
    try {
      if (file.size > 1024 * 1024) throw Error();
      const source = readPartnerTable(await file.text());
      map(
        Object.fromEntries(
          paymentColumns.map((k) => [k, source.names.includes(label(k)) ? label(k) : '']),
        ) as ColumnSelection,
      );
      setTable(source);
    } catch {
      fail(true);
    } finally {
      reading(false);
    }
  }
  return (
    <div className="space-y-2 sm:col-span-2">
      <label>
        {ui(
          'CSV or TSV with worksheet identifiers and service positions. Verify the column names and units. No ministry files.',
        )}
        <Input type="file" accept=".csv,.tsv" onChange={(e) => choose(e.target.files?.[0])} />
      </label>
      {table && (
        <div
          className="grid gap-2 sm:grid-cols-3"
          onChange={() => {
            reset();
            fail(false);
          }}
        >
          {paymentColumns.map((k) => (
            <label key={k}>
              {label(k)}
              <select
                className="block w-full rounded border bg-background p-2"
                value={columns[k]}
                onChange={(e) => map({ ...columns, [k]: e.target.value })}
              >
                <option value="">—</option>
                {table.names.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
          ))}
          <label>
            {ui('Units')}
            <select
              className="block w-full rounded border bg-background p-2"
              value={unit}
              onChange={(e) => setUnit(e.target.value === 'cad' ? 'cad' : 'cents')}
            >
              <option value="cents">100 = $1</option>
              <option value="cad">1.00 = $1</option>
            </select>
          </label>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              try {
                apply(mapPartnerTable(table, columns, unit, revised));
                fail(false);
              } catch {
                fail(true);
                reset();
              }
            }}
          >
            {ui('Apply mapping')} · {table.body.length}
          </Button>
        </div>
      )}
      {failed && <p role="alert">{ui('Check the file, column mapping and units.')}</p>}
    </div>
  );
}
