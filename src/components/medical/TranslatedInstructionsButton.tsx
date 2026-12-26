import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { apiPost } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { useDemoMode, DEMO_USER } from '@/hooks/useDemoMode';
import { useToast } from '@/hooks/use-toast';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { LANGUAGES, languageLabel } from '@/lib/languages';
import { ScribeConsent } from './ScribeConsent';
import { useInstructionDraft } from '@/hooks/useInstructionDraft';
import { unsavedWork } from '@/lib/unsavedWork';
import { InstructionEditor, InstructionHistory } from './InstructionEditor';
import { WorkbenchDraftImport } from './WorkbenchDraftImport';
import type { WorkbenchEditorSeed } from '@/lib/clinicalWorkbench';
import { instructionVersion, canReviewInstructions, instructionNumbersDiffer, isInstructionRow,
  printBilingualInstructions, type InstructionRow } from '@/lib/bilingualInstructions';

interface Props { noteId?: string | null; patientId: string; patientName: string; defaultText?: string; open?:boolean; onOpenChange?:(value:boolean)=>void;workbenchSeed?:WorkbenchEditorSeed }

// Changing charts resets the entire form/consent/review state before rendering.
// A response to an old chart can never become the new chart's local review.
export function TranslatedInstructionsButton(props: Props) {
  const { user } = useAuth();
  return <Instructions key={(user?.id ?? 'demo') + ':' + props.patientId + ':' + (props.noteId ?? '')} {...props} />;
}

