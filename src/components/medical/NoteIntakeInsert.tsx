import { useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { intakeKeys, useWorkflowClient, type IntakeKey } from '@/lib/connectedWorkflows';
import type { Translate } from '@/lib/uiMessages';
import { patientReportedBlock } from '@/lib/intakeNote';

/** Literal catalog keys, so the translation check can see every label. */
const fieldLabel = (key: IntakeKey, ui: Translate) => {
  switch (key) {
    case 'concerns': return ui('Main concerns');
    case 'timeline': return ui('When symptoms started and how they changed');
    case 'medications': return ui('Medicines you report taking');
    case 'allergies': return ui('Allergies you report');
    case 'changes': return ui('Other changes since your last visit');
    case 'questions': return ui('Questions for your clinician');
  }
};

interface Intake { id: string; answers: Partial<Record<IntakeKey, string>>; language: string; created_at: string; reviewed_at?: string | null }

/**
 * On a typed note linked to a visit: load the patient's pre-visit answers for
 * that visit and add the chosen ones to Subjective, labelled patient-reported.
 * Nothing is added until the doctor presses the button.
 */
export function NoteIntakeInsert({ patientId, appointmentId, onInsert }: { patientId: string; appointmentId: string; onInsert: (block: string) => void }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient(`${patientId}:${appointmentId}:insert`);
  const [intake, setIntake] = useState<Intake | null | undefined>(undefined);
  const [fields, setFields] = useState<IntakeKey[]>([]);

  const load = async () => {
    const page = await client.run<{ items: Intake[] }>('intake/list', { patientId, appointmentId });
    if (!page) return;
    const latest = page.items[0] ?? null;
    setIntake(latest);
    setFields(latest ? intakeKeys.filter((k) => latest.answers[k]?.trim()) : []);
  };

  const answered = intake ? intakeKeys.filter((k) => intake.answers[k]?.trim()) : [];
  return (
    <section className="rounded-lg border border-dashed bg-muted/30 p-3 space-y-2" aria-label={ui('Patient intake for this visit')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{ui('Add the patient’s pre-visit answers to Subjective. They are labelled patient-reported, not confirmed findings.')}</p>
        {intake === undefined && (
          <Button type="button" size="sm" variant="outline" className="h-8" disabled={client.busy} onClick={load}>
            <ClipboardList className="w-3.5 h-3.5 mr-1" />{ui('Load patient intake')}
          </Button>
        )}
      </div>
      {client.error && <p role="alert" className="text-xs text-destructive">{ui('The patient intake could not be loaded. Try again.')}</p>}
      {intake === null && <p className="text-xs">{ui('No intake was submitted for this visit.')}</p>}
      {intake && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {ui(intake.reviewed_at ? 'Current report reviewed' : 'Current report needs review')}
          </p>
          {answered.map((key) => (
            <label key={key} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={fields.includes(key)}
                onChange={(e) => setFields(e.target.checked ? [...fields, key] : fields.filter((k) => k !== key))} />
              <span className="min-w-0 break-words"><span className="font-medium">{fieldLabel(key, ui)}:</span> {intake.answers[key]}</span>
            </label>
          ))}
          <Button type="button" size="sm" className="h-8" disabled={!fields.length}
            onClick={() => onInsert(patientReportedBlock({ answers: intake.answers, submittedAt: intake.created_at, language: intake.language }, fields))}>
            {ui('Add to Subjective')}
          </Button>
        </div>
      )}
    </section>
  );
}
