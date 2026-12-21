import { useEffect,useRef, useState } from 'react';
import { VisitCourseReview } from './VisitCourseReview';
import {VisitScanReview} from './VisitScanReview';
import { ClipboardList, FilePlus2, FileUp, History, Mic, NotebookPen, Trash2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { supabase } from '@/integrations/supabase/client';
import type { ScribeCaptureMode, VisitContextData, VisitContextSource } from '@/lib/scribeWorkspace';
import { extractPdfExcerpt, MAX_EXCERPT_CHARS } from '@/lib/visitContextPdf';

const MAX_SCRATCHPAD_CHARS = 12_000;
const MAX_SOURCES = 10;
const MAX_LABEL_CHARS = 160;
const MAX_PDF_BYTES = 25 * 1024 * 1024;

/** One line, no control characters, bounded — the file name becomes a source label. */
function pdfSourceLabel(name: string): string {
  return name
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LABEL_CHARS);
}

interface VisitContextPaneProps {
  patientId: string | null;
  captureMode: ScribeCaptureMode;
  onCaptureModeChange: (mode: ScribeCaptureMode) => void;
  context: VisitContextData;
  onContextChange: (next: VisitContextData) => void;
  disabled?: boolean;
}

// Keep unfinished uploads and late chart reads scoped to a single chart opening.
export function VisitContextPane(props: VisitContextPaneProps) {
  return <ChartContextPane key={props.patientId ?? 'unassigned'} {...props} />;
}

