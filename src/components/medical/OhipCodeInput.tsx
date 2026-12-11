import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { searchOhip, type OhipKind } from '../../../server/src/ohip/catalog';

export function OhipCodeInput({ kind, value, onChange }: {
  kind: OhipKind; value: string; onChange: (value: string) => void;
}) {
  const id = useId();
  return <>
    <Input aria-label={`OHIP ${kind} code`} list={id} value={value}
      placeholder="Search by code or description" onChange={event => onChange(event.target.value)} />
    <datalist id={id}>
      {searchOhip(kind, value).filter(row => kind === 'fee' || !row.context).slice(0, 30).map(row =>
        <option key={`${row.code}-${row.page}-${row.description}`} value={row.code}>{row.description}</option>)}
    </datalist>
  </>;
}
