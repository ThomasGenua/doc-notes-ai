import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, Lightbulb, Pill, AlertCircle, ExternalLink } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";

interface TreatmentSuggestionsWidgetProps {
  diagnosis: string;
  patientName: string;
  allergies?: string[];
  currentMedications?: string[];
}

interface TreatmentSuggestion {
  treatment: string;
  description: string;
  medications?: { name: string; dosage: string; frequency: string }[];
  considerations?: string[];
  guidelines?: string;
}

export function TreatmentSuggestionsWidget({
  diagnosis,
  patientName,
  allergies = [],
  currentMedications = [],
}: TreatmentSuggestionsWidgetProps) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<TreatmentSuggestion[]>([]);
  const [hasGenerated, setHasGenerated] = useState(false);

  const generateSuggestions = async () => {
    if (!diagnosis.trim()) {
      toast({
        title: "No Diagnosis",
        description: "Please add a diagnosis to get treatment suggestions.",
        variant: "destructive",
      });
      return;
    }

    setLoading(true);
    setHasGenerated(true);

    try {
      const { data, error } = await supabase.functions.invoke("treatment-suggestions", {
        body: {
          diagnosis,
          patientName,
          allergies,
          currentMedications,
        },
      });

      if (error) throw error;

      // Parse the response
      if (data?.suggestions) {
        setSuggestions(data.suggestions);
      } else if (typeof data === "string") {
        // Handle SSE response
        const lines = data.split("\n");
        let content = "";
        for (const line of lines) {
          if (line.startsWith("data: ") && line !== "data: [DONE]") {
            try {
              const json = JSON.parse(line.slice(6));
              content += json.choices?.[0]?.delta?.content || "";
            } catch {}
          }
        }
        
        // Try to parse JSON from content
        try {
          const parsed = JSON.parse(content);
          setSuggestions(parsed.suggestions || []);
        } catch {
          // Create a simple suggestion from text
          setSuggestions([{
            treatment: "AI Generated Recommendations",
            description: content,
            considerations: allergies.length > 0 ? [`Patient has known allergies: ${allergies.join(", ")}`] : undefined,
          }]);
        }
      }
    } catch (error) {
      console.error("Treatment suggestions error:", error);
      toast({
        title: "Error",
        description: "Failed to generate treatment suggestions.",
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
            <Lightbulb className="w-5 h-5 text-amber-500" />
            Treatment Suggestions
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={generateSuggestions}
            disabled={loading || !diagnosis.trim()}
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Generating...
              </>
            ) : hasGenerated ? (
              "Regenerate"
            ) : (
              "Get Suggestions"
            )}
          </Button>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {!hasGenerated && !loading && (
          <div className="text-center py-6 text-muted-foreground">
            <Lightbulb className="w-8 h-8 mx-auto mb-2 opacity-50" />
            <p className="text-sm">
              Click "Get Suggestions" to receive AI-powered treatment recommendations
              based on the diagnosis.
            </p>
          </div>
        )}

        {loading && (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="w-6 h-6 animate-spin text-primary mr-2" />
            <span className="text-muted-foreground">Analyzing diagnosis...</span>
          </div>
        )}

        {!loading && suggestions.length > 0 && (
          <div className="space-y-4">
            {suggestions.map((suggestion, index) => (
              <div
                key={index}
                className="p-4 bg-muted/50 rounded-lg border border-border space-y-3"
              >
                <div className="flex items-start justify-between">
                  <h4 className="font-medium text-foreground">{suggestion.treatment}</h4>
                  {suggestion.guidelines && (
                    <Button variant="ghost" size="sm" asChild>
                      <a
                        href={suggestion.guidelines}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="w-3 h-3 mr-1" />
                        Guidelines
                      </a>
                    </Button>
                  )}
                </div>

                <p className="text-sm text-muted-foreground">{suggestion.description}</p>

                {suggestion.medications && suggestion.medications.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      Medications
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {suggestion.medications.map((med, medIndex) => (
                        <Badge
                          key={medIndex}
                          variant="secondary"
                          className="flex items-center gap-1"
                        >
                          <Pill className="w-3 h-3" />
                          {med.name} {med.dosage} {med.frequency}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {suggestion.considerations && suggestion.considerations.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                      Considerations
                    </p>
                    <ul className="space-y-1">
                      {suggestion.considerations.map((consideration, cIndex) => (
                        <li
                          key={cIndex}
                          className="text-sm text-amber-600 dark:text-amber-400 flex items-start gap-2"
                        >
                          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                          {consideration}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ))}

            <p className="text-xs text-muted-foreground text-center pt-2">
              These are AI-generated suggestions. Always use clinical judgment and
              refer to current guidelines.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