function Instructions({ noteId, patientId, patientName, defaultText, open:controlledOpen, onOpenChange,workbenchSeed }: Props) {
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const effectiveUser = isDemoMode ? DEMO_USER : user;
  const { toast } = useToast();
  const ui = useUiTranslation();
  const [localOpen, setLocalOpen] = useState(false);
  const open=controlledOpen??localOpen;
  const setOpen=(value:boolean)=>{setLocalOpen(value);onOpenChange?.(value);};
  const [rows, setRows] = useState<InstructionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const draft = useInstructionDraft(patientId, noteId, open && !isDemoMode && !!user, defaultText);
  const { sourceText, targetLanguage: language } = draft;
  const [editing, setEditing] = useState<InstructionRow | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [consented, setConsented] = useState(false);
  const [reviewed, setReviewed] = useState<Record<string, string>>({});
  const mounted = useRef(true);
  const busyRef = useRef(false);
  const loads = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const fetchRows = useCallback(async (silent = false) => {
    if (isDemoMode) { setRows([]); setLoading(false); return; }
    if (!effectiveUser || !patientId) return;
    const request = ++loads.current;
    if (!silent) setLoading(true);
    const { data, error } = await apiPost<InstructionRow[]>('/instructions/list', { patientId, noteId });
    if (!mounted.current || request !== loads.current) return;
    if (error) toast({ title: ui('Could not load instructions'), description: error.message, variant: 'destructive' });
    const validRows = Array.isArray(data) ? data.filter(isInstructionRow) : [];
    // Keep a queued job visible through transient list failures so polling can
    // recover. A different row finishing must not erase review of unchanged text.
    if (!error) {
      setRows(validRows);
      setReviewed(previous => Object.fromEntries(validRows.filter(row => previous[row.id] === instructionVersion(row)).map(row => [row.id, previous[row.id]])));
    }
    setLoading(false);
  }, [effectiveUser, isDemoMode, patientId, noteId, toast, ui]);

  useEffect(() => { if (open) void fetchRows(); }, [open, fetchRows]);

  const mutate = async (operation: string, row: InstructionRow, extra: Record<string, unknown> = {}) => {
    const { error } = await apiPost('/instructions/' + operation, { id: row.id, contentHash: row.content_hash, ...extra });
    if (error) throw new Error(error.message);
  };

  useEffect(() => {
    if (!open || !rows.some(row => row.job_status === 'queued' || row.job_status === 'running')) return;
    const timer = setInterval(() => { if (!busyRef.current) void fetchRows(true); }, 3000);
    return () => clearInterval(timer);
  }, [open, rows, fetchRows]);

  const action = async (id: string, work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true; setWorking(id);
    try { await work(); }
    catch (error) {
      if (mounted.current) toast({ title: ui('Action not confirmed'), description: error instanceof Error ? error.message : ui('Please retry.'), variant: 'destructive' });
    } finally {
      busyRef.current = false;
      if (mounted.current) { setWorking(null); await fetchRows(); }
    }
  };

  const translate = (existing?: InstructionRow) => {
    if (!effectiveUser || !consented || isDemoMode || (!existing && !sourceText.trim())) return;
    if (existing?.released_to_patient) return;
    void action(existing?.id ?? 'new', async () => {
      if (existing) return mutate('retry', existing, { aiConsent: true });
      const saved = await draft.save();
      if (!saved) throw new Error(ui('Save the draft before translation'));
      const { error } = await apiPost('/instructions/enqueue', {
        patientId, noteId, sourceText: saved.source_text, targetLanguage: saved.language,
        aiConsent: true, idempotencyKey: saved.request_key, draftId: saved.id, draftVersion: saved.version,
      });
      if (error) throw new Error(error.message);
      if (mounted.current) await draft.load();
    });
  };

  const requireReview = async (row: InstructionRow) => {
    if (!canReviewInstructions(row) || reviewed[row.id] !== instructionVersion(row)) throw new Error(ui('Review this version before printing'));
    await mutate('review', row, { attested: true });
  };
  const release = (row: InstructionRow, value: boolean) => {
    void action(row.id, async () => {
      if (value) await requireReview(row);
      await mutate(value ? 'release' : 'unrelease', row);
    });
  };
  const print = (row: InstructionRow) => {
    void action(row.id, async () => {
      await requireReview(row);
      await mutate('print', row); // rechecks current server version immediately before opening print
      if (!mounted.current) return;
      printBilingualInstructions(row, patientName, {
        title: ui('Bilingual patient instructions'), original: ui('Original instructions'),
        translated: languageLabel(row.language), review: ui('Reviewed by the clinician before printing.'),
        teachBack: ui('Ask the patient to explain the plan in their own words and clarify questions.'),
      }, reviewed[row.id]);
    });
  };

  const close = async () => {
    if (busyRef.current || editing) return;
    if (!await unsavedWork.request(() => {})) return;
    setOpen(false); setReviewed({}); setConsented(false);
  };
  return <>
    <Button variant="outline" className="min-h-11" onClick={() => setOpen(true)}>{ui('Bilingual instructions')}</Button>
    <Dialog open={open} onOpenChange={value => { if (value) setOpen(true); else void close(); }}>
      <DialogContent className="sm:max-w-4xl max-h-[90dvh] overflow-auto">
        <DialogHeader>
          <DialogTitle>{ui('Patient instructions')} — <span translate="no">{patientName}</span></DialogTitle>
          <DialogDescription>{ui('Compare the original and translation before printing or releasing. Nothing is sent to the patient automatically.')}</DialogDescription>
        </DialogHeader>
        {isDemoMode && <p role="status">{ui('Demo only. Translation and release are disabled.')}</p>}
        <p className="text-xs text-muted-foreground">{ui('Release is an internal record only. Patient portal delivery is not enabled; withdrawing release cannot recall a printed handout.')}</p>
        {loading && !rows.length ? <p role="status">{ui('Loading…')}</p> : <div className="space-y-5">
          {rows.map(row => {
            const ready = canReviewInstructions(row);
            const pending = row.job_status === 'queued' || row.job_status === 'running';
            const checked = reviewed[row.id] === instructionVersion(row);
            return <section key={row.id} className="rounded-lg border p-4 space-y-3">
              <h3 className="font-semibold">{languageLabel(row.language)} · {ui(row.released_to_patient ? 'Released' : 'Draft translation')}</h3>
              {row.job_status && <p role="status" className="text-xs text-muted-foreground">{ui({ queued: 'Translation queued', running: 'Translation running', failed: 'Translation failed — retry available', completed: 'Translation complete' }[row.job_status])}</p>}
              {row.reviewed_at && <p className="text-xs text-muted-foreground">{ui('Review recorded on the server')}</p>}
              <div className="grid md:grid-cols-2 gap-5">
                <div><h4 className="text-sm font-medium">{ui('Original instructions')}</h4>
                  <p translate="no" dir="auto" className="whitespace-pre-wrap break-words text-sm">{row.source_text}</p></div>
                <div><h4 className="text-sm font-medium">{ui('Translation')}</h4>
                  {row.translated_text ? <p lang={row.language} translate="no" dir="auto" className="whitespace-pre-wrap break-words text-sm">{row.translated_text}</p>
                    : <p role="status">{ui(row.error || row.job_status === 'failed' ? 'Translation failed. The original instructions are saved; retry this row.' : 'Translation pending…')}</p>}</div>
              </div>
              {ready && <>
                {instructionNumbersDiffer(row.source_text, row.translated_text ?? '') && <p role="alert" className="text-sm text-amber-700">{ui('Numeric expressions differ. Check doses, units and timing; this check cannot establish clinical accuracy.')}</p>}
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={checked} disabled={!!working || isDemoMode}
                  onChange={event => setReviewed(previous => ({ ...previous, [row.id]: event.target.checked ? instructionVersion(row) : '' }))} />
                  {ui('I reviewed both versions, including names, medication doses, units, negation and follow-up timing. I can verify this translation or have obtained qualified language review.')}</label>
              </>}
              <div className="flex flex-wrap gap-2">
                {ready && <Button variant="outline" disabled={!checked || !!working || !!editing || isDemoMode} onClick={() => print(row)}>{ui('Print bilingual handout')}</Button>}
                {row.released_to_patient
                  ? <Button variant="outline" disabled={!!working || isDemoMode} onClick={() => release(row, false)}>{ui('Withdraw release')}</Button>
                  : ready ? <Button disabled={!checked || !!working || !!editing || isDemoMode} onClick={() => release(row, true)}>{ui('Mark handout released')}</Button>
                    : <Button variant="outline" disabled={pending || !consented || !!working || isDemoMode} onClick={() => translate(row)}>{ui('Retry translation')}</Button>}
                {!row.released_to_patient && <Button variant="ghost" disabled={pending || !!working || !!editing || isDemoMode} onClick={() => void action(row.id, () => mutate('delete', row))}>{ui('Delete draft')}</Button>}
                <Button variant="outline" disabled={row.released_to_patient || pending || !!working || !!editing || isDemoMode} onClick={() => { setEditing({ ...row }); setReviewed({}); }}>{ui('Edit handout')}</Button>
              </div>
              {editing?.id === row.id && <InstructionEditor row={editing} onCancel={() => setEditing(null)} onSaved={async () => { setEditing(null); setReviewed({}); await fetchRows(); }} />}
              {!isDemoMode && <InstructionHistory id={row.id} revision={row.content_hash} />}
            </section>;
          })}
        </div>}
        {!isDemoMode && <>
          <p className="text-sm">{ui('Translation sends the original instructions to the configured AI service. Obtain consent for this purpose as well as the processing boundary described below.')}</p>
          <ScribeConsent id="handout-ai-consent" patientId={patientId} consented={consented} onConsented={value => setConsented(value)} disabled={!!working} />
          <div className="space-y-3 border-t pt-4">
            {workbenchSeed&&<WorkbenchDraftImport seed={workbenchSeed} patientId={patientId} empty={!sourceText.trim()} busy={!draft.ready||!!working||draft.status==='saving'||draft.status==='conflict'} onApply={text=>draft.update({sourceText:text})}/>}
            <Label htmlFor="instr-source">{ui('Original instructions')}</Label>
            <Textarea id="instr-source" value={sourceText} maxLength={30_000} disabled={!!working || !draft.ready} onChange={event => draft.update({ sourceText: event.target.value })} className="min-h-24" />
            <Label htmlFor="instr-language">{ui('Translate into')}</Label>
            <select id="instr-language" value={language} disabled={!!working || !draft.ready} onChange={event => draft.update({ targetLanguage: event.target.value })} className="block w-full rounded border bg-background p-2">
              {LANGUAGES.map(option => <option key={option.code} value={option.code}>{languageLabel(option.code)}</option>)}
            </select>
            <p className="text-xs">{ui('Unfinished text is saved to this chart on the server. Only acknowledged saves can be recovered; nothing is stored in browser storage.')}</p>
            <p role="status" className="text-sm">{ui({ loading: 'Loading saved draft…', idle: 'No saved draft', unsaved: 'Unsaved changes', saving: 'Saving draft…', saved: 'Draft saved on server', failed: 'Draft save not confirmed', conflict: 'Draft changed in another tab' }[draft.status])}</p>
            {draft.error && <p role="alert" className="text-sm">{ui(draft.error)}</p>}
            <div className="flex flex-wrap gap-2">
              <Button disabled={!consented || !sourceText.trim() || !!working || loading || !draft.ready || draft.status === 'conflict'} onClick={() => translate()}>{ui(working ? 'Working…' : 'Translate instructions')}</Button>
              <Button variant="outline" disabled={!draft.ready || !!working || draft.status === 'saving' || draft.status === 'conflict'} onClick={() => void draft.save().catch(() => undefined)}>{ui('Save unfinished draft')}</Button>
              <Button variant="outline" disabled={!!working || draft.status === 'saving'} onClick={() => { if (!draft.dirty || window.confirm(ui('Discard this tab’s unsaved text and load the saved draft?'))) void draft.load(); }}>{ui('Reload saved draft')}</Button>
              <Button variant="ghost" disabled={!draft.ready || !!working || draft.status === 'saving'} onClick={() => { if (window.confirm(ui('Discard this unfinished draft?'))) void action('discard', () => draft.discard()); }}>{ui('Discard unfinished draft')}</Button>
            </div>
          </div>
        </>}
        <DialogFooter><Button variant="outline" disabled={!!working || !!editing} onClick={() => void close()}>{ui('Done')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
