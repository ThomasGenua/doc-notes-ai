import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { apiPost } from '@/lib/api/client';
import { supabase } from '@/integrations/supabase/client';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { LetterDraftNotice } from '@/hooks/useLetterDraft';
import { formatChartLetterForEmr, loadPreferredProfileId, profileById } from '@/lib/emrExportProfiles';
import type { LetterTemplate } from '@/lib/letterTemplates';
import { useToast } from '@/hooks/use-toast';
import type { Patient } from '@/types/medical';
import { previewTemplateInsertion } from '@/utils/letterMerge';

export function LetterTemplateInsert({ templates, patient, canInsert, onInsert }: {
  templates: LetterTemplate[];
  patient: Patient | null;
  canInsert: boolean;
  onInsert: (text: string, template: { id: string; version: number; name: string }) => void;
}) {
  const ui = useUiTranslation();
  const [preview, setPreview] = useState<{ text: string; missing: string[]; template: LetterTemplate } | null>(null);
  if (!templates.length) return null;
  return <div className="space-y-2">
    <Label htmlFor="letter-template">{ui('Insert template')}</Label>
    <select id="letter-template" className="w-full rounded border bg-background p-2 text-sm" value={preview?.template.id ?? ''} onChange={event => {
      const template = templates.find(item => item.id === event.target.value);
      if (!template) { setPreview(null); return; }
      const next = previewTemplateInsertion(template.body, patient);
      setPreview({ ...next, template });
    }}>
      <option value="">{ui('Insert template')}</option>
      {templates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
    </select>
    {preview && <div className="space-y-2 rounded border p-2">
      <p className="text-xs text-muted-foreground">{ui('Missing values stay as placeholders. Nothing is invented.')}</p>
      {preview.missing.length > 0 && <p className="text-xs">{preview.missing.join(', ')}</p>}
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-xs">{preview.text}</pre>
      <Button type="button" size="sm" variant="outline" disabled={!canInsert} onClick={() => onInsert(preview.text, { id: preview.template.id, version: preview.template.version ?? 1, name: preview.template.name })}>{ui('Insert into the letter')}</Button>
    </div>}
  </div>;
}

export function DraftBanner({ status, conflict, notice, available, onResume, onRetry, onDiscard, onReload }: {
  status: 'idle' | 'unsaved' | 'saving' | 'saved' | 'failed';
  conflict: boolean;
  notice: LetterDraftNotice | null;
  available: Array<{ id: string; title: string; updated_at: string }>;
  onResume: (id: string) => void;
  onRetry: () => void;
  onDiscard: () => void;
  onReload: () => void;
}) {
  const ui = useUiTranslation();
  const label = status === 'unsaved' ? ui('Unsaved changes')
    : status === 'saving' ? ui('Saving draft…')
    : status === 'saved' ? ui('Draft saved')
    : status === 'failed' ? ui('Draft could not be saved') : '';
  return <div className="space-y-2 text-sm">
    {label && <p role="status">{label}</p>}
    {status === 'failed' && !conflict && <Button type="button" size="sm" variant="outline" onClick={onRetry}>{ui('Retry draft save')}</Button>}
    {conflict && <div className="space-y-1"><p>{ui('Draft changed in another tab. Reload the saved draft before editing.')}</p><Button type="button" size="sm" variant="outline" onClick={onReload}>{ui('Reload draft')}</Button></div>}
    {notice?.chartChanged && <p>{ui('The chart changed since this draft was started. Review the letter before sending it.')}</p>}
    {notice?.source === 'changed' && <p>{ui('The source note changed since this draft was started.')}</p>}
    {notice?.source === 'missing' && <p>{ui('The source note is no longer on this chart.')}</p>}
    {notice?.contactChanged && <p>{ui('This recipient changed since the draft was started. The letter still has the address you saved.')}</p>}
    {available.length > 0 && <div className="space-y-1">
      <p>{ui('A saved draft is available for this patient.')}</p>
      {available.slice(0, 5).map(item => <Button key={item.id} type="button" size="sm" variant="outline" onClick={() => onResume(item.id)}>{ui('Resume draft')}{item.title ? `: ${item.title}` : ''}</Button>)}
      <Button type="button" size="sm" variant="ghost" onClick={onDiscard}>{ui('Discard draft')}</Button>
    </div>}
  </div>;
}

export interface RecipientContact {
  id: string; name: string; organization: string; specialty: string; address: string; phone: string; fax: string;
  notes: string; requirements: string; status: string; favorite: boolean; last_verified_on: string | null; version: number; updated_at: string;
}

export function RecipientDirectory({ onUse }: { onUse: (contact: RecipientContact) => void }) {
  const ui = useUiTranslation();
  const [items, setItems] = useState<RecipientContact[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', organization: '', specialty: '', address: '', phone: '', fax: '', notes: '', requirements: '', favorite: false, lastVerifiedOn: '' });
  const [error, setError] = useState<string | null>(null);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const load = async () => {
    const result = await apiPost<{ items: RecipientContact[] }>('/clinical/letters/contact-list', { includeArchived: true });
    if (result.data) setItems(result.data.items);
  };
  useEffect(() => { if (open) void load(); }, [open]);
  const save = async () => {
    setError(null);
    const result = await apiPost<RecipientContact>('/clinical/letters/contact-save', {
      id: crypto.randomUUID(), expectedVersion: 0, mutationId: crypto.randomUUID(), ...form,
      lastVerifiedOn: form.lastVerifiedOn || null, confirmDuplicate,
    });
    if (result.error) {
      setError(result.error.message);
      if (result.error.message.includes('similar')) setConfirmDuplicate(true);
      return;
    }
    setConfirmDuplicate(false);
    setForm({ name: '', organization: '', specialty: '', address: '', phone: '', fax: '', notes: '', requirements: '', favorite: false, lastVerifiedOn: '' });
    await load();
  };
  return <div className="space-y-2">
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>{ui('Recipients')}</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{ui('Recipients')}</DialogTitle></DialogHeader>
        <div className="space-y-2">
          {items.filter(item => item.status === 'active').map(item => <div key={item.id} className="flex items-start justify-between gap-2 border rounded p-2">
            <div className="text-sm">
              <p className="font-medium">{item.favorite ? '★ ' : ''}{item.name}</p>
              <p>{[item.specialty, item.organization, item.address].filter(Boolean).join(' · ')}</p>
              <p>{item.fax ? item.fax : ui('No fax number on file')}</p>
              {item.requirements && <p>{item.requirements}</p>}
            </div>
            <Button type="button" size="sm" onClick={() => { onUse(item); setOpen(false); }}>{ui('Use this recipient')}</Button>
          </div>)}
          <Label>{ui('Recipient name')}</Label>
          <Input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} />
          <Label>{ui('Organization')}</Label>
          <Input value={form.organization} onChange={event => setForm({ ...form, organization: event.target.value })} />
          <Label>{ui('Specialty')}</Label>
          <Input value={form.specialty} onChange={event => setForm({ ...form, specialty: event.target.value })} />
          <Label>{ui('Address')}</Label>
          <Textarea value={form.address} onChange={event => setForm({ ...form, address: event.target.value })} />
          <Label>{ui('Clinic phone')}</Label>
          <Input value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })} />
          <Label>{ui('Clinic fax')}</Label>
          <Input value={form.fax} onChange={event => setForm({ ...form, fax: event.target.value })} />
          <Label>{ui('Referral requirements')}</Label>
          <Textarea value={form.requirements} onChange={event => setForm({ ...form, requirements: event.target.value })} />
          <Label>{ui('Contact notes')}</Label>
          <Textarea value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} />
          <label className="flex gap-2 items-center"><input type="checkbox" checked={form.favorite} onChange={event => setForm({ ...form, favorite: event.target.checked })} />{ui('Favorite')}</label>
          <Label>{ui('Last verified')}</Label>
          <Input type="date" value={form.lastVerifiedOn} onChange={event => setForm({ ...form, lastVerifiedOn: event.target.value })} />
          {error && <p role="alert">{error}</p>}
          <Button type="button" onClick={() => void save()}>{confirmDuplicate ? ui('Save recipient anyway') : ui('Add recipient')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}

