import { useEffect, useState } from "react";
import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { ScribeConsent } from "./ScribeConsent";
import type { ConsentKind } from "@/lib/aiConsent";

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
  const [recordedAt, setRecordedAt] = useState<string | null>(null);
  const [kind, setKind] = useState<ConsentKind | null>(null);
  const [checked, setChecked] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const load = async () => {
    const { data, error } = await supabase
      .from("patients")
      .select("ai_processing_consented_at, ai_processing_consent_kind")
      .eq("id", patientId)
      .maybeSingle();

    if (error) {
      console.error("patient AI consent: could not load", error);
      setLoadError(true);
      return;
    }

    setLoadError(false);
    const at = data?.ai_processing_consented_at ?? null;
    const storedKind = data?.ai_processing_consent_kind;
    setRecordedAt(at);
    setKind(storedKind === "in-canada" || storedKind === "cross-border" ? storedKind : null);
    setChecked(Boolean(at));
  };

  useEffect(() => {
    void load();
  }, [patientId]);

  return (
    <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
      <h2 className="font-medium text-foreground">AI processing consent</h2>
      {loadError ? (
        <p className="text-sm text-destructive">Could not load consent status.</p>
      ) : recordedAt ? (
        <p className="text-sm text-muted-foreground">
          Consent recorded {format(new Date(recordedAt), "d MMM yyyy")}
          {kind === "in-canada"
            ? " — processed in Canada."
            : " — the recording may leave Canada."}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          No AI processing consent on file. The scribe will refuse a named-patient
          recording until this is recorded.
        </p>
      )}
      <ScribeConsent
        patientId={patientId}
        consented={checked}
        onConsented={(value) => {
          setChecked(value);
          if (value) void load();
        }}
      />
    </div>
  );
}
