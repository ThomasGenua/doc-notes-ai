import { useMemo, useState } from 'react';
import { Check, ClipboardCopy, Pill } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { TemplateSection } from '@/lib/noteTemplate';
import {
  draftPrescriptions,
  prescriptionLine,
  type PrescriptionAction,
  type PrescriptionField,
} from '@/lib/prescriptionDrafts';

const ACTION_LABELS: Record<PrescriptionAction, string> = {
  start: 'New prescription',
  continue: 'Continue',
  change: 'Dose or drug change',
  listed: 'As listed in the plan',
};
const FIELD_LABELS: Record<PrescriptionField, string> = {
  directions: 'directions',
  quantity: 'quantity or duration',
  refills: 'refills',
};

/**
 * The prescriptions a signed note's plan writes out, ready to copy into the
 * clinic's prescribing system.
 *
 * Drafted in the browser from the signed text (src/lib/prescriptionDrafts.ts):
 * no model, no drug database, nothing saved or sent. What the plan does not
 * state is named, never filled in. A corrected note drafts nothing, because a
 * correction can change a dose the signed text still shows.
 */
export function PrescriptionDraftsCard({
  noteText,
  sections,
  hasCorrections,
}: {
  noteText: string;
  sections: readonly Pick<TemplateSection, 'heading' | 'role'>[];
  hasCorrections: boolean;
}) {
  const ui = useUiTranslation();
  const { toast } = useToast();
  const drafts = useMemo(() => draftPrescriptions(noteText, sections), [noteText, sections]);
  const [copied, setCopied] = useState<number[]>([]);

  if (drafts.length === 0) return null;

  const copy = async (text: string, indexes: number[]) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      toast({ title: ui('Clipboard unavailable'), description: ui('Select the text in the note and copy it instead.'), variant: 'destructive' });
      return;
    }
    setCopied((previous) => [...new Set([...previous, ...indexes])]);
    toast({
      title: indexes.length === 1 ? ui('Prescription copied') : ui('{count} prescriptions copied', { count: indexes.length }),
      description: ui('Paste into your prescribing system and check every field.'),
    });
  };

  return (
    <Card data-testid="prescription-drafts">
      <CardHeader className="pb-2">
        <CardTitle as="h2" className="text-lg flex items-center gap-2">
          <Pill className="w-5 h-5 text-primary" aria-hidden="true" />
          {ui('Prescriptions in the plan')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {hasCorrections ? (
          <p>{ui('This note has corrections, so no prescriptions are drafted from it. Write them from the corrected note.')}</p>
        ) : (
          <>
            <p className="text-muted-foreground">
              {ui('Drafted word for word from the signed plan. Check each one against the note and complete it in your prescribing system: nothing here checks doses or interactions.')}
            </p>
            <ul className="space-y-3">
              {drafts.map((draft, index) => (
                <li key={`${index}:${draft.source}`} className="rounded border p-3 space-y-1">
                  <p className="text-xs text-muted-foreground">{ui(ACTION_LABELS[draft.action])}</p>
                  <p className="font-medium break-words" translate="no">{prescriptionLine(draft)}</p>
                  {draft.asWritten ? (
                    <p className="text-xs text-muted-foreground">
                      {ui('Copied as written: the sentence holds more than the fields can, such as a second dose step or a maximum dose.')}
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {ui('From the plan:')} <span translate="no">{draft.source}</span>
                    </p>
                  )}
                  {draft.missing.length > 0 && (
                    <p className="text-xs text-amber-800 dark:text-amber-300">
                      {ui('Not stated in the plan: {fields}', { fields: draft.missing.map((field) => ui(FIELD_LABELS[field])).join(', ') })}
                    </p>
                  )}
                  <Button variant="outline" size="sm" className="min-h-11" onClick={() => void copy(prescriptionLine(draft), [index])}>
                    {copied.includes(index) ? <Check className="w-4 h-4 mr-2" /> : <ClipboardCopy className="w-4 h-4 mr-2" />}
                    {ui(copied.includes(index) ? 'Copied' : 'Copy')}
                  </Button>
                </li>
              ))}
            </ul>
            {drafts.length > 1 && (
              <Button
                variant="outline"
                size="sm"
                className="min-h-11"
                onClick={() => void copy(drafts.map(prescriptionLine).join('\n'), drafts.map((_, index) => index))}
              >
                <ClipboardCopy className="w-4 h-4 mr-2" />
                {ui('Copy all')}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