function ChartContextPane({
  patientId,
  captureMode,
  onCaptureModeChange,
  context,
  onContextChange,
  disabled = false,
}: VisitContextPaneProps) {
  const ui = useUiTranslation();
  const [loadingLabs, setLoadingLabs] = useState(false);
  const [loadingPriorVisit, setLoadingPriorVisit] = useState(false);
  const [loadingChartSummary, setLoadingChartSummary] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [manualLabel, setManualLabel] = useState('');
  const [manualExcerpt, setManualExcerpt] = useState('');
  const [extractingPdf, setExtractingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const [scan,setScan]=useState<File|null>(null);
  const current=useRef({patientId,context,disabled,onContextChange});
  current.current={patientId,context,disabled,onContextChange};
  const alive=useRef(false);useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);

  const addSource = (source: VisitContextSource) => {
    const last=current.current;
    if (!alive.current||last.disabled||last.patientId!==patientId||last.context.sources.length >= MAX_SOURCES) return false;
    if (last.context.sources.some((s) => s.label === source.label && s.excerpt === source.excerpt)) return false;
    last.onContextChange({ ...last.context, sources: [...last.context.sources, source] });return true;
  };

  const removeSource = (index: number) => {
    onContextChange({
      ...context,
      sources: context.sources.filter((_, i) => i !== index),
    });
  };

  const importRecentLabs = async () => {
    if (!patientId || loadingLabs || disabled) return;
    setLoadingLabs(true);
    setLoadError(null);
    const { data, error } = await supabase
      .from('lab_results')
      .select('test_name, value, unit, reference_range, is_abnormal, test_date')
      .eq('patient_id', patientId)
      .order('test_date', { ascending: false })
      .limit(8);
    if (!alive.current || current.current.patientId !== patientId) return;
    setLoadingLabs(false);
    if (error) {
      setLoadError(ui('Recent labs could not be loaded for visit context.'));
      return;
    }
    if (!data?.length) {
      setLoadError(ui('No recent lab results are recorded on this chart.'));
      return;
    }
    const lines = data.map((row) => {
      const value = `${row.value ?? '—'}${row.unit ? ` ${row.unit}` : ''}`;
      const range = row.reference_range ? ` (ref ${row.reference_range})` : '';
      const flag = row.is_abnormal ? ' [ABNORMAL]' : '';
      const date = row.test_date ? ` · ${row.test_date}` : '';
      return `${row.test_name}: ${value}${range}${flag}${date}`;
    });
    addSource({
      label: `Recent chart labs (${data.length})`,
      kind: 'lab',
      excerpt: lines.join('\n').slice(0, MAX_EXCERPT_CHARS),
    });
  };

  const importLastSignedVisit = async () => {
    if (!patientId || loadingPriorVisit || disabled) return;
    const requestedPatient = patientId;
    setLoadingPriorVisit(true);
    setLoadError(null);
    const { data, error } = await supabase
      .from('patient_notes')
      .select('created_at, chief_complaint, notes, template_name')
      .eq('patient_id', requestedPatient)
      .not('signed_at', 'is', null)
      .order('signed_at', { ascending: false })
      .limit(1);
    if (!alive.current || current.current.patientId !== requestedPatient) return;
    setLoadingPriorVisit(false);
    if (error) {
      setLoadError(ui('Prior signed visit could not be loaded for visit context.'));
      return;
    }
    const latest = data?.[0];
    if (!latest || !latest.notes?.trim()) {
      setLoadError(ui('No prior signed visit is recorded on this chart.'));
      return;
    }
    const dateStamp = latest.created_at ? String(latest.created_at).slice(0, 10) : 'undated';
    const header = [
      latest.template_name ? `Template: ${latest.template_name}` : '',
      latest.chief_complaint ? `Chief complaint: ${latest.chief_complaint}` : '',
    ].filter(Boolean).join(' · ');
    const body = header ? `${header}\n${latest.notes.trim()}` : latest.notes.trim();
    addSource({
      label: `Prior signed visit (${dateStamp})`,
      kind: 'note',
      excerpt: body.slice(0, MAX_EXCERPT_CHARS),
    });
  };

  const importChartSummary = async () => {
    if (!patientId || loadingChartSummary || disabled) return;
    const requestedPatient = patientId;
    setLoadingChartSummary(true);
    setLoadError(null);
    const [patientRes, problemsRes] = await Promise.all([
      supabase
        .from('patients')
        .select('allergies, current_medications')
        .eq('id', requestedPatient)
        .maybeSingle(),
      supabase
        .from('patient_problems')
        .select('problem_name')
        .eq('patient_id', requestedPatient)
        .eq('status', 'active')
        .is('resolution_date', null)
        .order('updated_at', { ascending: false })
        .limit(20),
    ]);
    if (!alive.current || current.current.patientId !== requestedPatient) return;
    setLoadingChartSummary(false);
    if (patientRes.error || problemsRes.error) {
      setLoadError(ui('Chart medications and problems could not be loaded for visit context.'));
      return;
    }
    const allergies = (patientRes.data?.allergies ?? []).map((s) => String(s).trim()).filter(Boolean);
    const meds = (patientRes.data?.current_medications ?? []).map((s) => String(s).trim()).filter(Boolean);
    const problems = (problemsRes.data ?? []).map((r) => String(r.problem_name ?? '').trim()).filter(Boolean);
    const lines: string[] = [];
    if (allergies.length) lines.push(`Allergies: ${allergies.join(', ')}`);
    if (meds.length) lines.push(`Active medications: ${meds.join(', ')}`);
    if (problems.length) lines.push(`Active problems: ${problems.join(', ')}`);
    if (!lines.length) {
      setLoadError(ui('No allergies, active medications or active problems are recorded on this chart.'));
      return;
    }
    addSource({
      label: 'Chart summary (meds, allergies & active problems)',
      kind: 'other',
      excerpt: lines.join('\n').slice(0, MAX_EXCERPT_CHARS),
    });
  };

  const attachManualExcerpt = () => {
    const label = manualLabel.trim();
    const excerpt = manualExcerpt.trim();
    if (!label || !excerpt || context.sources.length >= MAX_SOURCES) return;
    addSource({ label: label.slice(0, MAX_LABEL_CHARS), kind: 'document', excerpt: excerpt.slice(0, MAX_EXCERPT_CHARS) });
    setManualLabel('');
    setManualExcerpt('');
  };

  const contextFullMessage = () =>
    ui('Visit context is full ({count} sources). Remove one before adding a PDF.', { count: MAX_SOURCES });

  const openPdfPicker = () => {
    setPdfError(null);
    setPdfNotice(null);
    if (context.sources.length >= MAX_SOURCES) {
      setPdfError(contextFullMessage());
      return;
    }
    pdfInput.current?.click();
  };

  /** Reads the PDF in this browser; nothing is uploaded and no text leaves the machine. */
  const importPdfFile = async (file: File) => {
    setPdfError(null);
    setPdfNotice(null);
    if (disabled || extractingPdf) return;
    if (context.sources.length >= MAX_SOURCES) {
      setPdfError(contextFullMessage());
      return;
    }
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
      setPdfError(ui('Only PDF files can be added to visit context.'));
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setPdfError(ui('That PDF is larger than 25 MB. Choose a smaller file.'));
      return;
    }
    setExtractingPdf(true);
    try {
      const excerpt = await extractPdfExcerpt(new Uint8Array(await file.arrayBuffer()));
      if (excerpt.scanned) {
        if(alive.current&&current.current.patientId===patientId&&!current.current.disabled)setScan(file);
        setPdfNotice(ui('This PDF has no selectable text, so nothing was attached. It may be a scan.'));
        return;
      }
      addSource({ label: pdfSourceLabel(file.name) || 'PDF', kind: 'document', excerpt: excerpt.text });
      if (excerpt.truncated) {
        setPdfNotice(
          ui('The PDF was longer than the visit context limit; the first {count} characters were attached.', {
            count: excerpt.text.length,
          }),
        );
      }
    } catch {
      // Corrupt, encrypted or otherwise unreadable: one plain sentence, never
      // the parser's message or a stack trace.
      setPdfError(ui('That PDF could not be read. It may be damaged or password-protected.'));
    } finally {
      setExtractingPdf(false);
    }
  };

  const hasContext = Boolean(context.scratchpad.trim()) || context.sources.length > 0;

  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{ui('Capture style')}</span>
        <div className="flex flex-wrap gap-2" role="group" aria-label={ui('Capture style')}>
          <Button
            type="button"
            size="sm"
            variant={captureMode === 'ambient' ? 'default' : 'outline'}
            aria-pressed={captureMode === 'ambient'}
            disabled={disabled}
            className="gap-1.5"
            onClick={() => onCaptureModeChange('ambient')}
          >
            <Users className="h-3.5 w-3.5" />
            {ui('Ambient conversation')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={captureMode === 'dictate' ? 'default' : 'outline'}
            aria-pressed={captureMode === 'dictate'}
            disabled={disabled}
            className="gap-1.5"
            onClick={() => onCaptureModeChange('dictate')}
          >
            <Mic className="h-3.5 w-3.5" />
            {ui('Clinician dictation')}
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {ui(
          captureMode === 'dictate'
            ? 'Direct single-speaker clinician dictation: spoken findings and impressions stay attributed to the clinician.'
            : 'Ambient visit: listens to a multi-speaker consultation and separates reported history from clinician findings.',
        )}
      </p>

      <details className="rounded-md border border-border bg-background p-3 space-y-3">
        <summary className="cursor-pointer flex items-center justify-between gap-2 text-sm font-medium">
          <span className="inline-flex items-center gap-1.5">
            <NotebookPen className="h-4 w-4 text-primary" />
            {ui('Visit context (scratchpad and prior excerpts)')}
          </span>
          {hasContext && (
            <Badge variant="secondary">
              {ui('Context attached')}
            </Badge>
          )}
        </summary>
        <p className="text-xs text-muted-foreground pt-2">
          {ui('Add triage notes, pasted labs, or typed exam notes as background for this visit. Context is sent with the transcript and checked as chart background; nothing here is claimed as examined today unless stated.')}
        </p>

        <div className="space-y-1.5">
          <Label htmlFor="visit-context-scratchpad">{ui('Pre-visit / in-visit scratchpad')}</Label>
          <Textarea
            id="visit-context-scratchpad"
            rows={3}
            maxLength={MAX_SCRATCHPAD_CHARS}
            disabled={disabled}
            value={context.scratchpad}
            onChange={(e) => onContextChange({ ...context, scratchpad: e.target.value })}
            placeholder={ui('Triage notes, home blood pressures, physical exam bullet points, or referral context…')}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !patientId || loadingLabs || context.sources.length >= MAX_SOURCES}
            onClick={() => void importRecentLabs()}
            className="gap-1.5"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            {ui(loadingLabs ? 'Loading recent labs…' : 'Attach recent chart labs')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !patientId || loadingPriorVisit || context.sources.length >= MAX_SOURCES}
            onClick={() => void importLastSignedVisit()}
            className="gap-1.5"
          >
            <History className="h-3.5 w-3.5" />
            {ui(loadingPriorVisit ? 'Loading prior visit…' : 'Attach last signed visit')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !patientId || loadingChartSummary || context.sources.length >= MAX_SOURCES}
            onClick={() => void importChartSummary()}
            className="gap-1.5"
          >
            <ClipboardList className="h-3.5 w-3.5" />
            {ui(loadingChartSummary ? 'Loading chart summary…' : 'Attach active meds & problems')}
          </Button>
          {loadError && <span role="alert" className="text-xs text-destructive">{loadError}</span>}
        </div>

        {patientId && !disabled && <VisitCourseReview patientId={patientId} />}
        <div
          data-testid="visit-context-pdf-drop"
          className="space-y-2 rounded-md border border-dashed border-border bg-background p-3"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const file = e.dataTransfer.files?.[0];
            if (file) void importPdfFile(file);
          }}
        >
          <p className="text-xs text-muted-foreground">
            {ui('Drop a prior consult, imaging or lab PDF here, or use Choose PDF. The file is read in this browser and is not uploaded.')}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || extractingPdf}
              onClick={openPdfPicker}
              className="gap-1.5"
            >
              <FileUp className="h-3.5 w-3.5" />
              {ui('Choose PDF')}
            </Button>
            <input
              ref={pdfInput}
              id="visit-context-pdf-input"
              type="file"
              accept="application/pdf,.pdf"
              className="sr-only"
              disabled={disabled || extractingPdf}
              aria-label={ui('Choose PDF')}
              onChange={(e) => {
                const file = e.target.files?.[0];
                // Reset so picking the same file again fires another change.
                e.target.value = '';
                if (file) void importPdfFile(file);
              }}
            />
            {extractingPdf && (
              <span role="status" className="text-xs text-muted-foreground">
                {ui('Reading PDF in this browser…')}
              </span>
            )}
          </div>
          {pdfError && <p role="alert" className="text-xs text-destructive">{pdfError}</p>}
          {pdfNotice && <p role="status" className="text-xs text-muted-foreground">{pdfNotice}</p>}
        </div>
        {patientId&&<VisitScanReview key={patientId+':'+(scan?.name??'')+':'+(scan?.lastModified??'')} patientId={patientId} candidate={scan} disabled={disabled||context.sources.length>=MAX_SOURCES} onAttach={addSource} onClearCandidate={()=>setScan(null)}/>}

        <div className="grid gap-2 sm:grid-cols-2">
          <input
            type="text"
            className="rounded border bg-background px-2.5 py-1.5 text-sm"
            maxLength={160}
            disabled={disabled || context.sources.length >= MAX_SOURCES}
            value={manualLabel}
            onChange={(e) => setManualLabel(e.target.value)}
            placeholder={ui('Excerpt label (e.g. Cardiology consult PDF)')}
            aria-label={ui('Excerpt label')}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !manualLabel.trim() || !manualExcerpt.trim() || context.sources.length >= MAX_SOURCES}
            onClick={attachManualExcerpt}
          >
            {ui('Attach excerpt to context')}
          </Button>
          <Textarea
            className="sm:col-span-2"
            rows={2}
            maxLength={MAX_EXCERPT_CHARS}
            disabled={disabled || context.sources.length >= MAX_SOURCES}
            value={manualExcerpt}
            onChange={(e) => setManualExcerpt(e.target.value)}
            placeholder={ui('Paste relevant prior consult, imaging or lab excerpt for this visit…')}
            aria-label={ui('Context excerpt')}
          />
        </div>

        {context.sources.length > 0 && (
          <ul className="space-y-1.5">
            {context.sources.map((src, index) => (
              <li key={`${src.label}-${index}`} className="flex items-start justify-between gap-2 rounded border bg-muted/40 p-2 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium" translate="no">[{src.kind.toUpperCase()}] {src.label}</p>
                  <p className="whitespace-pre-wrap text-muted-foreground line-clamp-3" translate="no">{src.excerpt}</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => removeSource(index)}
                  aria-label={ui('Remove context source')}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </details>
    </div>
  );
}
