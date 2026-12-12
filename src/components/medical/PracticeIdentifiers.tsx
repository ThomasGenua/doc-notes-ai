import { useState } from 'react';
import { api } from '@/lib/api/client';
import { validEin, validNpi, validTaxonomy } from '@/lib/usFormats';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUiTranslation } from '@/hooks/useUiTranslation';

type Identifiers = { npi: string | null; tax_id: string | null; taxonomy_code: string | null };
const labels = { npi: 'Organizational NPI', tax_id: 'EIN (optional)', taxonomy_code: 'Taxonomy code (optional)' } as const;

export function PracticeIdentifiers({ practiceId }: { practiceId: string }) {
  const ui = useUiTranslation();
  const [saved, setSaved] = useState<Identifiers | null>(null);
  const [values, setValues] = useState<Identifiers | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function load() {
    setBusy(true);
    const { data, error } = await api.from('practices').select('npi,tax_id,taxonomy_code').eq('id', practiceId).eq('country', 'US').single();
    setBusy(false);
    if (error || !data) { setMessage(ui('Practice settings could not be loaded.')); return; }
    const identifiers = {npi: data.npi, tax_id: data.tax_id, taxonomy_code: data.taxonomy_code};
    setSaved(identifiers); setValues(identifiers); setMessage('');
  }
  async function save() {
    if (!values || !saved || busy) return;
    if ((values.npi && !validNpi(values.npi)) || (values.tax_id && !validEin(values.tax_id)) || (values.taxonomy_code && !validTaxonomy(values.taxonomy_code))) {
      setMessage(ui('Check the NPI, EIN and taxonomy code.')); return;
    }
    setBusy(true);
    let query = api.from('practices').update(values).eq('id', practiceId).eq('country', 'US');
    for (const field of Object.keys(labels) as (keyof Identifiers)[]) {
      const previous = saved[field];
      query = previous === null ? query.is(field, null) : query.eq(field, previous);
    }
    const { data, error } = await query.select('id').single();
    setBusy(false);
    if (!error && data) { setValues(null); setSaved(null); setMessage(ui('Saved')); }
    else setMessage(ui('Change could not be confirmed. Reload practice identifiers.'));
  }
  return <div className="space-y-2">
    <Button disabled={busy} variant="outline" onClick={load}>{ui('Load practice identifiers')}</Button>
    {values && <>{(Object.keys(labels) as (keyof Identifiers)[]).map(field =>
      <div key={field}><Label htmlFor={'practice-' + field}>{ui(labels[field])}</Label>
        <Input id={'practice-' + field} autoComplete="off" value={values[field] ?? ''} onChange={e => setValues({...values, [field]: e.target.value.trim().toUpperCase() || null})} /></div>)}
      <Button disabled={busy} onClick={save}>{ui('Save')}</Button></>}
    <p role="status">{message}</p>
  </div>;
}
