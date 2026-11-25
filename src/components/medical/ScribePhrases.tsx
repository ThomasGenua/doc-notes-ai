import { useCallback,useEffect,useRef,useState } from 'react';
import { apiPost } from '@/lib/api/client';
import { expandPhrase, phraseFields, spokenName,spokenPhrase,type ScribePhrase } from '@/lib/scribePhrases';
import {SpokenShortcut} from './SpokenShortcut';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export function ScribePhrases({onInsert,disabled=false,patientId=null,deviceId=null,onCommandBusy,anchor}:{onInsert:(shortcut:string,text:string)=>void;disabled?:boolean;patientId?:string|null;deviceId?:string|null;onCommandBusy?:(busy:boolean)=>void;anchor?:()=>{text:string;cursor:number}}) {
  const ui = useUiTranslation();
  const [open, setOpen] = useState(false);
  const [phrases, setPhrases] = useState<ScribePhrase[]>([]);
  const [editing, setEditing] = useState<ScribePhrase | null>(null);
  const [selected, setSelected] = useState<ScribePhrase | null>(null);
  const [values, setValues] = useState<Record<string,string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [command,setCommand]=useState(false),[captureBusy,setCaptureBusy]=useState(false),[heard,setHeard]=useState('');
  const point=useRef<{text:string;cursor:number}|null>(null),alive=useRef(true),saving=useRef(false),blocked=useRef(disabled);
  blocked.current=disabled;
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const commandBusy=useCallback((v:boolean)=>{setCaptureBusy(v);onCommandBusy?.(v);},[onCommandBusy]);
  const match=useCallback((s:string)=>{if(blocked.current)return;const found=spokenPhrase(s,phrases);setHeard(s);setSelected(found);setValues({});setEditing(null);
    setError(found?null:ui('No unique spoken shortcut matched. Choose a phrase or try again.'));},[phrases,ui]);
  async function insertSelected(){
    if(!selected||saving.current||disabled)return;
    if(heard){saving.current=true;setBusy(true);try{
      const r=await apiPost<ScribePhrase[]>('/scribe/phrases/list',{});
      if(!alive.current||blocked.current)return;
      const fresh=!r.error&&r.data?spokenPhrase(heard,r.data):null,now=anchor?.();
      if(!fresh||fresh.id!==selected.id||fresh.version!==selected.version||fresh.body!==selected.body||
        (point.current&&(point.current.text!==now?.text||point.current.cursor!==now?.cursor))){
        setSelected(null);setError(ui('The phrase or insertion point changed. Preview the shortcut again.'));if(r.data)setPhrases(r.data);return;}
    }finally{saving.current=false;if(alive.current)setBusy(false);}}
    onInsert(selected.shortcut,expandPhrase(selected.body,values));setSelected(null);setHeard('');
  }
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
    <Button type="button" size="sm" variant="outline" disabled={disabled||captureBusy} onClick={() => {setOpen(!open);setCommand(false);setSelected(null);setHeard('');}}>{ui('Reusable phrases')}</Button>
    {open && <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{ui('Your wording only. Use {{field}} placeholders. Confirm every clinical statement before insertion; do not store patient-specific details in reusable phrases.')}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2 flex-wrap">{phrases.map(phrase => <Button key={phrase.id} type="button" variant="outline" size="sm" disabled={busy || disabled || captureBusy}
        onClick={() => { setCommand(false);setHeard('');setSelected(phrase); setEditing(null); setValues({}); }}>{phrase.shortcut}</Button>)}</div>
      <Button size="sm" type="button" variant="outline" disabled={disabled||busy||captureBusy} aria-expanded={command} onClick={()=>{setCommand(!command);setHeard('');setEditing(null);setSelected(null);}}>{ui('Spoken shortcuts')}</Button>
      {command&&!disabled&&<><p>{ui('Say “insert” followed by your saved phrase name. Nothing is inserted until you confirm.')}</p>
        <SpokenShortcut patientId={patientId} deviceId={deviceId} onBusy={commandBusy} onCommand={match} onStart={()=>{point.current=anchor?.()??null;setError(null);setSelected(null);setHeard('');}}/>
        {heard&&<p>{ui('Command heard')}: <span translate="no">{heard}</span></p>}</>}
      <Button size="sm" variant="outline" disabled={busy || disabled || captureBusy} onClick={() => { setCommand(false);setHeard('');setEditing({ id: crypto.randomUUID(), shortcut: '.', body: '', version: 0 }); setSelected(null); }}>{ui('New phrase')}</Button>
      {selected && <div className="space-y-2">
        <p>{ui('Spoken name')}: <span translate="no">{spokenName(selected)}</span></p>
        <pre className="whitespace-pre-wrap text-sm" translate="no">{phraseFields(selected.body).every(f=>values[f]?.trim())?expandPhrase(selected.body,values):selected.body}</pre>
        {phraseFields(selected.body).map(field => <label key={field} className="block text-sm">{field}<input className="block rounded border p-2 bg-background" value={values[field] ?? ''} maxLength={1000} onChange={e => setValues({ ...values, [field]: e.target.value })} /></label>)}
        <Button size="sm" disabled={disabled || busy || captureBusy || phraseFields(selected.body).some(field => !values[field]?.trim())} onClick={()=>void insertSelected()}>{ui('Confirm and insert phrase')}</Button>
        <Button size="sm" variant="outline" disabled={busy || disabled || captureBusy} onClick={() => { setCommand(false);setHeard('');setEditing(selected); setSelected(null); }}>{ui('Edit phrase')}</Button>
      </div>}
      {editing && <div className="space-y-2">
        <label className="block text-sm">{ui('Spoken name')}<input className="block rounded border p-2 bg-background" maxLength={60} value={editing.spokenTrigger??''} onChange={e=>setEditing({...editing,spokenTrigger:e.target.value||null})}/></label>
        <label className="block text-sm">{ui('Shortcut')}<input className="block rounded border bg-background p-2" maxLength={41} value={editing.shortcut} onChange={e => setEditing({ ...editing, shortcut: e.target.value.toLowerCase() })} /></label>
        <label className="block text-sm">{ui('Phrase text')}<Textarea maxLength={5000} value={editing.body} onChange={e => setEditing({ ...editing, body: e.target.value })} /></label>
        <Button size="sm" disabled={disabled || busy || !/^\.[a-z][a-z0-9_-]{0,39}$/.test(editing.shortcut) || !editing.body.trim()} onClick={() => void mutate('save')}>{ui('Save phrase')}</Button>
        {editing.version > 0 && <Button size="sm" variant="outline" disabled={disabled || busy} onClick={() => void mutate('delete')}>{ui('Delete phrase')}</Button>}
      </div>}
    </div>}
  </div>;
}