export function LetterheadButton() {
  const ui = useUiTranslation();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ clinicName: '', clinicAddress: '', clinicPhone: '', clinicFax: '', clinicEmail: '', credentials: '', logoImage: '' });
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    void apiPost<{ presentation: { clinicName: string; clinicAddress: string; clinicPhone: string; clinicFax: string; clinicEmail: string; credentials: string; logoImage?: string | null } }>('/clinical/letters/letterhead-load', {}).then(result => {
      const presentation = result.data?.presentation;
      if (!presentation) return;
      setForm({ clinicName: presentation.clinicName, clinicAddress: presentation.clinicAddress, clinicPhone: presentation.clinicPhone, clinicFax: presentation.clinicFax, clinicEmail: presentation.clinicEmail, credentials: presentation.credentials, logoImage: presentation.logoImage ?? '' });
    });
  }, [open]);
  const save = async () => {
    const result = await apiPost('/clinical/letters/letterhead-save', form);
    setMessage(result.error ? result.error.message : ui('Letterhead saved'));
  };
  return <>
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>{ui('Clinic letterhead')}</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{ui('Clinic letterhead')}</DialogTitle></DialogHeader>
        {(['clinicName', 'clinicAddress', 'clinicPhone', 'clinicFax', 'clinicEmail', 'credentials'] as const).map(key => <div key={key} className="space-y-1">
          <Label>{ui(key === 'clinicName' ? 'Clinic name' : key === 'clinicAddress' ? 'Clinic address' : key === 'clinicPhone' ? 'Clinic phone' : key === 'clinicFax' ? 'Clinic fax' : key === 'clinicEmail' ? 'Clinic email' : 'Credentials')}</Label>
          <Input value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} />
        </div>)}
        <Label>{ui('Apply signature image')}</Label>
        <Input type="file" accept="image/png,image/jpeg" aria-label={ui('Apply signature image')} onChange={event => {
          const file = event.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            void apiPost('/clinical/letters/signature-save', { image: String(reader.result ?? '') }).then(result => {
              setMessage(result.error ? result.error.message : ui('Letterhead saved'));
            });
          };
          reader.readAsDataURL(file);
        }} />
        <p className="text-xs text-muted-foreground">{ui('Signature image applied by the clinician. This is not a verified digital signature.')}</p>
        <Label>{ui('Logo')}</Label>
        <Input type="file" accept="image/png,image/jpeg" onChange={event => {
          const file = event.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => setForm(current => ({ ...current, logoImage: String(reader.result ?? '') }));
          reader.readAsDataURL(file);
        }} />
        {message && <p role="status">{message}</p>}
        <Button type="button" onClick={() => void save()}>{ui('Save letterhead')}</Button>
      </DialogContent>
    </Dialog>
  </>;
}

