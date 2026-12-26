import { useCallback, useEffect, useRef, useState } from 'react';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { unsavedWork } from '@/lib/unsavedWork';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { apiPost } from '@/lib/api/client';
import type { InstructionRow } from '@/lib/bilingualInstructions';

export function InstructionEditor({ row, onSaved, onCancel }: { row: InstructionRow; onSaved: () => Promise<void>; onCancel: () => void }) {
  const ui = useUiTranslation();
  const [source, setSource] = useState(row.source_text);
  const [translation, setTranslation] = useState(row.translated_text ?? '');
  const [reason, setReason] = useState('');
  const [aligned, setAligned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = source !== row.source_text || translation !== (row.translated_text ?? '');
  const settled=useRef(false),abandoned=useRef(false),write=useRef<Promise<boolean>|null>(null);
  const save = async () => {
    if (write.current) return write.current;
    if (abandoned.current || !changed || !source.trim() || !reason.trim() || (!!translation.trim() && !aligned)) return false;
    const run=async()=>{
    setSaving(true); setError(null);
    const result = await apiPost('/instructions/edit', { id: row.id, contentHash: row.content_hash, sourceText: source, translatedText: translation, reason, translationAligned: aligned });
    if (abandoned.current) return false;
    if (result.error) { setError(result.error.message); setSaving(false); return false; }
    settled.current=true;
    await onSaved();
    return true;
    };
    write.current=run().finally(()=>{write.current=null;});return write.current;
  };
  useUnsavedWork(`instruction-edit:${row.id}`,{
    dirty:()=>!settled.current&&!abandoned.current&&(changed||Boolean(reason)),save,
    discard:async()=>{await write.current;settled.current=true;onCancel();},
    abandon:()=>{abandoned.current=true;},
  });
  return <div className="space-y-3 border-t pt-3" aria-label={ui('Edit handout')}>
    <p className="text-sm">{ui('Saving preserves the previous version and requires a new review. Printed copies cannot be recalled.')}</p>
    <div className="grid gap-4 md:grid-cols-2">
      <div><Label htmlFor={'edit-source-' + row.id}>{ui('Revised original')}</Label>
        <Textarea id={'edit-source-' + row.id} value={source} maxLength={30000} disabled={saving} onChange={event => { setSource(event.target.value); setAligned(false); }} translate="no" dir="auto" /></div>
      <div><Label htmlFor={'edit-translation-' + row.id}>{ui('Revised translation')}</Label>
        <Textarea id={'edit-translation-' + row.id} value={translation} maxLength={60000} disabled={saving} onChange={event => { setTranslation(event.target.value); setAligned(false); }} translate="no" lang={row.language} dir="auto" /></div>
    </div>
    {changed && <details><summary>{ui('Compare with previous version')}</summary>
      <div className="grid gap-4 md:grid-cols-2 text-sm">
        <div><h4>{ui('Previous original')}</h4><p translate="no" dir="auto" className="whitespace-pre-wrap break-words">{row.source_text}</p></div>
        <div><h4>{ui('Previous translation')}</h4><p translate="no" dir="auto" lang={row.language} className="whitespace-pre-wrap break-words">{row.translated_text}</p></div>
      </div>
    </details>}
    <Label htmlFor={'edit-reason-' + row.id}>{ui('Reason for change')}</Label>
    <Textarea id={'edit-reason-' + row.id} value={reason} maxLength={500} disabled={saving} onChange={event => setReason(event.target.value)} />
    <p className="text-xs">{ui('Leave the translation empty to request a fresh translation later. Nothing is sent to AI when saving an edit.')}</p>
    {translation.trim() && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={aligned} disabled={saving} onChange={event => setAligned(event.target.checked)} />{ui('The edited translation reflects the edited original. I will review this new version before release.')}</label>}
    {/* The API's own words, shown as they are. Only catalog copy goes through ui(). */}
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2"><Button disabled={saving || !changed || !source.trim() || !reason.trim() || (!!translation.trim() && !aligned)} onClick={() => void save()}>{ui(saving ? 'Saving…' : 'Save revised handout')}</Button>
      <Button variant="outline" disabled={saving} onClick={()=>void unsavedWork.request(onCancel)}>{ui('Cancel edit')}</Button></div>
  </div>;
}

interface Version { id: string; content_version: number; source_text: string; translated_text: string | null; change_reason: string; occurred_at: string; language: string }
export function InstructionHistory({ id, revision }: { id: string; revision: string }) {
  const ui = useUiTranslation();
  const [data, setData] = useState<{ rows: Version[]; hasMore: boolean } | null>(null);
  const [error, setError] = useState(false);
  const open = useRef(false);
  const loads = useRef(0);
  const load = useCallback(() => {
    const request = ++loads.current;
    void apiPost<{ rows: Version[]; hasMore: boolean }>('/instructions/history', { id }).then(result => {
      if (request !== loads.current) return;
      setData(result.data); setError(!!result.error);
    });
  }, [id]);
  // Saving a revision changes the row's content hash. Refresh the list in place:
  // remounting this panel on the hash closed it under a clinician who had just
  // opened it, and the reply landed on the discarded instance.
  useEffect(() => { if (open.current) load(); }, [revision, load]);
  return <details onToggle={event => {
    open.current = event.currentTarget.open;
    if (open.current) load();
  }}><summary className="cursor-pointer text-sm">{ui('Version history')}</summary>
    {error ? <p role="alert">{ui('Could not load version history')}</p> : !data ? <p role="status">{ui('Loading…')}</p> : <>
      {data.hasMore && <p>{ui('Showing the latest 50 versions.')}</p>}
      {data.rows.map(version => <details key={version.id} className="my-2 rounded border p-2 text-sm">
        <summary>{ui('Version {version}', { version: version.content_version })} · {new Date(version.occurred_at).toLocaleString()}</summary>
        <p translate="no">{version.change_reason}</p>
        <div className="grid gap-3 md:grid-cols-2"><p translate="no" dir="auto" className="whitespace-pre-wrap break-words">{version.source_text}</p><p translate="no" lang={version.language} dir="auto" className="whitespace-pre-wrap break-words">{version.translated_text}</p></div>
      </details>)}
    </>}
  </details>;
}
