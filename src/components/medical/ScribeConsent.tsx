import { useEffect, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';
import { fetchAiBoundary, type AiBoundary } from '@/lib/api/client';
import { consentKindOf, consentNotice, type ConsentKind } from '@/lib/aiConsent';

interface ScribeConsentProps {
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
export function ScribeConsent({ patientId, consented, onConsented, disabled }: ScribeConsentProps) {
  const [boundary, setBoundary] = useState<AiBoundary | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchAiBoundary().then(({ data }) => {
      if (!cancelled && data) setBoundary(data);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const kind = consentKindOf(boundary);
  const notice = consentNotice(kind);

  const persist = async (next: boolean) => {
    onConsented(next, kind);
    if (!next || !patientId) return;
    const { error } = await supabase
      .from('patients')
      .update({
        ai_processing_consented_at: new Date().toISOString(),
        ai_processing_consent_kind: kind,
      })
      .eq('id', patientId);
    if (error) {
      // The server will refuse the named-patient call if this did not land.
      // Leave the box checked so the clinician sees the later error rather
      // than a checkbox that silently unchecks.
      console.error('scribe consent: could not record on the patient', error);
    }
  };

  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
      <div className="flex items-start gap-3">
        <Checkbox
          id="scribe-ai-consent"
          checked={consented}
          disabled={disabled}
          onCheckedChange={(v) => void persist(v === true)}
        />
        <Label htmlFor="scribe-ai-consent" className="text-sm font-normal leading-snug cursor-pointer">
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
    </div>
  );
}
