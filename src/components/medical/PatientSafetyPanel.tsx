import { useEffect, useState } from "react";
import { AlertOctagon, AlertTriangle, Info, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { evaluateSafety, ageFromDob, type SafetyFinding } from "@/utils/doseSafety";
import type { Patient } from "@/types/medical";

interface Props {
  patient?: Patient | null;
  medicationName: string;
  dosage: string;
  frequency: string;
  onFindingsChange?: (findings: SafetyFinding[]) => void;
}

export function PatientSafetyPanel({ patient, medicationName, dosage, frequency, onFindingsChange }: Props) {
  const [active, setActive] = useState<{ name: string }[]>([]);
  const [findings, setFindings] = useState<SafetyFinding[]>([]);

  useEffect(() => {
    let cancelled = false;
    const loadActive = async () => {
      if (!patient?.id) { setActive([]); return; }
      const { data } = await supabase
        .from("prescriptions")
        .select("medication_name")
        .eq("patient_id", patient.id)
        .eq("status", "active");
      if (!cancelled) setActive((data || []).map(r => ({ name: r.medication_name })));
    };
    loadActive();
    return () => { cancelled = true; };
  }, [patient?.id]);

  useEffect(() => {
    if (!medicationName) { setFindings([]); onFindingsChange?.([]); return; }
    const f = evaluateSafety({
      medicationName, dosage, frequency,
      ageYears: ageFromDob(patient?.dateOfBirth),
      gender: patient?.gender,
      medicalHistory: patient?.medicalHistory,
      activeMedications: active,
    });
    setFindings(f);
    onFindingsChange?.(f);
  }, [medicationName, dosage, frequency, patient, active, onFindingsChange]);

  if (!medicationName) return null;

  if (findings.length === 0) {
    return (
      <div className="bg-card border border-border rounded-xl p-4 flex items-center gap-3">
        <ShieldCheck className="w-5 h-5 text-primary" />
        <div className="text-sm text-muted-foreground">
          No additional safety alerts for {medicationName}.
        </div>
      </div>
    );
  }

  const iconFor = (s: SafetyFinding["severity"]) =>
    s === "critical" ? <AlertOctagon className="w-4 h-4 text-destructive" />
    : s === "warning" ? <AlertTriangle className="w-4 h-4 text-warning" />
    : <Info className="w-4 h-4 text-primary" />;

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-medium text-foreground text-sm">Patient Safety Checks</h3>
        <Badge variant="outline">{findings.length} alert{findings.length === 1 ? "" : "s"}</Badge>
      </div>
      <ul className="space-y-2">
        {findings.map(f => (
          <li key={f.ruleId} className="flex items-start gap-2 p-2 rounded-md bg-muted/40">
            {iconFor(f.severity)}
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-foreground flex items-center gap-2">
                {f.title}
                <Badge variant={f.severity === "critical" ? "destructive" : "secondary"} className="text-[10px]">
                  {f.category}
                </Badge>
              </div>
              <div className="text-xs text-muted-foreground">{f.detail}</div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
