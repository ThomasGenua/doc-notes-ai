import { CARE_SETTINGS, inferCareSetting, type CareSetting } from "../../../server/src/ohip/settings";
import { useState } from "react";
import { Brain, Loader2, Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api/client";

interface CodeSuggestion {
  code: string;
  description: string;
  context?: string;
  confidence: string;
  rationale: string;
}

interface AICodingSuggestionsWidgetProps {
  noteText: string;
  chiefComplaint: string;
  diagnosis?: string;
  /**
   * Not used in the prompt — it names the patient in the PHI disclosure the
   * edge function records before sending the note to the model gateway.
   */
  patientId?: string;
}

export function AICodingSuggestionsWidget({ noteText, chiefComplaint, diagnosis, patientId }: AICodingSuggestionsWidgetProps) {
  const { toast } = useToast();
  const [diagnosticCodes, setDiagnosticCodes] = useState<CodeSuggestion[]>([]);
  const [feeCodes, setFeeCodes] = useState<CodeSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [choice, setChoice] = useState<{ patientId?: string; setting: CareSetting } | null>(null);
  const setting = choice && choice.patientId === patientId ? choice.setting : inferCareSetting(noteText);
  const [reviewedSource, setReviewedSource] = useState<(AICodingSuggestionsWidgetProps & { setting: CareSetting }) | null>(null);
  const loaded = reviewedSource?.noteText === noteText && reviewedSource.chiefComplaint === chiefComplaint
    && reviewedSource.diagnosis === diagnosis && reviewedSource.patientId === patientId && reviewedSource.setting === setting;
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const fetchSuggestions = async () => {
    if (!noteText.trim()) {
      toast({ title: "No notes", description: "Add clinical notes before requesting suggestions.", variant: "destructive" });
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await api.functions.invoke("ai-coding-suggestions", {
        body: { noteText, chiefComplaint, diagnosis, setting, patientId: patientId ?? null, aiConsent: true },
      });
      if (error) throw error;
      setDiagnosticCodes(data.ohip_diagnostic_codes || []);
      setFeeCodes(data.ohip_fee_codes || []);
      setReviewedSource({ noteText, chiefComplaint, diagnosis, patientId, setting });
    } catch (e) {
      toast({ title: "Error", description: e.message || "Failed to get suggestions.", variant: "destructive" });
    }
    setLoading(false);
  };

  const copyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
    toast({ title: "Copied", description: `${code} copied to clipboard.` });
  };

  const confidenceBadge = (confidence: string) => {
    const variants: Record<string, "default" | "secondary" | "outline"> = {
      high: "default", medium: "secondary", low: "outline",
    };
    return <Badge variant={variants[confidence] || "outline"}>{confidence}</Badge>;
  };

  return (
    <section aria-label="OHIP coding suggestions" className="space-y-4 rounded-2xl border bg-card p-4 shadow-card sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 font-medium text-foreground">
          <Brain className="size-5 text-primary" />OHIP coding suggestions
        </h3>
        <label className="flex items-center gap-2 text-sm font-medium">Setting
          <select className="h-11 rounded-lg border border-input bg-background px-3" value={setting}
            disabled={loading} onChange={event => setChoice({ patientId, setting: event.target.value as CareSetting })}>
            {Object.entries(CARE_SETTINGS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <p className="text-sm text-muted-foreground">The physician must confirm each suggestion. Fee eligibility depends on specialty, setting and time rules. Fees without a clear setting match are omitted.</p>
      <Button variant="outline" className="min-h-11" onClick={fetchSuggestions} disabled={loading}>
        {loading && <Loader2 className="size-4 animate-spin" />}
        {loading ? 'Analyzing clinical note…' : loaded ? 'Refresh' : 'Suggest OHIP diagnostic and fee codes'}
      </Button>
      {loaded && !loading && <>
      {!diagnosticCodes.length && !feeCodes.length && <p>No supported OHIP codes were suggested.</p>}
      {diagnosticCodes.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Suggested OHIP diagnostic codes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {diagnosticCodes.map((code, i) => (
              <div key={i} className="flex items-start justify-between p-2 rounded-lg bg-muted/50 gap-2">
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <code className="font-mono font-semibold text-primary">{code.code}</code>
                    {code.confidence && confidenceBadge(code.confidence)}
                  </div>
                  <p className="text-sm text-foreground">{code.description}</p>
                  {code.context && <p className="text-xs text-muted-foreground">{code.context}</p>}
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

      {feeCodes.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Suggested OHIP physician fee codes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {feeCodes.map((code, i) => (
              <div key={i} className="flex items-start justify-between p-2 rounded-lg bg-muted/50 gap-2">
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <code className="font-mono font-semibold text-primary">{code.code}</code>
                    {code.confidence && confidenceBadge(code.confidence)}
                  </div>
                  <p className="text-sm text-foreground">{code.description}</p>
                  {code.context && <p className="text-xs text-muted-foreground">{code.context}</p>}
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
      </>}
    </section>
  );
}
