import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient, saveWorkflowPdf, type ClinicalSource } from '@/lib/connectedWorkflows';
import { ConnectedSourcePicker } from './ConnectedSourcePicker';
interface Field { name: string; label: string; answerKind: 'factual'|'judgment'; required: boolean; placement?: { page: number; x: number; y: number; width: number; height: number; multiline: boolean } }
interface Template { id: string; name: string; fields: Field[] }
interface Proposal { fieldId: string; value: string; evidence: Array<{ sourceId: string; excerpt: string }>; conflict: { summary: string } | null; limitation: string | null }
export function OriginalPdfForms({ patientId }: { patientId: string }) {
  const uploadEpoch = useRef(0);
  useEffect(() => () => { uploadEpoch.current++; }, [patientId]);
  const client = useWorkflowClient(patientId), [templates, setTemplates] = useState<Template[]>([]), [template, setTemplate] = useState<Template | null>(null);
  const [original, setOriginal] = useState(''), [name, setName] = useState(''), [fields, setFields] = useState<Field[]>([]), [pages, setPages] = useState<Array<{ page: number; width: number; height: number }>>([]), [blank, setBlank] = useState(false), [templateId, setTemplateId] = useState(() => crypto.randomUUID());
  const [sources, setSources] = useState<ClinicalSource[]>([]), [answers, setAnswers] = useState<Record<string, string>>({}), [reviewed, setReviewed] = useState<string[]>([]), [approved, setApproved] = useState(false), [proposals, setProposals] = useState<Proposal[]>([]), [copyId, setCopyId] = useState(() => crypto.randomUUID()), [notice, setNotice] = useState('');
  const changed = () => { setApproved(false); setCopyId(crypto.randomUUID()); setNotice(''); };
  const choose = (value: Template) => { setTemplate(value); setAnswers({}); setReviewed([]); setProposals([]); setSources([]); changed(); };
  async function upload(file: File | undefined) {
    if (!file) return;
    const epoch = ++uploadEpoch.current;
    setOriginal(''); setFields([]); setPages([]); setBlank(false); setTemplateId(crypto.randomUUID());
    if (file.size > 3 * 1024 * 1024) { client.setError('Choose a blank PDF no larger than 3 MB.'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      if (epoch !== uploadEpoch.current) return;
      const base64 = String(reader.result).split(',')[1];
      const data = await client.run<{ fields: Field[]; pages: typeof pages }>('pdf/inspect', { original: base64 });
      if (data && epoch === uploadEpoch.current) { setOriginal(base64); setName(file.name.replace(/\.pdf$/i, '')); setFields(data.fields.map(({ name: fieldName, label, answerKind, required }) => ({ name: fieldName, label, answerKind, required }))); setPages(data.pages); }
    };
    reader.onerror = () => { if (epoch === uploadEpoch.current) client.setError('The selected file could not be read.'); }; reader.readAsDataURL(file);
  }
  const updateField = (index: number, change: Partial<Field>) => { setFields(previous => previous.map((field, i) => i === index ? { ...field, ...change } : field)); setBlank(false); setTemplateId(crypto.randomUUID()); };
  return <section className="space-y-4" aria-label="Original PDF forms">
    <p>Complete the clinic’s original PDF layout. Templates must be blank and free of patient data. Exports remain editable; this does not sign or send a form.</p>
    <Button variant="outline" disabled={client.busy} onClick={async () => { const data = await client.run<{ items: Template[] }>('pdf/list', {}); if (data) setTemplates(data.items); }}>Load saved PDF templates</Button>
    {templates.length > 0 && <label className="block">Saved template<select className="block w-full rounded border bg-background p-2" disabled={client.busy} value={template?.id ?? ''} onChange={e => { const value = templates.find(t => t.id === e.target.value); if (value) choose(value); }}><option value="">Choose a template</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
    <details className="rounded border p-3"><summary className="cursor-pointer font-medium">Add a reusable blank PDF</summary>
      <fieldset className="space-y-3 pt-3" disabled={client.busy}>
        <label className="block">Blank PDF (maximum 3 MB, 20 pages)<input className="block" type="file" accept="application/pdf" onChange={e => void upload(e.target.files?.[0])} /></label>
        {original && <>
          <label className="block">Template name<input className="block w-full rounded border bg-background p-2" maxLength={160} value={name} onChange={e => { setName(e.target.value); setTemplateId(crypto.randomUUID()); }} /></label>
          <p>Existing form fields were detected. For a scanned or static PDF, add text boxes in PDF points measured from the bottom-left corner. Rotated pages are not supported for new boxes.</p>
          <p className="text-sm">{pages.map(p => `Page ${p.page}: ${p.width} × ${p.height} points`).join('; ')}</p>
          {fields.map((field, index) => <fieldset className="rounded border p-2 space-y-2" key={`${index}:${field.name}`}>
            <legend>{field.name}</legend>
            <label className="block">Field label<input className="block w-full rounded border bg-background p-2" value={field.label} maxLength={200} onChange={e => updateField(index, { label: e.target.value })} /></label>
            <label className="block">Answer type<select className="ml-2 rounded border bg-background p-2" value={field.answerKind} onChange={e => updateField(index, { answerKind: e.target.value as Field['answerKind'] })}><option value="judgment">Clinician judgment — never AI-drafted</option><option value="factual">Documented fact — drafting allowed</option></select></label>
            <label><input type="checkbox" checked={field.required} onChange={e => updateField(index, { required: e.target.checked })} /> Required</label>
            {field.placement && <div className="flex flex-wrap gap-2">{(['page','x','y','width','height'] as const).map(key => <label key={key}>{key}<input className="block w-20 rounded border bg-background p-1" type="number" value={field.placement![key]} onChange={e => updateField(index, { placement: { ...field.placement!, [key]: Number(e.target.value) } })} /></label>)}<label><input type="checkbox" checked={field.placement.multiline} onChange={e => updateField(index, { placement: { ...field.placement!, multiline: e.target.checked } })} /> Multiple lines</label></div>}
          </fieldset>)}
          <Button type="button" variant="outline" disabled={fields.length >= 100} onClick={() => { setFields([...fields, { name: `clinic_${crypto.randomUUID()}`, label: 'New field', answerKind: 'judgment', required: false, placement: { page: 1, x: 50, y: 100, width: 300, height: 50, multiline: true } }]); setBlank(false); setTemplateId(crypto.randomUUID()); }}>Add positioned text field</Button>
          <label className="flex items-start gap-2"><input type="checkbox" checked={blank} onChange={e => setBlank(e.target.checked)} />This is a blank, unsigned template with no patient information. I checked every field mapping and answer type.</label>
          <Button disabled={!blank || !fields.length || !name.trim()} onClick={async () => { const data = await client.run<{ id: string }>('pdf/save', { id: templateId, name, original, fields, blankConfirmed: blank }); if (data) { const saved = { id: data.id, name, fields }; setTemplates(previous => [...previous.filter(t => t.id !== data.id), saved]); choose(saved); setOriginal(''); setNotice('Blank PDF template saved.'); } }}>Save reusable PDF template</Button>
        </>}
      </fieldset>
    </details>
    {template && <fieldset disabled={client.busy} className="space-y-4"><legend className="font-semibold">{template.name}</legend>
      <ConnectedSourcePicker patientId={patientId} selected={sources} onChange={v => { setSources(v); setProposals([]); }} disabled={client.busy} />
      <Button variant="outline" disabled={!sources.length || !template.fields.some(f => f.answerKind === 'factual')} onClick={async () => { const data = await client.run<{ proposals: Proposal[] }>('pdf/draft', { patientId, templateId: template.id, sources: sources.map(({ id, kind }) => ({ id, kind })) }); if (data) setProposals(data.proposals); }}>Suggest factual answers from selected records</Button>
      <p className="text-sm">Review suggestions against their quotes. Checkboxes accept true or false; choice fields accept an option exactly as printed on the original. No answer is accepted automatically.</p>
      {template.fields.map(field => { const proposal = proposals.find(p => p.fieldId === field.name); return <fieldset className="rounded border p-3 space-y-2" key={field.name}>
        <legend>{field.label}{field.required ? ' *' : ''} · {field.answerKind === 'judgment' ? 'clinician-entered' : 'factual'}</legend>
        {proposal && <div className="rounded bg-muted p-2"><p className="whitespace-pre-wrap">Suggestion: {proposal.value || 'Not answered'}</p>{proposal.evidence.map((ref, i) => <blockquote key={i} className="whitespace-pre-wrap text-sm">{ref.excerpt} · source {ref.sourceId}</blockquote>)}{proposal.conflict && <p role="alert">{proposal.conflict.summary}</p>}{proposal.limitation && <p>{proposal.limitation}</p>}
          <Button type="button" variant="outline" disabled={!proposal.value || Boolean(proposal.conflict)} onClick={() => { setAnswers({ ...answers, [field.name]: proposal.value }); setReviewed(reviewed.filter(n => n !== field.name)); changed(); }}>Use suggestion for review</Button></div>}
        <label className="block">Answer<textarea className="block w-full rounded border bg-background p-2" maxLength={3000} value={answers[field.name] ?? ''} onChange={e => { setAnswers({ ...answers, [field.name]: e.target.value }); setReviewed(reviewed.filter(n => n !== field.name)); changed(); }} /></label>
        <label><input type="checkbox" checked={reviewed.includes(field.name)} onChange={e => { setReviewed(e.target.checked ? [...reviewed, field.name] : reviewed.filter(n => n !== field.name)); setApproved(false); }} /> I reviewed this answer, or intentionally left this optional field blank.</label>
      </fieldset>; })}
      <Button variant="outline" onClick={async () => { const data = await client.run<{ pdfBase64: string; fileName: string }>('pdf/preview', { id: copyId, patientId, templateId: template.id, answers, reviewed, approved: false }); if (data) { saveWorkflowPdf(data); setNotice('Unapproved preview prepared. Check its layout before approving; your browser may ask where to save it.'); } }}>Download unapproved layout preview</Button>
      <label className="flex items-start gap-2"><input type="checkbox" checked={approved} disabled={reviewed.length !== template.fields.length} onChange={e => setApproved(e.target.checked)} />I reviewed every field and checked the PDF layout. Approve these exact answers for export.</label>
      <Button disabled={!approved || reviewed.length !== template.fields.length} onClick={async () => { const data = await client.run<{ pdfBase64: string; fileName: string }>('pdf/export', { id: copyId, patientId, templateId: template.id, answers, reviewed, approved }); if (data) { saveWorkflowPdf(data); setNotice('Reviewed PDF prepared and its answer snapshot saved. Check that the download completed. Nothing was sent or signed.'); } }}>Export reviewed original-layout PDF</Button>
    </fieldset>}
    {client.error && <p role="alert">{client.error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
