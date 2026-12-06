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
import { useUiTranslation } from "@/hooks/useUiTranslation";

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
  const ui = useUiTranslation();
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
      toast.error(error.message || ui("Could not record withdrawal"));
      return;
    }
    toast.success(ui("AI processing consent withdrawn"));
    await load();
  };

  const latest = status?.latest ?? null;
  const when = (iso: string) => format(new Date(iso), "d MMM yyyy, h:mm a");

  return (
    <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
      <h2 className="font-medium text-foreground">{ui("AI processing consent")}</h2>
      {loadError ? (
        <p className="text-sm text-destructive">{ui("Could not load consent status.")}</p>
      ) : status === null ? (
        // Until the answer arrives nothing is known; saying "no consent on
        // file" for that moment would tell a clinician something untrue.
        <p className="text-sm text-muted-foreground" role="status">{ui("Checking consent status...")}</p>
      ) : status?.active && latest ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {latest.consent_kind === 'us-practice'
              ? ui("Active consent recorded {date} for the US practice provider notice.", { date: when(latest.occurred_at) })
              : latest.consent_kind === "in-canada"
              ? ui("Active consent recorded {date} — processed in Canada.", { date: when(latest.occurred_at) })
              : ui("Active consent recorded {date} — the recording may leave Canada.", { date: when(latest.occurred_at) })}
          </p>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={withdrawing}
            onClick={() => void withdraw()}
          >
            {ui("Withdraw AI processing consent")}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {latest?.action === "withdrawn"
              ? ui("Consent withdrawn {date}.", { date: when(latest.occurred_at) })
              : latest?.action === "granted"
                ? ui("The previous consent does not match the current processing boundary.")
                : ui("No AI processing consent on file.")}{" "}
            {ui("The scribe will refuse named-patient processing until a current grant is recorded.")}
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
          <p className="text-xs font-medium text-foreground mb-2">{ui("Consent history")}</p>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {status.history.slice(0, 5).map((event) => (
              <li key={event.id}>
                {event.action === "granted"
                  ? ui("{date} — granted ({kind}) · notice {version}", {
                      date: when(event.occurred_at),
                      // The stored code, shown as itself: it is a record value, not copy.
                      kind: event.consent_kind ?? "",
                      version: event.notice_version,
                    })
                  : ui("{date} — withdrawn · notice {version}", {
                      date: when(event.occurred_at),
                      version: event.notice_version,
                    })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
