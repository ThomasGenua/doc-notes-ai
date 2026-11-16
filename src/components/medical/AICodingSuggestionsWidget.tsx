import { useState } from "react";
import { Brain, Loader2, Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { supabase } from "@/integrations/supabase/client";
import { usePracticeJurisdiction } from "@/hooks/usePracticeJurisdiction";
import { hasModule } from "@/lib/jurisdiction";

interface CodeSuggestion {
  code: string;
  description: string;
  confidence: string;
  rationale: string;
}

interface AICodingSuggestionsWidgetProps {
  noteText: string;
  chiefComplaint: string;
  diagnosis?: string;
  /**
   * Not used in the prompt — it names the patient in the PHI disclosure the
   * edge function records before sending the note to the model gateway, and
   * it is who the server checks recorded consent for.
   */
  patientId?: string;
  /**
   * Whether this patient's consent for AI processing is on file. The note is
   * encounter content, so the server refuses without it; knowing here means
   * the refusal is a sentence rather than a 403 behind a spinner.
   */
  aiConsented?: boolean;
}

export function AICodingSuggestionsWidget({ noteText, chiefComplaint, diagnosis, patientId, aiConsented }: AICodingSuggestionsWidgetProps) {
  const { toast } = useToast();
  const ui = useUiTranslation();
  // The server prompts in the practice's code sets; this labels them the same
  // way, and never shows a procedure-code list where CPT is not billed.
  const { code: jurisdictionCode, jurisdiction } = usePracticeJurisdiction();
  const billsCpt = hasModule(jurisdictionCode, "cpt_procedure_coding");
  const diagnosisSystem = jurisdiction.diagnosisSystem;
  const [icd10Codes, setIcd10Codes] = useState<CodeSuggestion[]>([]);
  const [cptCodes, setCptCodes] = useState<CodeSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const fetchSuggestions = async () => {
    if (!noteText.trim()) {
      toast({ title: ui("No notes"), description: ui("Add clinical notes before requesting suggestions."), variant: "destructive" });
      return;
    }
    if (!patientId) {
      toast({
        title: ui("Attach this note to a patient first"),
        description: ui("Coding suggestions send the note to the AI service, which needs a patient whose consent is on file."),
        variant: "destructive",
      });
      return;
    }
    if (!aiConsented) {
      toast({
        title: ui("Consent required"),
        description: ui("Record this patient's consent for AI processing before sending their note to the AI service."),
        variant: "destructive",
      });
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("ai-coding-suggestions", {
        // aiConsent acknowledges that this call carries encounter content; the
        // server independently checks the patient's recorded consent in
        // patient_ai_consent_events, which is the actual control.
        body: { noteText, chiefComplaint, diagnosis, patientId, aiConsent: true },
      });
      if (error) throw error;
      setIcd10Codes(data.icd10_codes || []);
      setCptCodes(data.cpt_codes || []);
      setLoaded(true);
    } catch (e) {
      // The service's own message is printed as it came, never looked up.
      toast({ title: ui("Error"), description: e.message || ui("Failed to get suggestions."), variant: "destructive" });
    }
    setLoading(false);
  };

  const copyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
    toast({ title: ui("Copied"), description: ui("{code} copied to clipboard.", { code }) });
  };

  const confidenceBadge = (confidence: string) => {
    const variants: Record<string, "default" | "secondary" | "outline"> = {
      high: "default", medium: "secondary", low: "outline",
    };
    // The model reports one of three levels; anything else is shown as it came.
    const label =
      confidence === "high" ? ui("high")
        : confidence === "medium" ? ui("medium")
          : confidence === "low" ? ui("low")
            : confidence;
    return <Badge variant={variants[confidence] || "outline"}>{label}</Badge>;
  };

  if (!loaded && !loading) {
    return (
      <Button variant="outline" onClick={fetchSuggestions} className="w-full gap-2">
        <Brain className="w-4 h-4" />
        {billsCpt ? ui("Suggest ICD-10 / CPT Codes") : ui("Suggest {system} Codes", { system: diagnosisSystem })}
      </Button>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-primary" />
        <span className="text-muted-foreground">{ui("Analyzing clinical note...")}</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-medium flex items-center gap-2 text-foreground">
          <Brain className="w-4 h-4 text-primary" />
          {ui("AI Coding Suggestions")}
        </h3>
        <Button variant="ghost" size="sm" onClick={fetchSuggestions}>
          {ui("Refresh")}
        </Button>
      </div>

      {icd10Codes.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">{billsCpt ? ui("ICD-10-CM Codes") : ui("{system} Codes", { system: diagnosisSystem })}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {icd10Codes.map((code, i) => (
              <div key={i} className="flex items-start justify-between p-2 rounded-lg bg-muted/50 gap-2">
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <code className="font-mono font-semibold text-primary">{code.code}</code>
                    {confidenceBadge(code.confidence)}
                  </div>
                  <p className="text-sm text-foreground">{code.description}</p>
                  <p className="text-xs text-muted-foreground mt-1">{code.rationale}</p>
                </div>
                <Button variant="ghost" size="icon" onClick={() => copyCode(code.code)} className="shrink-0">
                  {copiedCode === code.code ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {!billsCpt && (
        <p className="text-xs text-muted-foreground">
          {ui("Procedure and fee codes are not suggested. No verified fee schedule is available to the AI, and a guessed fee code would end up on a claim.")}
        </p>
      )}

      {billsCpt && cptCodes.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">{ui("CPT Codes")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {cptCodes.map((code, i) => (
              <div key={i} className="flex items-start justify-between p-2 rounded-lg bg-muted/50 gap-2">
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <code className="font-mono font-semibold text-primary">{code.code}</code>
                    {confidenceBadge(code.confidence)}
                  </div>
                  <p className="text-sm text-foreground">{code.description}</p>
                  <p className="text-xs text-muted-foreground mt-1">{code.rationale}</p>
                </div>
                <Button variant="ghost" size="icon" onClick={() => copyCode(code.code)} className="shrink-0">
                  {copiedCode === code.code ? <Check className="w-3 h-3 text-success" /> : <Copy className="w-3 h-3" />}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
