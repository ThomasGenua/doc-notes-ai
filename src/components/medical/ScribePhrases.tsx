import { useEffect, useState } from 'react';
import { apiPost } from '@/lib/api/client';
import { expandPhrase, phraseFields, type ScribePhrase } from '@/lib/scribePhrases';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export function ScribePhrases({ onInsert, disabled = false }: { onInsert: (shortcut: string, text: string) => void; disabled?: boolean }) {
  const ui = useUiTranslation();
  const [open, setOpen] = useState(false);
  const [phrases, setPhrases] = useState<ScribePhrase[]>([]);
  const [editing, setEditing] = useState<ScribePhrase | null>(null);
  const [selected, setSelected] = useState<ScribePhrase | null>(null);
  const [values, setValues] = useState<Record<string,string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    const result = await apiPost<ScribePhrase[]>('/scribe/phrases/list', {});
    setBusy(false);
    if (result.error) { setError(result.error.message); return; }
    setError(null); setPhrases(result.data ?? []);
  };
  useEffect(() => { if (open) void load(); }, [open]);
  const mutate = async (action: 'save' | 'delete') => {
    if (!editing) return;
    if (action === 'delete' && !window.confirm(ui('Delete this reusable phrase?'))) return;
    setBusy(true); setError(null);
    const result = await apiPost(`/scribe/phrases/${action}`, { ...editing, expectedVersion: editing.version });
    setBusy(false);
    if (result.error) { setError(result.error.message); return; }
    setEditing(null); setSelected(null); await load();
  };
  return <div className="space-y-2 rounded border p-3">
    <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => setOpen(!open)}>{ui('Reusable phrases')}</Button>
    {open && <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{ui('Your wording only. Use {{field}} placeholders. Confirm every clinical statement before insertion; do not store patient-specific details in reusable phrases.')}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2 flex-wrap">{phrases.map(phrase => <Button key={phrase.id} type="button" variant="outline" size="sm" disabled={busy || disabled}
        onClick={() => { setSelected(phrase); setEditing(null); setValues({}); }}>{phrase.shortcut}</Button>)}</div>
      <Button size="sm" variant="outline" disabled={busy || disabled} onClick={() => { setEditing({ id: crypto.randomUUID(), shortcut: '.', body: '', version: 0 }); setSelected(null); }}>{ui('New phrase')}</Button>
      {selected && <div className="space-y-2">
        <pre className="whitespace-pre-wrap text-sm" translate="no">{selected.body}</pre>
        {phraseFields(selected.body).map(field => <label key={field} className="block text-sm">{field}<input className="block rounded border p-2 bg-background" value={values[field] ?? ''} maxLength={1000} onChange={e => setValues({ ...values, [field]: e.target.value })} /></label>)}
        <Button size="sm" disabled={disabled || busy || phraseFields(selected.body).some(field => !values[field]?.trim())} onClick={() => { onInsert(selected.shortcut, expandPhrase(selected.body, values)); setSelected(null); }}>{ui('Confirm and insert phrase')}</Button>
        <Button size="sm" variant="outline" disabled={busy || disabled} onClick={() => { setEditing(selected); setSelected(null); }}>{ui('Edit phrase')}</Button>
      </div>}
      {editing && <div className="space-y-2">
        <label className="block text-sm">{ui('Shortcut')}<input className="block rounded border bg-background p-2" maxLength={41} value={editing.shortcut} onChange={e => setEditing({ ...editing, shortcut: e.target.value.toLowerCase() })} /></label>
        <label className="block text-sm">{ui('Phrase text')}<Textarea maxLength={5000} value={editing.body} onChange={e => setEditing({ ...editing, body: e.target.value })} /></label>
        <Button size="sm" disabled={disabled || busy || !/^\.[a-z][a-z0-9_-]{0,39}$/.test(editing.shortcut) || !editing.body.trim()} onClick={() => void mutate('save')}>{ui('Save phrase')}</Button>
        {editing.version > 0 && <Button size="sm" variant="outline" disabled={disabled || busy} onClick={() => void mutate('delete')}>{ui('Delete phrase')}</Button>}
      </div>}
    </div>}
  </div>;
}
