import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useDemoMode, DEMO_USER } from '@/hooks/useDemoMode';
import { useToast } from '@/hooks/use-toast';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { LANGUAGES, languageLabel } from '@/lib/languages';
import { ScribeConsent } from './ScribeConsent';
import { instructionVersion, canReviewInstructions, instructionNumbersDiffer, extractInstructionTranslation, isInstructionRow,
  printBilingualInstructions, type InstructionRow } from '@/lib/bilingualInstructions';

interface Props { noteId?: string | null; patientId: string; patientName: string; defaultText?: string }

// Changing charts resets the entire form/consent/review state before rendering.
// A response to an old chart can never become the new chart's local review.
export function TranslatedInstructionsButton(props: Props) {
  return <Instructions key={props.patientId + ':' + (props.noteId ?? '')} {...props} />;
}

function Instructions({ noteId, patientId, patientName, defaultText }: Props) {
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const effectiveUser = isDemoMode ? DEMO_USER : user;
  const { toast } = useToast();
  const ui = useUiTranslation();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<InstructionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [sourceText, setSourceText] = useState(defaultText ?? '');
  const [language, setLanguage] = useState('es');
  const [working, setWorking] = useState<string | null>(null);
  const [consented, setConsented] = useState(false);
  const [reviewed, setReviewed] = useState<Record<string, string>>({});
  const mounted = useRef(true);
  const busyRef = useRef(false);
  const loads = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const fetchRows = useCallback(async () => {
    if (!effectiveUser || !patientId) return;
    const request = ++loads.current;
    setLoading(true);
    let query = supabase.from('patient_instructions')
      .select('id,title,source_text,language,translated_text,status,error,released_to_patient,updated_at')
      .eq('patient_id', patientId).order('created_at', { ascending: false });
    if (noteId) query = query.eq('note_id', noteId);
    const { data, error } = await query;
    if (!mounted.current || request !== loads.current) return;
    if (error) toast({ title: ui('Could not load instructions'), description: error.message, variant: 'destructive' });
    const validRows = Array.isArray(data) ? data.filter(isInstructionRow) : [];
    setRows(error ? [] : validRows);
    setReviewed({});
    setLoading(false);
  }, [effectiveUser, patientId, noteId, toast, ui]);

  useEffect(() => { if (open) void fetchRows(); }, [open, fetchRows]);

  // Checked, version-bound writes. A changed/deleted row is not success.
  const updateRow = async (row: InstructionRow, values: Record<string, unknown>) => {
    const { data, error } = await supabase.from('patient_instructions').update(values)
      .eq('id', row.id).eq('patient_id', patientId).eq('updated_at', row.updated_at)
      .select('id').maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error(ui('Instructions changed. Reload and review the current version.'));
  };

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
      let row = existing;
      if (!row) {
        const { data, error } = await supabase.from('patient_instructions').insert({
          physician_id: effectiveUser.id, patient_id: patientId, note_id: noteId ?? null,
          title: 'Instructions — ' + patientName, source_text: sourceText.trim(), language,
          status: 'pending_translation',
        }).select('id,title,source_text,language,translated_text,status,error,released_to_patient,updated_at').single();
        if (error || !isInstructionRow(data)) throw new Error(error?.message ?? ui('Could not save instructions'));
        row = data;
        if (mounted.current) setSourceText(''); // source now exists in a retryable row
      }
      const result = await supabase.functions.invoke('translate-patient-instructions', {
        body: { patientId, sourceText: row.source_text, targetLanguage: row.language, aiConsent: true },
      });
      const translated = extractInstructionTranslation(result.data);
      if (result.error || !translated) {
        await updateRow(row, { status: 'translation_failed', error: ui('Translation failed. The original instructions are saved; retry this row.') });
        throw new Error(result.error?.message ?? ui('No translation was returned.'));
      }
      await updateRow(row, { translated_text: translated, status: 'translated', error: null, released_to_patient: false, released_at: null });
    });
  };

  const release = (row: InstructionRow, value: boolean) => {
    if (value && (!canReviewInstructions(row) || reviewed[row.id] !== instructionVersion(row))) return;
    void action(row.id, () => updateRow(row, {
      released_to_patient: value, released_at: value ? new Date().toISOString() : null,
      status: value ? 'released' : 'translated',
    }));
  };

  const print = (row: InstructionRow) => {
    try {
      printBilingualInstructions(row, patientName, {
        title: ui('Bilingual patient instructions'), original: ui('Original instructions'),
        translated: languageLabel(row.language), review: ui('Reviewed by the clinician before printing.'),
        teachBack: ui('Ask the patient to explain the plan in their own words and clarify questions.'),
      }, reviewed[row.id]);
    } catch (error) {
      toast({ title: ui('Could not print'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  };

  return <>
    <Button variant="outline" className="min-h-11" onClick={() => setOpen(true)}>{ui('Bilingual instructions')}</Button>
    <Dialog open={open} onOpenChange={value => { if (!busyRef.current) { setOpen(value); setReviewed({}); setConsented(false); } }}>
      <DialogContent className="sm:max-w-4xl max-h-[90dvh] overflow-auto">
        <DialogHeader>
          <DialogTitle>{ui('Patient instructions')} — <span translate="no">{patientName}</span></DialogTitle>
          <DialogDescription>{ui('Compare the original and translation before printing or releasing. Nothing is sent to the patient automatically.')}</DialogDescription>
        </DialogHeader>
        {isDemoMode && <p role="status">{ui('Demo only. Translation and release are disabled.')}</p>}
        {loading ? <p role="status">{ui('Loading…')}</p> : <div className="space-y-5">
          {rows.map(row => {
            const ready = canReviewInstructions(row);
            const checked = reviewed[row.id] === instructionVersion(row);
            return <section key={row.id} className="rounded-lg border p-4 space-y-3">
              <h3 className="font-semibold">{languageLabel(row.language)} · {ui(row.released_to_patient ? 'Released' : 'Draft translation')}</h3>
              <div className="grid md:grid-cols-2 gap-5">
                <div><h4 className="text-sm font-medium">{ui('Original instructions')}</h4>
                  <p translate="no" dir="auto" className="whitespace-pre-wrap break-words text-sm">{row.source_text}</p></div>
                <div><h4 className="text-sm font-medium">{ui('Translation')}</h4>
                  {row.translated_text ? <p lang={row.language} translate="no" dir="auto" className="whitespace-pre-wrap break-words text-sm">{row.translated_text}</p>
                    : <p role="status">{ui(row.error ? 'Translation failed. The original instructions are saved; retry this row.' : 'Translation pending…')}</p>}</div>
              </div>
              {ready && <>
                {instructionNumbersDiffer(row.source_text, row.translated_text ?? '') && <p role="alert" className="text-sm text-amber-700">{ui('Numeric expressions differ. Check doses, units and timing; this check cannot establish clinical accuracy.')}</p>}
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={checked} disabled={!!working || isDemoMode}
                  onChange={event => setReviewed(previous => ({ ...previous, [row.id]: event.target.checked ? instructionVersion(row) : '' }))} />
                  {ui('I reviewed both versions, including names, medication doses, units, negation and follow-up timing. I can verify this translation or have obtained qualified language review.')}</label>
              </>}
              <div className="flex flex-wrap gap-2">
                {ready && <Button variant="outline" disabled={!checked || !!working || isDemoMode} onClick={() => print(row)}>{ui('Print bilingual handout')}</Button>}
                {row.released_to_patient
                  ? <Button variant="outline" disabled={!!working || isDemoMode} onClick={() => release(row, false)}>{ui('Remove from patient portal')}</Button>
                  : ready ? <Button disabled={!checked || !!working || isDemoMode} onClick={() => release(row, true)}>{ui('Release to patient portal')}</Button>
                    : <Button variant="outline" disabled={!consented || !!working || isDemoMode} onClick={() => translate(row)}>{ui('Retry translation')}</Button>}
                {!row.released_to_patient && <Button variant="ghost" disabled={!!working || isDemoMode} onClick={() => {
                  void action(row.id, async () => {
                    const result = await supabase.from('patient_instructions').delete().eq('id', row.id).eq('patient_id', patientId)
                      .eq('updated_at', row.updated_at).select('id').maybeSingle();
                    if (result.error || !result.data) throw new Error(result.error?.message ?? ui('Instructions changed. Reload and review the current version.'));
                  });
                }}>{ui('Delete draft')}</Button>}
              </div>
            </section>;
          })}
        </div>}
        {!isDemoMode && <>
          <p className="text-sm">{ui('Translation sends the original instructions to the configured AI service. Obtain consent for this purpose as well as the processing boundary described below.')}</p>
          <ScribeConsent id="handout-ai-consent" patientId={patientId} consented={consented} onConsented={value => setConsented(value)} disabled={!!working} />
          <div className="space-y-3 border-t pt-4">
            <Label htmlFor="instr-source">{ui('Original instructions')}</Label>
            <Textarea id="instr-source" value={sourceText} maxLength={30_000} disabled={!!working} onChange={event => setSourceText(event.target.value)} className="min-h-24" />
            <Label htmlFor="instr-language">{ui('Translate into')}</Label>
            <select id="instr-language" value={language} disabled={!!working} onChange={event => setLanguage(event.target.value)} className="block w-full rounded border bg-background p-2">
              {LANGUAGES.map(option => <option key={option.code} value={option.code}>{languageLabel(option.code)}</option>)}
            </select>
            <Button disabled={!consented || !sourceText.trim() || !!working || loading} onClick={() => translate()}>{ui(working ? 'Working…' : 'Translate instructions')}</Button>
          </div>
        </>}
        <DialogFooter><Button variant="outline" disabled={!!working} onClick={() => { setOpen(false); setReviewed({}); setConsented(false); }}>{ui('Done')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
