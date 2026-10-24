import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient, type ClinicalSource } from '@/lib/connectedWorkflows';
export function ConnectedSourcePicker({ patientId, selected, onChange, documentsOnly = false, disabled = false }: {
  patientId: string; selected: ClinicalSource[]; onChange: (value: ClinicalSource[]) => void; documentsOnly?: boolean; disabled?: boolean;
}) {
  const ui=useUiTranslation();
  const client = useWorkflowClient(patientId), [query, setQuery] = useState(''), [page, setPage] = useState<{ items: ClinicalSource[]; limited: boolean; scope: string } | null>(null);
  async function load() { const value = await client.run<typeof page>('chart/sources', { patientId, query }); if (value) setPage(value); }
  return <fieldset className="space-y-2 rounded border p-3" disabled={disabled || client.busy}>
    <legend className="px-1 font-medium">{ui("Reviewed source records")}</legend>
    <label className="block">{ui("Find a source by text or title")}<input className="block w-full rounded border bg-background p-2" maxLength={100} value={query} onChange={e => setQuery(e.target.value)} /></label>
    <Button type="button" variant="outline" onClick={() => void load()}>{ui("Find sources")}</Button>
    {client.error && <p role="alert">{ui(client.error)}</p>}
    {page && <><p className="text-sm text-muted-foreground">{ui(page.scope)}</p>{page.limited && <p role="status">{ui("More matches exist. Narrow your search.")}</p>}
      {!page.items.length && <p>{ui("No matching reviewed sources.")}</p>}
      <div className="max-h-64 overflow-y-auto space-y-2">{page.items.filter(s => !documentsOnly || s.kind === 'document').map(source => <label key={source.id} className="flex items-start gap-2">
        <input type="checkbox" checked={selected.some(s => s.id === source.id)} onChange={e => onChange(e.target.checked ? (documentsOnly ? [source] : [...selected, source].slice(0, 10)) : selected.filter(s => s.id !== source.id))} />
        <span>{source.label} · {new Date(source.date).toLocaleDateString()} · {ui(source.kind==='note'?'Clinical note':'Document')}</span>
      </label>)}</div></>}
    <p className="text-sm">{ui('{count} selected (maximum {limit}). Only these records will be used.',{count:selected.length,limit:documentsOnly?1:10})}</p>
    {selected.length > 0 && <ul className="text-sm">{selected.map(source => <li key={source.id}>{source.label} · {new Date(source.date).toLocaleDateString()}</li>)}</ul>}
    {selected.length > 0 && <Button variant="ghost" type="button" onClick={() => onChange([])}>{ui("Clear selection")}</Button>}
  </fieldset>;
}
