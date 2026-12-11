import { useEffect, useId, useRef, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  fetchAiBoundary,
  recordPatientAiConsent,
  type AiBoundary,
} from '@/lib/api/client';
import { consentKindOf, consentNotice, type ConsentKind, type ConsentPurpose } from '@/lib/aiConsent';
import { toast } from 'sonner';

interface ScribeConsentProps {
  patientId?: string | null;
  consented: boolean;
  onConsented: (value: boolean, kind: ConsentKind, noticeVersion: string, confirmedAt?: string) => void;
  disabled?: boolean;
  purpose?: ConsentPurpose;
}

/**
 * The gate in front of recording and drafting.
 *
 * The server refuses transcribe / voice-to-note without `aiConsent` and,
 * when a patient is named, without a timestamp on that row. This is the
 * clinician confirming they obtained it, not a substitute for the patient
 * signing something — the notice says so.
 */
export function ScribeConsent({ patientId, consented, onConsented, disabled, purpose = 'recording' }: ScribeConsentProps) {
  const checkboxId = useId();
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const [boundary, setBoundary] = useState<AiBoundary | null>(null);
  const [boundaryFailed, setBoundaryFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [visualChecked, setVisualChecked] = useState(consented);

  useEffect(() => {
    setVisualChecked(consented);
  }, [consented]);

  useEffect(() => {
    let cancelled = false;
    void fetchAiBoundary(purpose).then(({ data, error }) => {
      if (cancelled) return;
      if (data) setBoundary(data);
      setBoundaryFailed(Boolean(error || !data));
    });
    return () => {
      cancelled = true;
    };
  }, [purpose]);

  const kind = boundary?.consentKind ?? consentKindOf(boundary);
  const notice = boundary?.consentNotice ?? consentNotice(kind, purpose);

  const persist = async (next: boolean) => {
    if (!next) {
      // This checkbox confirms the current encounter. Withdrawal of an
      // existing standing consent is a separate, explicit action on the chart.
      setVisualChecked(false);
      onConsented(false, kind, boundary?.consentNoticeVersion ?? '');
      return;
    }
    setVisualChecked(true);
    if (!boundary) {
      setVisualChecked(false);
      toast.error('Could not load the current AI processing notice');
      return;
    }

    if (!patientId) {
      onConsented(true, kind, boundary.consentNoticeVersion);
      return;
    }
    setSaving(true);
    const { data, error } = await recordPatientAiConsent(patientId, 'granted', boundary, purpose);
    if (!active.current) return;
    setSaving(false);
    if (error) {
      console.error('scribe acknowledgement: could not append processing record');
      toast.error(error.message || 'Could not record the data-residency acknowledgement');
      setVisualChecked(false);
      onConsented(false, kind, boundary?.consentNoticeVersion ?? '');
      return;
    }
    onConsented(true, kind, boundary.consentNoticeVersion, data?.occurred_at);
  };

  return (
    <div className="rounded-2xl border border-sun-ink/35 bg-sun-wash/55 p-4 text-foreground">
      <div className="flex items-start gap-3">
        <Checkbox
          id={checkboxId}
          checked={visualChecked}
          disabled={disabled || saving || (!boundary || boundaryFailed)}
          onCheckedChange={(v) => void persist(v === true)}
        />
        <Label htmlFor={checkboxId} className="cursor-pointer text-sm font-normal leading-relaxed">
          {notice}
        </Label>
      </div>
      {boundary?.defaultGateway && (
        <p className="mt-2 text-xs text-muted-foreground pl-7">
          The default AI gateway processes outside Canada. Point{' '}
          <code>AI_GATEWAY_URL</code> at a Canadian-resident or self-hosted
          service to change this notice.
        </p>
      )}
      {boundaryFailed && (
        <p className="mt-2 text-xs text-destructive pl-7">
          The current processing boundary could not be verified. {purpose === 'written-note' ? 'The note cannot be sent.' : 'Recording cannot begin.'}
        </p>
      )}
    </div>
  );
}
