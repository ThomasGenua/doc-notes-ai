import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { Shield, CheckCircle, XCircle, AlertTriangle, Play, Loader2, Sparkles } from "lucide-react";
import { format } from "date-fns";
import { usePracticeJurisdiction } from "@/hooks/usePracticeJurisdiction";
import { hasModule } from "@/lib/jurisdiction";
import { BillingViewNotAvailable } from "@/components/medical/BillingViewNotAvailable";

interface ClaimWithIssues {
  id: string;
  patient_name: string;
  service_date: string;
  total_billed: number;
  status: string;
  payer_name: string | null;
  claim_number: string | null;
  issues: string[];
  passed: boolean;
  raw?: any;
  aiFix?: { rootCause: string; correctiveAction: string; riskLevel?: string; suggestedFields?: Record<string, string> };
  aiLoading?: boolean;
}

export function ClaimScrubberView() {
  const { user } = useAuth();
  // The scrubber applies US E/M, place-of-service and pediatric CPT rules from
  // the X12 revenue cycle. Refs #10: refuse to run them for a practice with no
  // such revenue cycle, rather than only hiding the sidebar link.
  const { code: jurisdictionCode, jurisdiction } = usePracticeJurisdiction();
  const billsX12 = hasModule(jurisdictionCode, "x12_revenue_cycle");
  const [claims, setClaims] = useState<ClaimWithIssues[]>([]);
  const [loading, setLoading] = useState(false);
  const [scrubbed, setScrubbed] = useState(false);

  if (!billsX12) {
    return (
      <BillingViewNotAvailable
        label="Claim Scrubber"
        why={`Claim scrubbing applies US E/M, place-of-service and pediatric CPT rules from the X12 revenue cycle. This practice is in ${jurisdiction.label}, which has no such revenue cycle, so there is nothing to scrub.`}
      />
    );
  }

  const requestAiFix = async (claimId: string) => {
    setClaims(prev => prev.map(c => c.id === claimId ? { ...c, aiLoading: true } : c));
    const target = claims.find(c => c.id === claimId);
    if (!target) return;
    try {
      const { data, error } = await api.functions.invoke('analyze-denial', {
        body: {
          mode: 'scrub',
          issues: target.issues,
          claim: target.raw ?? {
            patient_name: target.patient_name,
            service_date: target.service_date,
            total_billed: target.total_billed,
            payer_name: target.payer_name,
          },
        },
      });
      if (error) throw error;
      setClaims(prev => prev.map(c => c.id === claimId ? { ...c, aiFix: data, aiLoading: false } : c));
    } catch (e) {
      toast.error(e?.message || 'AI fix failed');
      setClaims(prev => prev.map(c => c.id === claimId ? { ...c, aiLoading: false } : c));
    }
  };

  const scrubClaims = async () => {
    if (!user) return;
    setLoading(true);

    const { data: claimsData } = await api.from("claims").select("*")
      .eq("physician_id", user.id).in("status", ["draft", "pending"]);

    if (!claimsData || claimsData.length === 0) {
      toast.info("No pending claims to scrub");
      setLoading(false);
      setScrubbed(true);
      setClaims([]);
      return;
    }

    const patientIds = [...new Set(claimsData.filter(c => c.patient_id).map(c => c.patient_id!))];
    const [{ data: insuranceData }, { data: patientsData }] = await Promise.all([
      api.from("patient_insurance").select("*").eq("physician_id", user.id).in("patient_id", patientIds),
      api.from("patients").select("id, gender, date_of_birth").eq("physician_id", user.id).in("id", patientIds),
    ]);

    const insuranceMap = new Map<string, any[]>();
    insuranceData?.forEach(ins => {
      const list = insuranceMap.get(ins.patient_id) || [];
      list.push(ins);
      insuranceMap.set(ins.patient_id, list);
    });
    const patientMap = new Map(patientsData?.map(p => [p.id, p]) || []);

    // ---------- Validation helpers ----------
    const isValidNpi = (npi: string): boolean => {
      if (!/^\d{10}$/.test(npi)) return false;
      // Luhn check with NPI prefix '80840'
      const digits = ("80840" + npi).split("").map(Number);
      let sum = 0;
      for (let i = digits.length - 1, alt = true; i >= 0; i--, alt = !alt) {
        let d = digits[i];
        if (alt) { d *= 2; if (d > 9) d -= 9; }
        sum += d;
      }
      return sum % 10 === 0;
    };
    const INPATIENT_POS = ["21", "51", "61"];
    const OFFICE_ONLY_CPT = /^9921[1-5]$/;
    const J_CODE = /^J\d{4}$/;
    const BILATERAL_ELIGIBLE = new Set(["29827", "27447", "27130", "19318"]); // sample list
    const PEDIATRIC_CPT = new Set(["99381", "99382", "99391", "99392"]);
    const ageYears = (dob?: string) => dob ? Math.floor((Date.now() - new Date(dob).getTime()) / (365.25 * 86400000)) : null;

    const scrubAt = new Date().toISOString();
    const results: ClaimWithIssues[] = claimsData.map(claim => {
      const issues: string[] = [];
      const claimData = (claim.claim_data || {}) as any;
      const patient = claim.patient_id ? patientMap.get(claim.patient_id) : null;
      const age = ageYears(patient?.date_of_birth);

      // Core required fields
      if (!claim.patient_id) issues.push("Missing patient ID linkage");
      if (!claim.payer_name && !claim.insurance_id) issues.push("Missing payer/insurance information");
      if (!claim.total_billed || claim.total_billed <= 0) issues.push("Invalid or missing billed amount");

      // Insurance
      if (claim.patient_id) {
        const patientIns = insuranceMap.get(claim.patient_id);
        if (!patientIns || patientIns.length === 0) issues.push("Patient has no insurance on file");
        else {
          const primary = patientIns.find((i: any) => i.is_primary);
          if (!primary) issues.push("No primary insurance designated");
          if (primary?.termination_date && new Date(primary.termination_date) < new Date()) issues.push("Primary insurance has expired");
        }
      }

      // Rendering NPI
      const renderingNpi = claimData.rendering_npi || claimData.provider_npi;
      if (renderingNpi && !isValidNpi(String(renderingNpi))) {
        issues.push(`Invalid rendering NPI format/checksum: ${renderingNpi}`);
      }

      // Timely filing warning
      const ageDays = (Date.now() - new Date(claim.service_date).getTime()) / 86400000;
      if (ageDays > 90) issues.push(`Timely filing risk — service is ${Math.floor(ageDays)} days old`);

      // Diagnosis & service lines
      const dxList: string[] = claimData.diagnosis_codes || [];
      if (!dxList || dxList.length === 0) issues.push(`Missing diagnosis codes (${jurisdiction.diagnosisSystem})`);
      if (!claimData.service_lines || claimData.service_lines.length === 0) {
        issues.push("Missing service lines (CPT codes)");
      } else {
        claimData.service_lines.forEach((line: any, idx: number) => {
          const label = `Service line ${idx + 1}`;
          if (!line.cpt_code) issues.push(`${label}: Missing CPT code`);
          if (!line.place_of_service) issues.push(`${label}: Missing place of service`);

          // DX pointers
          const ptrs = line.dx_pointers || line.diagnosis_pointers;
          if (dxList.length > 0 && (!ptrs || ptrs.length === 0)) {
            issues.push(`${label}: No diagnosis pointer linked`);
          }

          // J-code requires NDC
          if (line.cpt_code && J_CODE.test(line.cpt_code) && !line.ndc) {
            issues.push(`${label}: J-code ${line.cpt_code} requires NDC`);
          }

          // POS vs CPT
          if (line.cpt_code && OFFICE_ONLY_CPT.test(line.cpt_code) && INPATIENT_POS.includes(String(line.place_of_service))) {
            issues.push(`${label}: Office E/M code ${line.cpt_code} invalid with inpatient POS ${line.place_of_service}`);
          }

          // Modifier 50 sanity
          const mods: string[] = line.modifiers || [];
          if (mods.includes("50") && line.cpt_code && !BILATERAL_ELIGIBLE.has(line.cpt_code)) {
            issues.push(`${label}: Modifier 50 (bilateral) not typical for ${line.cpt_code}`);
          }
          // X{EPSU} ↔ 59 conflict
          const xMods = mods.filter(m => ["XE", "XS", "XP", "XU"].includes(m));
          if (mods.includes("59") && xMods.length > 0) {
            issues.push(`${label}: Modifier 59 conflicts with ${xMods.join(",")} — use one or the other`);
          }

          // Pediatric CPT vs age
          if (line.cpt_code && PEDIATRIC_CPT.has(line.cpt_code) && age != null && age >= 18) {
            issues.push(`${label}: Pediatric CPT ${line.cpt_code} on adult patient (age ${age})`);
          }
        });
      }

      // Duplicate detection
      const duplicates = claimsData.filter(c =>
        c.id !== claim.id && c.patient_id === claim.patient_id &&
        c.service_date === claim.service_date && c.total_billed === claim.total_billed
      );
      if (duplicates.length > 0) issues.push("Possible duplicate claim detected");

      return {
        id: claim.id, patient_name: claim.patient_name, service_date: claim.service_date,
        total_billed: claim.total_billed, status: claim.status,
        payer_name: claim.payer_name, claim_number: claim.claim_number,
        issues, passed: issues.length === 0, raw: claim,
      };
    });

    setClaims(results);
    setScrubbed(true);
    setLoading(false);

    // Persist results + update claim flags
    const scrubRows = results.map(r => ({
      physician_id: user.id,
      claim_id: r.id,
      passed: r.passed,
      severity: r.passed ? "info" : "error",
      issues: r.issues,
      scrubbed_at: scrubAt,
    }));
    if (scrubRows.length > 0) {
      await api.from("claim_scrub_results").insert(scrubRows);
      await Promise.all(results.map(r =>
        api.from("claims").update({ scrub_passed: r.passed }).eq("id", r.id)
      ));
    }

    const passCount = results.filter(r => r.passed).length;
    toast.success(`Scrub complete: ${passCount}/${results.length} claims passed`);
  };

  const passCount = claims.filter(c => c.passed).length;
  const failCount = claims.filter(c => !c.passed).length;

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Shield className="w-6 h-6 text-primary" /> Claim Scrubber
          </h1>
          <p className="text-muted-foreground">Pre-submission validation to prevent denials</p>
        </div>
        <Button onClick={scrubClaims} disabled={loading}>
          {loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Play className="w-4 h-4 mr-2" />}
          Scrub All Pending Claims
        </Button>
      </div>

      {scrubbed && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card><CardContent className="p-4 text-center"><p className="text-3xl font-bold text-foreground">{claims.length}</p><p className="text-sm text-muted-foreground">Total Scrubbed</p></CardContent></Card>
          <Card><CardContent className="p-4 text-center"><p className="text-3xl font-bold text-success">{passCount}</p><p className="text-sm text-muted-foreground">Passed</p></CardContent></Card>
          <Card><CardContent className="p-4 text-center"><p className="text-3xl font-bold text-destructive">{failCount}</p><p className="text-sm text-muted-foreground">Issues Found</p></CardContent></Card>
        </div>
      )}

      {!scrubbed && !loading && (
        <Card><CardContent className="p-12 text-center"><Shield className="w-12 h-12 mx-auto text-muted-foreground mb-4" /><p className="text-lg text-muted-foreground">Click "Scrub All Pending Claims" to validate your claims</p></CardContent></Card>
      )}

      <div className="space-y-3">
        {claims.map(claim => (
          <Card key={claim.id} className={claim.passed ? "border-success dark:border-success" : "border-destructive dark:border-destructive"}>
            <CardContent className="p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 space-y-2">
                  <div className="flex items-center gap-2">
                    {claim.passed ? <CheckCircle className="w-5 h-5 text-success" /> : <XCircle className="w-5 h-5 text-destructive" />}
                    <span className="font-semibold text-foreground">{claim.patient_name}</span>
                    {claim.claim_number && <Badge variant="outline">{claim.claim_number}</Badge>}
                  </div>
                  <div className="flex items-center gap-3 text-sm text-muted-foreground">
                    <span>{format(new Date(claim.service_date), "MMM d, yyyy")}</span>
                    <span>${claim.total_billed.toFixed(2)}</span>
                    {claim.payer_name && <span>{claim.payer_name}</span>}
                  </div>
                  {!claim.passed && (
                    <div className="space-y-1 mt-2">
                      {claim.issues.map((issue, idx) => (
                        <div key={idx} className="flex items-center gap-2 text-sm">
                          <AlertTriangle className="w-3 h-3 text-warning flex-shrink-0" />
                          <span className="text-muted-foreground">{issue}</span>
                        </div>
                      ))}
                      <div className="pt-2">
                        {!claim.aiFix ? (
                          <Button size="sm" variant="outline" onClick={() => requestAiFix(claim.id)} disabled={claim.aiLoading} className="gap-1.5 h-7">
                            {claim.aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-primary" />}
                            Suggest fix with AI
                          </Button>
                        ) : (
                          <div className="rounded-md border border-primary/20 bg-primary/5 p-3 text-sm space-y-2">
                            <div className="flex items-center gap-1.5 font-medium">
                              <Sparkles className="w-3.5 h-3.5 text-primary" /> AI recommendation
                              {claim.aiFix.riskLevel && (
                                <Badge variant="outline" className="ml-auto text-xs">{claim.aiFix.riskLevel} risk</Badge>
                              )}
                            </div>
                            <p><span className="font-medium">Root cause:</span> <span className="text-muted-foreground">{claim.aiFix.rootCause}</span></p>
                            <p><span className="font-medium">Action:</span> <span className="text-muted-foreground">{claim.aiFix.correctiveAction}</span></p>
                            {claim.aiFix.suggestedFields && Object.keys(claim.aiFix.suggestedFields).length > 0 && (
                              <div className="text-xs text-muted-foreground">
                                {Object.entries(claim.aiFix.suggestedFields).map(([k, v]) => (
                                  <div key={k}><span className="font-mono">{k}</span>: {v}</div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                <Badge className={claim.passed ? "bg-success text-success dark:bg-success/10 dark:text-success" : "bg-destructive text-destructive dark:bg-destructive/10 dark:text-destructive"}>
                  {claim.passed ? "PASS" : `${claim.issues.length} Issues`}
                </Badge>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
