import { useEffect, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient, type IntakeKey } from '@/lib/connectedWorkflows';
import { intakeFieldLabel } from '@/lib/intakeFieldLabel';
import { answeredFields, preChartNoteText, preChartState, suggestedTemplate, type PreChartState } from '@/lib/preChart';
import { VISIT_TEMPLATES, visitTemplateLabels, type VisitTemplateId } from '@/lib/visitTemplates';
import { formatUiClinicDayTime } from '@/lib/clinicTime';
import type { Translate } from '@/lib/uiMessages';

export interface PreChartVisit {
  appointmentId: string; patientId: string; patientName: string; scheduledAt: string; appointmentType: string;
  intakeId: string; answers: Partial<Record<IntakeKey, string>>; language: string; hash: string; submittedAt: string;
  corrected: boolean; reviewed: boolean; noteId: string | null; noteStatus: string | null; noteHash: string | null;
}

/**
 * Portal pre-charting: upcoming visits (next 7 days) whose patient sent a
 * pre-visit report through the portal. "Pre-chart" files an unsigned draft
 * for the visit from a visit-type starter, with the ticked answers in
 * Subjective under the patient-reported heading. Starter blanks stay blank,
 * so the draft cannot be signed until the doctor has worked through it.
 */
export function PreChartQueue({ onOpenNote }: { onOpenNote: (noteId: string) => void }) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const client = useWorkflowClient('prechart-queue');
  const [items, setItems] = useState<PreChartVisit[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void client.run<{ items: PreChartVisit[] }>('intake/prechart-queue', {}).then((data) => { if (live && data) setItems(data.items); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!items) return client.error ? <section className="rounded-lg border p-4"><p role="status" className="text-sm text-destructive">{ui('Portal pre-visit reports could not be loaded.')}</p></section> : null;
  if (items.length === 0) return null;

  const stateLabel = (state: PreChartState) => {
    switch (state) {
      case 'ready': return ui('Ready to pre-chart');
      case 'precharted': return ui('Pre-charted');
      case 'corrected': return ui('Patient corrected the report after pre-charting');
      case 'documented': return ui('Visit already has a note');
    }
  };

  return (
    <section aria-label={ui('Portal pre-charting')} className="rounded-lg border p-4 space-y-3">
      <div className="flex items-center gap-2">
        <ClipboardList className="w-4 h-4" />
        <h2 className="font-semibold">{ui('Portal pre-charting')}</h2>
        <Badge variant="secondary">{items.length}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">{ui('Upcoming visits where the patient sent a pre-visit report through the portal. Pre-charting starts an unsigned draft; nothing is signed or confirmed.')}</p>
      <ul className="divide-y">
        {items.map((visit) => {
          const state = preChartState(visit);
          return (
            <li key={visit.appointmentId} className="py-2 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium truncate">{visit.patientName}</p>
                  <p className="text-sm text-muted-foreground">
                    {formatUiClinicDayTime(new Date(visit.scheduledAt), language)} · {stateLabel(state)}
                  </p>
                </div>
                {state === 'ready'
                  ? <Button size="sm" variant={open === visit.appointmentId ? 'secondary' : 'default'} onClick={() => setOpen(open === visit.appointmentId ? null : visit.appointmentId)}>{ui('Pre-chart')}</Button>
                  : <Button size="sm" variant="outline" onClick={() => onOpenNote(visit.noteId!)}>{ui('Open the note')}</Button>}
              </div>
              {state === 'corrected' && <p className="text-xs text-muted-foreground">{ui('Use Load patient intake on the note to add the corrected answers.')}</p>}
              {open === visit.appointmentId && state === 'ready' && (
                <PreChartForm visit={visit} onDone={(noteId) => { setItems(items.map((i) => i.appointmentId === visit.appointmentId ? { ...i, noteId, noteStatus: 'draft', noteHash: i.hash } : i)); setOpen(null); onOpenNote(noteId); }} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The server's refusals, as literal catalog keys; anything else gets a general retry message. */
function preChartError(message: string, ui: Translate): string {
  switch (message) {
    case "The pre-chart must label the patient's answers as patient-reported.": return ui("The pre-chart must label the patient's answers as patient-reported.");
    case "The pre-chart must keep the starter's *** blanks so it cannot be signed untouched.": return ui("The pre-chart must keep the starter's *** blanks so it cannot be signed untouched.");
    case 'The pre-chart does not match the selected patient answers. Reload and try again.': return ui('The pre-chart does not match the selected patient answers. Reload and try again.');
    case 'Upcoming appointment not found. Pre-charting is for visits that have not happened yet.': return ui('Upcoming appointment not found. Pre-charting is for visits that have not happened yet.');
    case 'The patient report was corrected. Reload and review the current answers.': return ui('The patient report was corrected. Reload and review the current answers.');
    default: return ui('The draft note could not be created. Reload and try again.');
  }
}

function PreChartForm({ visit, onDone }: { visit: PreChartVisit; onDone: (noteId: string) => void }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient(`prechart:${visit.appointmentId}:${visit.hash}`);
  const labels = visitTemplateLabels(ui);
  const answered = answeredFields(visit.answers);
  const [templateId, setTemplateId] = useState<VisitTemplateId>(() => suggestedTemplate(visit.appointmentType));
  const [fields, setFields] = useState<IntakeKey[]>(answered);
  const [noteId] = useState(() => crypto.randomUUID());
  const text = preChartNoteText(templateId, { answers: visit.answers, submittedAt: visit.submittedAt, language: visit.language }, fields);

  const create = async () => {
    if (!text) return;
    const result = await client.run<{ noteId: string }>('intake/prechart', {
      id: noteId, patientId: visit.patientId, templateName: labels[templateId].name, notes: text,
      selection: { id: visit.intakeId, appointmentId: visit.appointmentId, hash: visit.hash, fields },
    });
    if (result) onDone(result.noteId);
  };

  return (
    <div className="rounded-lg border border-dashed bg-muted/30 p-3 space-y-3">
      <label className="block text-sm">
        {ui('Visit template')}
        <select className="block mt-1 rounded border bg-background p-2" value={templateId} disabled={client.busy} onChange={(e) => setTemplateId(e.target.value as VisitTemplateId)}>
          {VISIT_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{labels[t.id].name}</option>)}
        </select>
      </label>
      <fieldset className="space-y-2" disabled={client.busy}>
        <legend className="text-sm font-medium">{ui('Patient answers to add to Subjective')}</legend>
        {answered.map((key) => (
          <label key={key} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={fields.includes(key)}
              onChange={(e) => setFields(e.target.checked ? answered.filter((k) => k === key || fields.includes(k)) : fields.filter((k) => k !== key))} />
            <span className="min-w-0 break-words"><span className="font-medium">{intakeFieldLabel(key, ui)}:</span> {visit.answers[key]}</span>
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-muted-foreground">{ui('Answers go into Subjective labelled patient-reported, not confirmed findings. Every *** blank in the template stays blank to fill at the visit, so the draft cannot be signed untouched.')}</p>
      {visit.corrected && <p className="text-xs text-muted-foreground">{ui('These are the patient’s corrected answers.')}</p>}
      {client.error && <p role="alert" className="text-xs text-destructive">{preChartError(client.error, ui)}</p>}
      <Button size="sm" disabled={client.busy || !text} onClick={create}>{ui('Create draft note')}</Button>
    </div>
  );
}
