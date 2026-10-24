import { useEffect, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  fetchAiBoundary,
  recordPatientAiConsent,
  type AiBoundary,
} from '@/lib/api/client';
import { consentKindOf, consentNotice, type ConsentKind } from '@/lib/aiConsent';
import { toast } from 'sonner';
import { useUiTranslation } from '@/hooks/useUiTranslation';

/** An environment variable name: shown as code, never translated. */
const GATEWAY_SETTING = 'AI_GATEWAY_URL';

interface ScribeConsentProps {
  id?: string;
  patientId?: string | null;
  consented: boolean;
  onConsented: (value: boolean, kind: ConsentKind) => void;
  disabled?: boolean;
}

/**
 * The gate in front of recording and drafting.
 *
 * The server refuses transcribe / voice-to-note without `aiConsent` and,
 * when a patient is named, without a timestamp on that row. This is the
 * clinician confirming they obtained it, not a substitute for the patient
 * signing something — the notice says so.
 */
export function ScribeConsent({ id = 'scribe-ai-consent', patientId, consented, onConsented, disabled }: ScribeConsentProps) {
  const ui = useUiTranslation();
  const [boundary, setBoundary] = useState<AiBoundary | null>(null);
  const [boundaryFailed, setBoundaryFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [visualChecked, setVisualChecked] = useState(consented);

  useEffect(() => {
    setVisualChecked(consented);
  }, [consented]);

  useEffect(() => {
    let cancelled = false;
    void fetchAiBoundary().then(({ data, error }) => {
      if (cancelled) return;
      if (data) setBoundary(data);
      setBoundaryFailed(Boolean(error || !data));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const kind = boundary?.consentKind ?? consentKindOf(boundary);
  const notice = boundary?.consentNotice ?? consentNotice(kind);

  const persist = async (next: boolean) => {
    if (!next) {
      // This checkbox confirms the current encounter. Withdrawal of an
      // existing standing consent is a separate, explicit action on the chart.
      setVisualChecked(false);
      onConsented(false, kind);
      return;
    }
    setVisualChecked(true);
    if (!patientId) {
      onConsented(true, kind);
      return;
    }
    if (!boundary) {
      setVisualChecked(false);
      toast.error(ui('Could not load the current AI processing notice'));
      return;
    }

    setSaving(true);
    const { error } = await recordPatientAiConsent(patientId, 'granted', boundary);
    setSaving(false);
    if (error) {
      console.error('scribe consent: could not append patient consent', error);
      toast.error(error.message || ui('Could not record AI processing consent'));
      setVisualChecked(false);
      onConsented(false, kind);
      return;
    }
    onConsented(true, kind);
  };

  // One sentence per language, split around the setting's name so it can be
  // set as code wherever the translation places it.
  const [gatewayBefore, gatewayAfter = ''] = ui(
    'The default AI gateway processes outside Canada. Point {setting} at a Canadian-resident or self-hosted service to change this notice.',
  ).split('{setting}');

  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
      <div className="flex items-start gap-3">
        <Checkbox
          id={id}
          checked={visualChecked}
          disabled={disabled || saving || Boolean(patientId && (!boundary || boundaryFailed))}
          onCheckedChange={(v) => void persist(v === true)}
        />
        <Label htmlFor={id} className="text-sm font-normal leading-snug cursor-pointer">
          {notice}
        </Label>
      </div>
      {boundary?.defaultGateway && (
        <p className="mt-2 text-xs text-muted-foreground pl-7">
          {gatewayBefore}
          <code>{GATEWAY_SETTING}</code>
          {gatewayAfter}
        </p>
      )}
      {boundaryFailed && (
        <p className="mt-2 text-xs text-destructive pl-7">
          {ui('The current processing boundary could not be verified. Consent cannot be recorded.')}
        </p>
      )}
    </div>
  );
}
