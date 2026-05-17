import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "sonner";
import { Shield, CheckCircle, XCircle, AlertTriangle, Play, Loader2, Sparkles } from "lucide-react";
import { format } from "date-fns";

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
  const [claims, setClaims] = useState<ClaimWithIssues[]>([]);
  const [loading, setLoading] = useState(false);
  const [scrubbed, setScrubbed] = useState(false);

  const requestAiFix = async (claimId: string) => {
    setClaims(prev => prev.map(c => c.id === claimId ? { ...c, aiLoading: true } : c));
    const target = claims.find(c => c.id === claimId);
    if (!target) return;
    try {
      const { data, error } = await supabase.functions.invoke('analyze-denial', {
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
    } catch (e: any) {
      toast.error(e?.message || 'AI fix failed');
      setClaims(prev => prev.map(c => c.id === claimId ? { ...c, aiLoading: false } : c));
    }
  };

  const scrubClaims = async () => {
    if (!user) return;
    setLoading(true);

    const { data: claimsData } = await supabase.from("claims").select("*")
      .eq("physician_id", user.id).in("status", ["draft", "pending"]);

    if (!claimsData || claimsData.length === 0) {
      toast.info("No pending claims to scrub");
      setLoading(false);
      setScrubbed(true);
      setClaims([]);
      return;
    }

    const patientIds = [...new Set(claimsData.filter(c => c.patient_id).map(c => c.patient_id!))];
    const { data: insuranceData } = await supabase.from("patient_insurance").select("*")
      .eq("physician_id", user.id).in("patient_id", patientIds);

    const insuranceMap = new Map<string, any[]>();
    insuranceData?.forEach(ins => {
      const list = insuranceMap.get(ins.patient_id) || [];
      list.push(ins);
      insuranceMap.set(ins.patient_id, list);
    });

    const results: ClaimWithIssues[] = claimsData.map(claim => {
      const issues: string[] = [];

      // Check for missing patient info
      if (!claim.patient_id) issues.push("Missing patient ID linkage");
      if (!claim.payer_name && !claim.insurance_id) issues.push("Missing payer/insurance information");

      // Check for missing billing amount
      if (!claim.total_billed || claim.total_billed <= 0) issues.push("Invalid or missing billed amount");

      // Check insurance
      if (claim.patient_id) {
        const patientIns = insuranceMap.get(claim.patient_id);
        if (!patientIns || patientIns.length === 0) issues.push("Patient has no insurance on file");
        else {
          const primary = patientIns.find((i: any) => i.is_primary);
          if (!primary) issues.push("No primary insurance designated");
          if (primary?.termination_date && new Date(primary.termination_date) < new Date()) issues.push("Primary insurance has expired");
        }
      }

      // Check for missing claim data
      const claimData = claim.claim_data as any;
      if (claimData) {
        if (!claimData.diagnosis_codes || claimData.diagnosis_codes.length === 0) issues.push("Missing diagnosis codes (ICD-10)");
        if (!claimData.service_lines || claimData.service_lines.length === 0) issues.push("Missing service lines (CPT codes)");
        if (claimData.service_lines) {
          claimData.service_lines.forEach((line: any, idx: number) => {
            if (!line.cpt_code) issues.push(`Service line ${idx + 1}: Missing CPT code`);
            if (!line.place_of_service) issues.push(`Service line ${idx + 1}: Missing place of service`);
          });
        }
      } else {
        issues.push("No claim detail data attached");
      }

      // Check for duplicate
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
          <Card><CardContent className="p-4 text-center"><p className="text-3xl font-bold text-green-600">{passCount}</p><p className="text-sm text-muted-foreground">Passed</p></CardContent></Card>
          <Card><CardContent className="p-4 text-center"><p className="text-3xl font-bold text-red-600">{failCount}</p><p className="text-sm text-muted-foreground">Issues Found</p></CardContent></Card>
        </div>
      )}

      {!scrubbed && !loading && (
        <Card><CardContent className="p-12 text-center"><Shield className="w-12 h-12 mx-auto text-muted-foreground mb-4" /><p className="text-lg text-muted-foreground">Click "Scrub All Pending Claims" to validate your claims</p></CardContent></Card>
      )}

      <div className="space-y-3">
        {claims.map(claim => (
          <Card key={claim.id} className={claim.passed ? "border-green-200 dark:border-green-900" : "border-red-200 dark:border-red-900"}>
            <CardContent className="p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 space-y-2">
                  <div className="flex items-center gap-2">
                    {claim.passed ? <CheckCircle className="w-5 h-5 text-green-600" /> : <XCircle className="w-5 h-5 text-red-600" />}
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
                          <AlertTriangle className="w-3 h-3 text-orange-500 flex-shrink-0" />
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
                <Badge className={claim.passed ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400" : "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400"}>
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
