import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiGet, apiPut, apiPost } from '@/lib/api/client';
import { billerCsv, summaryRows, type Review, type ReviewedCode, type Suggestion, type Superbill } from '@/lib/usSuperbill';
import { useUiTranslation } from '@/hooks/useUiTranslation';

type Saved = { revision: number; review: Review | null };
type Item = { selected: boolean; code: ReviewedCode };
const asItem = (code: ReviewedCode, selected: boolean): Item => ({ selected, code: code.system === 'CPT' ? { units: 1, modifiers: [], ...code } : code });

export function UsSignedReview({ noteId, consented }: { noteId: string; consented: boolean }) {
  const ui = useUiTranslation();
  const path = '/us-billing/notes/' + noteId;
  const [saved,setSaved] = useState<Saved | null>(null);
  const [items,setItems] = useState<Item[]>([]);
  const [date,setDate] = useState('');
  const [pos,setPos] = useState('');
  const [candidates,setCandidates] = useState('');
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [reload,setReload] = useState(0);

  useEffect(() => {
    let live = true;
    setSaved(null);
    void apiGet<Saved>(path).then(({ data,error }) => {
      if (!live) return;
      if (!data || error) { setMessage(ui('Signed-note billing review is unavailable for this visit.')); return; }
      setSaved(data); setItems((data.review?.codes ?? []).map(c => asItem(c,true)));
      setDate(data.review?.date ?? ''); setPos(data.review?.pos ?? ''); setMessage('');
    });
    return () => { live = false; };
  }, [path,reload,ui]);

  async function suggest() {
    setBusy(true);
    try {
      const { data,error } = await apiPost<{ suggestions: Suggestion[] }>('/ai/ai-coding-suggestions',
        { noteId, candidates: candidates.trim().split(/[\s,]+/).filter(Boolean), aiConsent: consented });
      if (error || !data) { setMessage(ui('Suggestions could not be loaded.')); return; }
      setItems(previous => {
        const next = [...previous];
        for (const c of data.suggestions) if (!next.some(i => i.code.system === c.system && i.code.code === c.code && i.code.quote === c.quote)) next.push(asItem(c,false));
        return next;
      });
      setMessage(data.suggestions.length ? '' : ui('No supported suggestions returned.'));
    } finally { setBusy(false); }
  }
  const review: Review = { date,pos,codes:items.filter(i => i.selected).map(i => i.code) };
  const comparable = (value: Review | null | undefined) => JSON.stringify(value && [
    value.date, value.pos, value.codes.map(c => [c.system,c.code,c.quote,c.units ?? null,c.modifiers ?? []]),
  ]);
  const dirty = comparable(saved?.review) !== comparable(review);
  async function confirm() {
    if (!saved) return;
    setBusy(true);
    try {
      const { data,error } = await apiPut<Saved>(path,{ revision:saved.revision,review });
      if (!data || error) { setMessage(ui('Confirmation failed. Check the fields or reload the review.')); return; }
      setSaved(data); setMessage(ui('Selected codes confirmed.'));
    } finally { setBusy(false); }
  }
  async function download(format: 'csv' | 'pdf') {
    if (!saved || dirty) return;
    setBusy(true);
    try {
      const { data,error } = await apiPost<Superbill>(path + '/export',{ revision:saved.revision,format });
      if (!data || error) { setMessage(ui('Check both NPIs and confirmed codes before exporting.')); return; }
      const rows = summaryRows(data);
      if (format === 'pdf') { const { downloadBillerPdf } = await import('@/utils/pdfGenerator'); await downloadBillerPdf(rows); }
      else {
        const url = URL.createObjectURL(new Blob([billerCsv(rows)],{type:'text/csv;charset=utf-8'}));
        const link = document.createElement('a'); link.href=url; link.download='superbill.csv'; link.click();
        setTimeout(() => URL.revokeObjectURL(url),1000);
      }
    } catch { setMessage(ui('Download failed.')); }
    finally { setBusy(false); }
  }
  const edit = (index: number, patch: Partial<ReviewedCode>) => setItems(before => before.map((item,i) => i === index ? {...item,code:{...item.code,...patch}} : item));
  return <section className="rounded-xl border p-4 space-y-3"><h2>{ui('Signed-note billing review')}</h2>
    {saved && <fieldset disabled={busy} className="space-y-3">
      <label>{ui('CPT candidates (optional)')}<Input value={candidates} onChange={e=>setCandidates(e.target.value)} /></label>
      <p>{ui('CPT is copyright American Medical Association.')}</p>
      <Button variant="outline" disabled={!consented} onClick={suggest}>{ui('Request suggestions')}</Button>
      {items.map(({code,selected},i) => <div key={code.system + code.code + i} className="rounded border p-3 space-y-2">
        <label><input type="checkbox" checked={selected} onChange={e=>setItems(before=>before.map((v,j)=>j===i?{...v,selected:e.target.checked}:v))} /> {code.system} {code.code}</label>
        <p>{saved.review?.codes.some(c=>c.system === code.system && c.code === code.code && c.quote === code.quote && c.units === code.units && String(c.modifiers) === String(code.modifiers)) ? ui('Confirmed') : ui('Suggestion. The clinician must confirm')}</p>
        <blockquote>{code.quote}</blockquote>
        {code.system === 'CPT' && <><label>{ui('Modifiers')}<Input value={code.modifiers?.join(',') ?? ''} onChange={e=>edit(i,{modifiers:e.target.value ? e.target.value.toUpperCase().split(',').map(v=>v.trim()) : []})}/></label>
          <label>{ui('Units')}<Input type="number" min={1} value={code.units ?? ''} onChange={e=>edit(i,{units:Number(e.target.value)})}/></label></>}
      </div>)}
      <label>{ui('Date of service')}<Input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
      <label>{ui('Place of service')}<Input maxLength={2} value={pos} onChange={e=>setPos(e.target.value)}/></label>
      <Button disabled={!dirty || !review.codes.length || !date || !/^\d{2}$/.test(pos)} onClick={confirm}>{ui('Confirm selected codes')}</Button>
      {(['pdf','csv'] as const).map(format=><Button key={format} variant="outline" disabled={dirty || !saved.revision} onClick={()=>download(format)}>{ui('Download')} {format.toUpperCase()}</Button>)}
    </fieldset>}
    <p role="status">{message}</p>
    {message && <Button variant="outline" disabled={busy} onClick={()=>setReload(v=>v+1)}>{ui('Reload')}</Button>}
  </section>;
}
