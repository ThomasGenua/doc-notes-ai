import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DEFAULT_NOTE_STYLE } from '@/lib/noteStyle';
import { ActiveReviewClock } from '@/lib/reviewBurden';
import { gatewayErrorMessage } from '@/lib/scribe';
import type { EditableTemplate } from './ScribeTemplateEditor';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { STYLE_PREVIEW_TRANSCRIPT } from '../../../server/src/ai/noteStylePreview';

type Arm = 'usual' | 'clinic';
interface Result { activeMs: number; importantCorrections: number }
const soap = { id: 'soap', name: 'SOAP', updatedAt: null, sections: ['Subjective','Objective','Assessment','Plan'].map(heading => ({heading})) };

export function TemplateTimingTrial({ pack, usualTemplates }: {
  pack: { id: string; version: number; name: string; content: { noteSections?: string[] } };
  usualTemplates: EditableTemplate[];
}) {
  const ui = useUiTranslation();
  const candidates = [soap, ...usualTemplates];
  const [baselineId, selectBaseline] = useState(usualTemplates.find(t => t.isDefault)?.id ?? soap.id);
  const baseline = candidates.find(t => t.id === baselineId) ?? soap;
  const [drafts, setDrafts] = useState<Record<Arm,string> | null>(null);
  const [first, setFirst] = useState<Arm>('usual');
  const [result, setResult] = useState<Partial<Record<Arm,Result>>>({});
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [count, setCount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const clock = useRef(new ActiveReviewClock());
  const [trial, setTrial] = useState<{
    id: string;
    usual: { id: string; name: string; updatedAt: string | null };
    clinic: { id: string; name: string; version: number };
  } | null>(null);
  const order = first === 'usual' ? ['usual','clinic'] as const : ['clinic','usual'] as const;
  const arm = order.find(key => !result[key]);
  useEffect(() => {
    const pause = () => clock.current.pause(performance.now());
    const visibility = () => { if (document.hidden) pause(); };
    window.addEventListener('blur',pause); document.addEventListener('visibilitychange',visibility);
    return () => { window.removeEventListener('blur',pause); document.removeEventListener('visibilitychange',visibility); };
  }, []);
  async function prepare() {
    setBusy(true); setError(''); setResult({}); setDrafts(null); setEditing(false);
    const firstArm: Arm = crypto.getRandomValues(new Uint8Array(1))[0] % 2 ? 'clinic' : 'usual';
    try {
      const { generateStylePreview } = await import('@/lib/generateStylePreview');
      const notes = await Promise.all([
        generateStylePreview(DEFAULT_NOTE_STYLE, baseline.sections, null),
        generateStylePreview(DEFAULT_NOTE_STYLE, (pack.content.noteSections ?? []).map(heading => ({heading})), null),
      ]);
      setTrial({
        id: crypto.randomUUID(),
        usual: { id:baseline.id, name:baseline.name, updatedAt:baseline.updatedAt ?? null },
        clinic: { id:pack.id, name:pack.name, version:pack.version },
      });
      setFirst(firstArm); setDrafts({ usual: notes[0], clinic: notes[1] });
    } catch(e) { setError(gatewayErrorMessage(e, 'The paired previews could not be generated.')); }
    finally { setBusy(false); }
  }
  function start(key: Arm) {
    if (!drafts) return;
    setText(drafts[key]); setCount(''); setEditing(true);
    clock.current = new ActiveReviewClock(); clock.current.activity(performance.now());
  }
  function finish(key: Arm) {
    const corrections = Number(count);
    if (!count.trim() || !Number.isInteger(corrections) || corrections < 0 || corrections > 1000) return;
    clock.current.pause(performance.now());
    setResult({...result, [key]: { activeMs:clock.current.read(performance.now()), importantCorrections:corrections }});
    setEditing(false); setText('');
  }
  function download() {
    if (!trial) return;
    const data = { trialId: trial.id, caseId:'note-style-preview-v1', order,
      usualTemplate: trial.usual, clinicTemplate: trial.clinic, results:result };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const a=document.createElement('a'); a.href=url; a.download='template-timing-'+trial.id+'.json'; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <details className="space-y-3 rounded border p-3" onToggle={e=>{if(!e.currentTarget.open)clock.current.pause(performance.now());}}>
    <summary>{ui('Compare template editing time')}</summary>
    <p>{ui('Generate two drafts of the same fictional encounter. Review each against the transcript and record important corrections. Editing time excludes idle periods. Download the result before closing.')}</p>
    <label>{ui('Usual template')} <select value={drafts && trial ? trial.usual.id : baseline.id} disabled={busy || !!drafts} onChange={e=>selectBaseline(e.target.value)}>
      {drafts && trial && !candidates.some(t => t.id === trial.usual.id) && <option value={trial.usual.id}>{trial.usual.name}</option>}
      {candidates.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
    {!drafts && <Button type="button" disabled={busy} onClick={()=>void prepare()}>{ui(busy ? 'Generating previews…' : 'Generate paired previews')}</Button>}
    {error && <p role="alert">{error}</p>}
    {drafts && arm && <><details><summary>{ui('Fictional source transcript')}</summary><pre className="whitespace-pre-wrap">{STYLE_PREVIEW_TRANSCRIPT}</pre></details>
      <p>{ui('Template under review')} · {trial?.[arm].name}</p>
      {!editing ? <Button type="button" onClick={()=>start(arm)}>{ui('Start timed review')}</Button> :
        <form onSubmit={e=>{ e.preventDefault(); finish(arm); }} className="space-y-2"
          onFocus={()=>clock.current.activity(performance.now())} onKeyDown={()=>clock.current.activity(performance.now())} onPointerDown={()=>clock.current.activity(performance.now())}>
          <label className="block">{ui('Edit the fictional draft')}<textarea rows={8} className="block w-full rounded border bg-background p-2" value={text} onChange={e=>{setText(e.target.value); clock.current.activity(performance.now());}}/></label>
          <label>{ui('Important corrections made')} <input required type="number" min={0} max={1000} value={count} onChange={e=>setCount(e.target.value)}/></label>
          <Button type="submit">{ui('Finish this review')}</Button>
        </form>}</>}
    {result.usual && result.clinic && <>
      <table className="w-full text-sm"><thead><tr><th>{ui('Template')}</th><th>{ui('Active review (seconds)')}</th><th>{ui('Important corrections made')}</th></tr></thead>
        <tbody>{order.map(key=><tr key={key}><td>{trial?.[key].name}</td><td>{(result[key]!.activeMs/1000).toFixed(1)}</td><td>{result[key]!.importantCorrections}</td></tr>)}</tbody></table>
      <Button type="button" onClick={download}>{ui('Download paired result')}</Button>
      <Button type="button" variant="outline" onClick={()=>{setResult({});setDrafts(null);setTrial(null);}}>{ui('New comparison')}</Button>
    </>}
  </details>;
}
