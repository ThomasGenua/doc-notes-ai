import { useCallback, useEffect, useState } from "react";
import { format } from "date-fns";
import { ScribeConsent } from "./ScribeConsent";
import { Button } from "@/components/ui/button";
import {
  fetchPatientAiConsent,
  recordPatientAiConsent,
  type PatientAiConsentStatus,
} from "@/lib/api/client";
import { toast } from "sonner";

interface PatientAiConsentProps {
  patientId: string;
}

/**
 * The chart's copy of the same consent the scribe writes.
 *
 * The scribe already persists `ai_processing_consented_at` when a named
 * patient is chosen. Without this card, the only way to see that was to
 * open the scribe. A clinic day starts on the chart; the disclosure belongs
 * here too.
 */
export function PatientAiConsent({ patientId }: PatientAiConsentProps) {
  return <PatientAiConsentForChart key={patientId} patientId={patientId} />;
}

function PatientAiConsentForChart({ patientId }: PatientAiConsentProps) {
  const [status, setStatus] = useState<PatientAiConsentStatus | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await fetchPatientAiConsent(patientId);

    if (error || !data) {
      console.error("patient AI consent: could not load", error);
      setLoadError(true);
      return;
    }

    setLoadError(false);
    setStatus(data);
  }, [patientId]);

  useEffect(() => {
    void load();
  }, [load]);

  const withdraw = async () => {
    setWithdrawing(true);
    const { error } = await recordPatientAiConsent(patientId, "withdrawn");
    setWithdrawing(false);
    if (error) {
      toast.error(error.message || "Could not record withdrawal");
      return;
    }
    toast.success("AI processing consent withdrawn");
    await load();
  };

  const latest = status?.latest ?? null;
  const writtenGrant = latest?.notice_version?.startsWith('written-note-');

  return (
    <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
      <h2 className="font-medium text-foreground">AI processing consent</h2>
      {loadError ? (
        <p className="text-sm text-destructive">Could not load consent status.</p>
      ) : status?.active && latest ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Active consent recorded {writtenGrant && "for written notes "}{format(new Date(latest.occurred_at), "d MMM yyyy, h:mm a")}
            {latest.consent_kind === "in-canada"
              ? " — processed in Canada."
              : writtenGrant ? " — written note content may leave Canada." : " — the recording may leave Canada."}
          </p>
          {writtenGrant && !status.recordingActive && <div className="space-y-2">
            <p className="text-sm font-medium">Record consent for a consultation recording</p>
            <ScribeConsent patientId={patientId} consented={false} onConsented={granted => { if (granted) void load(); }} />
          </div>}
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={withdrawing}
            onClick={() => void withdraw()}
          >
            Withdraw AI processing consent
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {latest?.action === "withdrawn"
              ? `Consent withdrawn ${format(new Date(latest.occurred_at), "d MMM yyyy, h:mm a")}.`
              : latest?.action === "granted"
                ? "The previous consent does not match the current processing boundary."
                : "No AI processing consent on file."}{" "}
            The scribe will refuse named-patient processing until a current grant is recorded.
          </p>
          <ScribeConsent
            patientId={patientId}
            consented={false}
            onConsented={(value) => {
              if (value) void load();
            }}
          />
        </div>
      )}

      {status && status.history.length > 0 && (
        <div className="border-t border-border pt-3">
          <p className="text-xs font-medium text-foreground mb-2">Consent history</p>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {status.history.slice(0, 5).map((event) => (
              <li key={event.id}>
                {format(new Date(event.occurred_at), "d MMM yyyy, h:mm a")} —{" "}
                {event.action === "granted" ? `granted for ${event.notice_version.startsWith('written-note-') ? 'written notes' : 'recording'} (${event.consent_kind})` : "withdrawn"}
                {" · notice "}{event.notice_version}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
