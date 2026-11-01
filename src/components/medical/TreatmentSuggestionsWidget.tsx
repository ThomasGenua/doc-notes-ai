import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Loader2, Lightbulb, AlertCircle, BookOpen, X } from "lucide-react";
import { api } from "@/lib/api/client";
import { useToast } from "@/hooks/use-toast";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { CitationList, type Citation } from "./CitationList";
import { useVerifiedCitations } from "@/hooks/useVerifiedCitations";
import {
  clearEvidenceSnippet,
  formatSnippetForPrompt,
  getEvidenceSnippet,
  onEvidenceSnippetChange,
  type EvidenceSnippet,
} from "@/utils/evidenceSnippetBus";

interface TreatmentSuggestionsWidgetProps {
  diagnosis: string;
  /**
   * Not used in the prompt — it names the patient in the PHI disclosure the
   * edge function records before sending this to the model gateway.
   */
  patientId?: string;
  aiConsented?: boolean;
  patientName: string;
  allergies?: string[];
  currentMedications?: string[];
}

export function TreatmentSuggestionsWidget({
  diagnosis,
  patientId,
  aiConsented = false,
  patientName,
  allergies = [],
  currentMedications = [],
}: TreatmentSuggestionsWidgetProps) {
  const { toast } = useToast();
  const ui = useUiTranslation();
  const [failure, setFailure] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<string>("");
  const { citations, verifying: verifyingCitations, receive: receiveCitations, reset: resetCitations } = useVerifiedCitations();
  const [hasGenerated, setHasGenerated] = useState(false);
  const [evidenceSnippet, setEvidenceSnippetState] = useState<EvidenceSnippet | null>(
    () => getEvidenceSnippet("treatment"),
  );
  const [usedSnippet, setUsedSnippet] = useState<EvidenceSnippet | null>(null);

  useEffect(() => onEvidenceSnippetChange("treatment", setEvidenceSnippetState), []);

  const generateSuggestions = async () => {
    if (!patientId || !aiConsented) return;
    if (!diagnosis.trim()) {
      toast({
        title: ui("No Diagnosis"),
        description: ui("Please add a diagnosis to get treatment suggestions."),
        variant: "destructive",
      });
      return;
    }

    setFailure(null);
    setLoading(true);
    setHasGenerated(true);
    setSuggestions("");
    resetCitations();

    try {
      const { data, error } = await api.functions.invoke("treatment-suggestions", {
        body: {
          aiConsent: true,
          patient: {
            id: patientId,
            name: patientName,
            problems: [diagnosis],
            allergies,
            medications: currentMedications,
          },
          extraContext: evidenceSnippet ? formatSnippetForPrompt(evidenceSnippet) : undefined,
        },
      });

      if (error) throw error;

      if (typeof data?.suggestions !== "string" || !data.suggestions.trim()) {
        throw new Error("Empty treatment response");
      }
      setSuggestions(data.suggestions);
      void receiveCitations(Array.isArray(data?.citations) ? data.citations : []);
      setUsedSnippet(evidenceSnippet);
    } catch (error) {
      setFailure(ui("Treatment suggestions could not be generated. Please try again."));
      toast({
        title: ui("Error"),
        description: ui("Failed to generate treatment suggestions."),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };


  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Lightbulb className="w-5 h-5 text-warning" />
            {ui("Treatment Suggestions")}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={generateSuggestions}
            disabled={loading || !diagnosis.trim() || !patientId || !aiConsented}
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                {ui("Generating...")}
              </>
            ) : hasGenerated ? (
              ui("Regenerate")
            ) : (
              ui("Get Suggestions")
            )}
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {(!patientId || !aiConsented) && <p role="status" className="text-sm text-muted-foreground">{ui("Link this note to a patient and record their consent for AI processing before requesting suggestions.")}</p>}
        {!diagnosis.trim() && <p className="text-sm text-muted-foreground">{ui("Add a chief complaint or diagnosis before requesting suggestions.")}</p>}
        {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
        {evidenceSnippet && (
          <div className="p-3 rounded-lg border border-primary/30 bg-primary/5 text-xs space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium flex items-center gap-1 text-primary">
                <BookOpen className="w-3 h-3" /> {ui("Evidence snippet attached")}
              </span>
              <Button variant="ghost" size="sm" className="h-6 px-2" onClick={() => clearEvidenceSnippet("treatment")}>
                <X className="w-3 h-3" />
              </Button>
            </div>
            <p className="text-muted-foreground line-clamp-3 whitespace-pre-wrap">{evidenceSnippet.text}</p>
          </div>
        )}
        {!hasGenerated && !loading && (
          <div className="text-center py-6 text-muted-foreground">
            <Lightbulb className="w-8 h-8 mx-auto mb-2 opacity-50" />
            <p className="text-sm">
              {ui('Click "Get Suggestions" to receive AI-powered treatment recommendations based on the diagnosis.')}
            </p>
          </div>
        )}

        {loading && (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="w-6 h-6 animate-spin text-primary mr-2" />
            <span className="text-muted-foreground">{ui("Analyzing diagnosis...")}</span>
          </div>
        )}

        {!loading && suggestions && (
          <div className="space-y-4">
            <div className="p-4 bg-muted/50 rounded-lg border border-border">
              <div className="whitespace-pre-wrap text-sm text-foreground">
                {suggestions}
              </div>
              {allergies.length > 0 && (
                <div className="mt-3 pt-3 border-t border-border flex items-start gap-2 text-xs text-warning dark:text-warning">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{ui("Patient has known allergies: {allergies}", { allergies: allergies.join(", ") })}</span>
                </div>
              )}
              <CitationList citations={citations} verifying={verifyingCitations} />
              {usedSnippet?.citations && usedSnippet.citations.length > 0 && (
                <CitationList
                  citations={usedSnippet.citations}
                  title={
                    usedSnippet.question
                      ? ui('From attached Evidence snippet — "{question}"', { question: usedSnippet.question })
                      : ui("From attached Evidence snippet")
                  }
                />
              )}
            </div>

            <p className="text-xs text-muted-foreground text-center">
              {ui("AI-generated suggestions. Always use clinical judgment and refer to current guidelines.")}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
