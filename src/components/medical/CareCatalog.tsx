import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import type { PdfTemplate } from '@/lib/pdfForms';
export interface CatalogEntry { id: string; family_id: string; version: number; name: string; source_url: string; revision: string; verified_on: string; template_id: string | null; requirements: string[]; recheck_due: boolean }
interface Page { items: CatalogEntry[]; nextCursor: string | null; references: { key: string; name: string; sourceUrl: string; revision: string; checkedOn: string }[] }
export function CareCatalog({ kind, templates = [], onChoose }: { kind: 'form' | 'referral'; templates?: PdfTemplate[]; onChoose: (item: CatalogEntry) => void }) {
  const ui = useUiTranslation(), client = useWorkflowClient(`care-catalog:${kind}`);
  const [page, setPage] = useState<Page | null>(null), [name, setName] = useState(''), [url, setUrl] = useState(''), [revision, setRevision] = useState('');
  const [date, setDate] = useState(''), [templateId, setTemplateId] = useState(''), [requirements, setRequirements] = useState(''), [previous, setPrevious] = useState<string | null>(null), [confirmed, setConfirmed] = useState(false);
  const dirty = useRef(false), retry = useRef({ signature: '', id: '' });
  function changed() { dirty.current = true; setConfirmed(false); }
  async function load(cursor?: string) { const result = await client.run<Page>('care-catalog/list', { kind, ...(cursor ? { cursor } : {}) }); if (result) setPage(result); }
  async function save() {
    if (!confirmed) { client.setError('Confirm the blank template, source and usage permission before saving the catalog.'); return false; }
    const body = { kind, name, sourceUrl: url, revision, verifiedOn: date, templateId: kind === 'form' ? templateId || null : null, requirements: requirements.split('\n').map(v => v.trim()).filter(Boolean), previousId: previous, confirmed };
    const signature = JSON.stringify(body); if (signature !== retry.current.signature) retry.current = { signature, id: crypto.randomUUID() };
    const result = await client.run('care-catalog/save', { ...body, id: retry.current.id }); if (!result) return false;
    dirty.current = false; setName(''); setUrl(''); setRevision(''); setDate(''); setTemplateId(''); setRequirements(''); setPrevious(null); setConfirmed(false); await load(); return true;
  }
  useUnsavedWork(`catalog:${kind}`, { dirty: () => dirty.current, save, discard: async () => { dirty.current = false; }, abandon: () => { dirty.current = false; client.invalidate(); } });
  return <details className="space-y-3 rounded border p-3"><summary>{ui(kind === 'form' ? 'Canadian forms catalog' : 'Referral requirements library')}</summary>
    <p>{ui('Public links are references, not clinic approval. Verify the current form, destination and usage permission. No patient information belongs in this library.')}</p>
    <Button variant="outline" disabled={client.busy} onClick={() => void load()}>{ui('Browse catalog')}</Button>
    {page?.references.map(entry => <article className="rounded border p-2" key={entry.key}><a href={entry.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline" translate="no">{entry.name}</a><p>{ui('Source checked')}: {entry.checkedOn} · {ui('Revision')}: {entry.revision}</p><p>{ui('Reference only — not qualified for in-app filling. Download the official blank, inspect it, and map a supported copy before registering it.')}</p></article>)}
    {page?.items.map(entry => <article key={entry.id} className="rounded border p-3 space-y-2">
      <h4 translate="no">{entry.name} · v{entry.version} · {entry.revision}</h4>
      <a href={entry.source_url} target="_blank" rel="noopener noreferrer" className="underline">{ui('Official or destination source')}</a><p>{ui('Last verified')}: {entry.verified_on}</p>
      {entry.recheck_due && <p role="alert">{ui('Source verification is over 90 days old. Recheck before use; this is a product reminder, not a legal expiry date.')}</p>}
      <ul>{entry.requirements.map((requirement, i) => <li key={i} translate="no">{requirement}</li>)}</ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={client.busy} onClick={() => onChoose(entry)}>{ui('Use for review')}</Button>
        <Button variant="outline" disabled={client.busy} onClick={() => { if (dirty.current && !window.confirm(ui('Reload and discard these unsaved changes?'))) return; setName(entry.name); setUrl(entry.source_url); setRevision(entry.revision); setDate(''); setTemplateId(entry.template_id ?? ''); setRequirements(entry.requirements.join('\n')); setPrevious(entry.id); changed(); }}>{ui('Prepare next catalog version')}</Button>
        <Button variant="outline" disabled={client.busy} onClick={async () => { if (window.confirm(ui('Withdraw this catalog family from future use? Existing completed records are retained.'))) { const result = await client.run('care-catalog/withdraw', { id: entry.id, confirmed: true }); if (result) await load(); } }}>{ui('Withdraw')}</Button>
      </div>
    </article>)}
    {page?.nextCursor && <Button variant="outline" onClick={() => void load(page.nextCursor!)}>{ui('Next page')}</Button>}
    <details><summary>{ui('Register a reviewed version')}</summary><fieldset disabled={client.busy} className="space-y-2 pt-2">
      <label className="block">{ui('Catalog name')}<input className="w-full border bg-background p-2" maxLength={180} value={name} onChange={e => { setName(e.target.value); changed(); }}/></label>
      <label className="block">{ui('Source URL (HTTPS)')}<input type="url" className="w-full border bg-background p-2" maxLength={1000} value={url} onChange={e => { setUrl(e.target.value); changed(); }}/></label>
      <label className="block">{ui('Source revision')}<input className="w-full border bg-background p-2" maxLength={120} value={revision} onChange={e => { setRevision(e.target.value); changed(); }}/></label>
      <label className="block">{ui('Verified on')}<input type="date" className="border bg-background p-2" value={date} onChange={e => { setDate(e.target.value); changed(); }}/></label>
      {kind === 'form' && <label className="block">{ui('Reviewed mapped template')}<select className="w-full border bg-background p-2" value={templateId} onChange={e => { setTemplateId(e.target.value); changed(); }}><option value="">{ui('Choose a template')}</option>{templates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}</select></label>}
      <label className="block">{ui('Requirements — one per line')}<textarea className="w-full border bg-background p-2" maxLength={15000} value={requirements} onChange={e => { setRequirements(e.target.value); changed(); }}/></label>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>{ui('I verified the source revision, usage permission and suitability. Any linked template is blank and its field mappings were reviewed. No patient details are included.')}</label>
      <Button disabled={!confirmed || !name.trim() || !url || !revision || !date || (kind === 'form' && !templateId)} onClick={() => void save()}>{ui('Save catalog version')}</Button>
    </fieldset></details>
    {client.error && <p role="alert" lang="en">{client.error}</p>}
  </details>;
}