export function EmrLetterCopy({ patientName, title, text, date }: { patientName: string; title: string; text: string; date: string }) {
  const ui = useUiTranslation();
  const { toast } = useToast();
  return <Button type="button" variant="outline" size="sm" onClick={() => void (async () => {
    const profile = profileById(loadPreferredProfileId());
    await navigator.clipboard.writeText(formatChartLetterForEmr(profile, { patientName, title, text, date }));
    toast({ title: ui('Copy for the EMR'), description: ui('Plain text for the clinic EMR. This does not send the letter.') });
  })()}>{ui('Copy for the EMR')}</Button>;
}

export function SignatureChoice({ applied, onChange }: { applied: boolean; onChange: (value: boolean) => void }) {
  const ui = useUiTranslation();
  return <label className="flex items-start gap-2 text-sm">
    <input type="checkbox" checked={applied} onChange={event => onChange(event.target.checked)} />
    <span>{ui('Apply signature image')}. {ui('Signature image applied by the clinician. This is not a verified digital signature.')}</span>
  </label>;
}

export interface ChartDocument { id: string; file_name: string; file_type: string | null; file_size: number | null; uploaded_at: string; file_path?: string; }

export function AttachmentChooser({ documents, selected, onChange }: {
  documents: ChartDocument[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const ui = useUiTranslation();
  const [previewNote, setPreviewNote] = useState<string | null>(null);
  const preview = async (doc: ChartDocument) => {
    const previewable = doc.file_type === 'application/pdf' || doc.file_type?.startsWith('image/');
    if (!previewable || !doc.file_path) { setPreviewNote(ui('This file cannot be previewed here.')); return; }
    const { data } = await supabase.storage.from('patient-documents').createSignedUrl(doc.file_path, 300);
    if (!data?.signedUrl) { setPreviewNote(ui('This file cannot be previewed here.')); return; }
    setPreviewNote(null);
    window.open(data.signedUrl, '_blank', 'noopener');
  };
  const move = (id: string, direction: -1 | 1) => {
    const index = selected.indexOf(id);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= selected.length) return;
    const copy = [...selected];
    const [item] = copy.splice(index, 1);
    copy.splice(next, 0, item);
    onChange(copy);
  };
  return <fieldset className="space-y-2">
    <legend className="text-sm font-medium">{ui('Documents to include')}</legend>
    {!documents.length && <p className="text-sm text-muted-foreground">{ui('No documents on this chart')}</p>}
    {documents.map(doc => <label key={doc.id} className="flex gap-2 items-center text-sm">
      <input type="checkbox" checked={selected.includes(doc.id)} onChange={event => onChange(event.target.checked ? [...selected, doc.id] : selected.filter(id => id !== doc.id))} />
      <span>{doc.file_name}</span>
      <span className="text-muted-foreground">{doc.file_type ?? ''} · {doc.uploaded_at.slice(0, 10)}</span>
      <Button type="button" size="sm" variant="ghost" onClick={() => void preview(doc)}>{ui('Preview document')}</Button>
    </label>)}
    {previewNote && <p className="text-sm">{previewNote}</p>}
    {selected.length > 0 && <ol className="text-sm space-y-1">
      <li className="font-medium">{ui('Included documents')}</li>
      {selected.map(id => {
        const doc = documents.find(item => item.id === id);
        return <li key={id} className="flex gap-2 items-center">
          <span className="flex-1">{doc?.file_name ?? id}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => move(id, -1)}>{ui('Move up')}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => move(id, 1)}>{ui('Move down')}</Button>
        </li>;
      })}
    </ol>}
  </fieldset>;
}
