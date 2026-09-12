import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiPost } from '@/lib/api/client';
import { LANGUAGES, languageLabel } from '@/lib/languages';
import { previewTerminology, type TerminologyEntry } from '@/lib/terminology';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useToast } from '@/hooks/use-toast';
import { useDemoMode } from '@/hooks/useDemoMode';

export function PersonalDictionary({ disabled = false }: { disabled?: boolean }) {
  const ui = useUiTranslation(); const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [entries, setEntries] = useState<TerminologyEntry[]>([]);
  const [term, setTerm] = useState(''), [preferred, setPreferred] = useState(''), [language, setLanguage] = useState('*');
  const [sample, setSample] = useState('');
  const [editing, setEditing] = useState<TerminologyEntry | null>(null);
  const load = async () => {
    const result = await apiPost<TerminologyEntry[]>('/terminology/list', {});
    if (result.error) throw new Error(result.error.message);
    setEntries(result.data ?? []);
  };
  const act = async (action: () => Promise<void>) => {
    if (busyRef.current || isDemoMode || disabled) return; busyRef.current = true; setBusy(true);
    try { await action(); } catch (error) { toast({ title: ui('Dictionary change failed'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const save = (entry?: TerminologyEntry) => void act(async () => {
    const result = await apiPost('/terminology/save', entry ? { ...entry, expectedVersion: entry.version, enabled: !entry.enabled }
      : { term, preferred, language, enabled: editing?.enabled ?? true, ...(editing ? { id: editing.id, expectedVersion: editing.version } : {}) });
    if (result.error) throw new Error(result.error.message);
    if (!entry) { setTerm(''); setPreferred(''); setEditing(null); }
    await load();
  });
  return <>
    <Button variant="outline" disabled={disabled || isDemoMode} onClick={() => { setOpen(true); void act(load); }}>{ui('Personal dictionary')}</Button>
    <Dialog open={open} onOpenChange={value => { if (!busyRef.current) { setOpen(value); setSample(''); setEditing(null); setTerm(''); setPreferred(''); } }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{ui('Personal dictionary')}</DialogTitle>
          <DialogDescription>{ui('Add terminology preferences explicitly. Do not enter patient details. Nothing is learned from charts. Preferences are hints, never proof of what was said.')}</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor="dictionary-term">{ui('Original term')}</Label><Input id="dictionary-term" value={term} maxLength={80} onChange={e => setTerm(e.target.value)} disabled={busy} /></div>
          <div><Label htmlFor="dictionary-preferred">{ui('Preferred spelling')}</Label><Input id="dictionary-preferred" value={preferred} maxLength={80} onChange={e => setPreferred(e.target.value)} disabled={busy} /></div>
          <div><Label htmlFor="dictionary-language">{ui('Language scope')}</Label><select id="dictionary-language" className="block w-full rounded border bg-background p-2" value={language} onChange={e => setLanguage(e.target.value)} disabled={busy}>
            <option value="*">{ui('All languages')}</option>{LANGUAGES.map(item => <option key={item.code} value={item.code}>{languageLabel(item.code)}</option>)}
          </select></div>
          <Button disabled={busy || !term.trim() || !preferred.trim()} onClick={() => save()}>{ui('Save preference')}</Button>
          {editing && <Button variant="ghost" disabled={busy} onClick={() => { setEditing(null); setTerm(''); setPreferred(''); }}>{ui('Cancel')}</Button>}
        </div>
        <div className="space-y-2">{entries.map(entry => <div key={entry.id} className="flex flex-wrap items-center gap-2 rounded border p-2">
          <span translate="no" className="flex-1 break-words">{entry.term} → {entry.preferred}</span>
          <span>{entry.language === '*' ? ui('All languages') : languageLabel(entry.language)}</span>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setEditing(entry); setTerm(entry.term); setPreferred(entry.preferred); setLanguage(entry.language); }}>{ui('Edit preference')}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => save(entry)}>{ui(entry.enabled ? 'Disable preference' : 'Enable preference')}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(async () => {
            const result = await apiPost('/terminology/undo', { id: entry.id, expectedVersion: entry.version });
            if (result.error) throw new Error(result.error.message); await load();
          })}>{ui('Undo last change')}</Button>
        </div>)}</div>
        <Label htmlFor="dictionary-preview">{ui('Preview with fictional text only')}</Label>
        <Textarea id="dictionary-preview" value={sample} maxLength={2000} onChange={e => setSample(e.target.value)} />
        <p className="text-xs text-muted-foreground">{ui('Preview stays in this browser. Real notes are not rewritten; the AI may ignore hints, so review every output.')}</p>
        <output translate="no" className="whitespace-pre-wrap break-words rounded bg-muted p-3">{previewTerminology(sample, entries, language)}</output>
      </DialogContent>
    </Dialog>
  </>;
}
