import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  fetchAiBoundary,
  recordPatientAiConsent,
  type AiBoundary,
} from '@/lib/api/client';
import { consentKindOf, consentNotice, type ConsentKind } from '@/lib/aiConsent';
import { useUiTranslation } from '@/hooks/useUiTranslation';

/** An environment variable name: shown as code, never translated. */
const GATEWAY_SETTING = 'AI_GATEWAY_URL';

interface ScribeConsentProps {
  id?: string;
  patientId?: string | null;
  recordingVisitId?: string;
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
export function ScribeConsent(props: ScribeConsentProps) {
  // A response for the previous patient must never confirm the next chart.
  return <PatientConsent key={JSON.stringify([props.patientId,props.recordingVisitId])} {...props} />;
}

function PatientConsent({ id = 'scribe-ai-consent', patientId, recordingVisitId, consented, onConsented, disabled }: ScribeConsentProps) {
  const ui = useUiTranslation();
  const [boundary, setBoundary] = useState<AiBoundary | null>(null);
  const [boundaryFailed, setBoundaryFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [saveState, setSaveState] = useState<'idle'|'saving'|'saved'|'failed'>(consented ? 'saved' : 'idle');
  const [noticeChanged, setNoticeChanged] = useState(false);
  const [visualChecked, setVisualChecked] = useState(consented);
  const live = useRef(true), saving = useRef(false), callback = useRef(onConsented);
  callback.current = onConsented;
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  useEffect(() => {
    setVisualChecked(consented);
    if (!consented && !saving.current) setSaveState('idle');
  }, [consented]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setBoundary(null); setBoundaryFailed(false);
    void (async () => {
      try {
        // A manual retry must reach the server even though the client keeps a
        // short-lived boundary cache: a cached failure would leave the gate
        // closed with the same stale answer. The first read of a mount still
        // shares the cache, so several consent gates in one visit entry make
        // one request rather than one each.
        const { data, error } = await fetchAiBoundary({ force: attempt > 0 });
        if (cancelled) return;
        if (error || !data) throw new Error('Notice unavailable');
        setBoundary(data);
      } catch {
        if (cancelled) return;
        setBoundaryFailed(true); setVisualChecked(false);
        callback.current(false, consentKindOf(null));
      } finally { if (!cancelled) setLoading(false); }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const kind = boundary?.consentKind ?? consentKindOf(boundary);
  const notice = boundary?.consentNotice ?? consentNotice(kind);

  const persist = async (next: boolean) => {
    if (disabled || saving.current || loading || !boundary || boundaryFailed) return;
    if (!next) {
      // This checkbox confirms the current encounter. Withdrawal of an
      // existing standing consent is a separate, explicit action on the chart.
      setVisualChecked(false);
      setSaveState('idle');
      callback.current(false, kind);
      return;
    }
    setVisualChecked(true);
    if (!patientId) {
      setSaveState('saved');
      callback.current(true, kind);
      return;
    }
    saving.current = true; setSaveState('saving'); setNoticeChanged(false);
    try {
      const { data, error } = await (recordingVisitId ? recordPatientAiConsent(patientId, 'granted', boundary, recordingVisitId) : recordPatientAiConsent(patientId, 'granted', boundary));
      if (!live.current) return;
      if (error || !data) {
        if (error?.status === 409) { setNoticeChanged(true); setBoundary(null); setBoundaryFailed(true); }
        throw new Error('Consent not confirmed');
      }
      setSaveState('saved');
      callback.current(true, kind);
    } catch {
      if (!live.current) return;
      setVisualChecked(false);
      setSaveState('failed');
      callback.current(false, kind);
    } finally { saving.current = false; }
  };

  const reloadNotice = () => {
    setVisualChecked(false); setSaveState('idle'); setNoticeChanged(false);
    callback.current(false, kind);
    setAttempt(value => value + 1);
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
          disabled={disabled || saveState === 'saving' || loading || !boundary || boundaryFailed}
          onCheckedChange={(v) => void persist(v === true)}
        />
        <Label htmlFor={id} className="text-sm font-normal leading-snug cursor-pointer">
          {recordingVisitId && <strong>{ui('I confirm the patient consented to recording this visit.')} </strong>}{notice}
        </Label>
      </div>
      {loading && <p role="status" className="mt-2 text-sm">{ui('Loading AI processing notice…')}</p>}
      {saveState === 'saving' && <p role="status" className="mt-2 text-sm">{ui('Saving consent…')}</p>}
      {saveState === 'saved' && <p role="status" className="mt-2 text-sm">{ui(patientId ? 'Consent saved for this patient.' : 'Consent confirmed for this encounter.')}</p>}
      {saveState === 'failed' && <div className="mt-2 space-y-2">
        <p role="alert">{ui(noticeChanged ? 'The processing notice changed. Reload it and confirm consent again.' : 'Consent save not confirmed. Recording and drafting remain blocked.')}</p>
        {!boundaryFailed && <Button type="button" variant="outline" disabled={disabled || loading} onClick={() => void persist(true)}>{ui('Confirm consent and retry')}</Button>}
      </div>}
      {boundary?.routingIssues?.map(issue => <p key={issue} role="alert" className="mt-2 text-sm">{issue}</p>)}
      {boundary?.defaultGateway && (
        <p className="mt-2 text-xs text-muted-foreground pl-7">
          {gatewayBefore}
          <code>{GATEWAY_SETTING}</code>
          {gatewayAfter}
        </p>
      )}
      {boundaryFailed && (
        <div className="mt-2 space-y-2">
          <p role="alert" className="text-xs text-destructive">{ui('The current processing boundary could not be verified. Consent cannot be recorded.')}</p>
          <Button type="button" variant="outline" disabled={disabled || loading} onClick={reloadNotice}>{ui('Retry processing notice')}</Button>
        </div>
      )}
    </div>
  );
}
