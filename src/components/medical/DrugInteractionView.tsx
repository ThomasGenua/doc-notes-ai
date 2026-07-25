import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Plus, X, AlertTriangle, CheckCircle, Loader2, Pill, Info } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

interface Interaction {
  drugs: string[];
  severity: 'major' | 'moderate' | 'minor';
  description: string;
  recommendation?: string;
}

interface CheckResult {
  interactions: Interaction[];
  noInteractions: boolean;
}

export function DrugInteractionView() {
  const [medications, setMedications] = useState<string[]>([]);
  const [currentMed, setCurrentMed] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);

  const addMedication = () => {
    if (currentMed.trim() && !medications.includes(currentMed.trim())) {
      setMedications(prev => [...prev, currentMed.trim()]);
      setCurrentMed("");
      setResult(null);
    }
  };

  const removeMedication = (med: string) => {
    setMedications(prev => prev.filter(m => m !== med));
    setResult(null);
  };

  const checkInteractions = async () => {
    if (medications.length < 2) {
      toast.error("Add at least 2 medications to check for interactions");
      return;
    }

    setIsLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('drug-interaction', {
        body: { medications },
      });

      if (error) throw error;
      
      setResult(data);
    } catch (error) {
      console.error('Drug interaction check error:', error);
      toast.error("Failed to check interactions. Please try again.");
    }
    setIsLoading(false);
  };

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'major':
        return 'bg-destructive text-destructive-foreground';
      case 'moderate':
        return 'bg-warning text-primary-foreground';
      case 'minor':
        return 'bg-warning text-foreground';
      default:
        return 'bg-muted text-muted-foreground';
    }
  };

  return (
    <div className="flex-1 flex flex-col p-6 overflow-hidden">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground">Drug Interaction Checker</h1>
        <p className="text-muted-foreground">Check for potential interactions between medications</p>
      </div>

      <div className="flex gap-6 flex-1 overflow-hidden">
        {/* Left Panel - Input */}
        <div className="w-1/2 flex flex-col">
          <Card className="flex-1 flex flex-col">
            <CardHeader>
              <CardTitle className="text-lg flex items-center gap-2">
                <Pill className="w-5 h-5 text-primary" />
                Medications to Check
              </CardTitle>
            </CardHeader>
            <CardContent className="flex-1 flex flex-col">
              {/* Add medication */}
              <div className="flex gap-2 mb-4">
                <Input
                  placeholder="Enter medication name..."
                  value={currentMed}
                  onChange={(e) => setCurrentMed(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addMedication()}
                />
                <Button variant="outline" onClick={addMedication}>
                  <Plus className="w-4 h-4" />
                </Button>
              </div>

              {/* Medication list */}
              <div className="flex-1 overflow-y-auto space-y-2 mb-4">
                {medications.length > 0 ? (
                  medications.map((med) => (
                    <div
                      key={med}
                      className="flex items-center justify-between p-3 rounded-lg bg-accent/50"
                    >
                      <span className="font-medium text-foreground">{med}</span>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => removeMedication(med)}
                        className="h-8 w-8"
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  ))
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground">
                    <Pill className="w-12 h-12 mb-4 opacity-30" />
                    <p>Add medications to check for interactions</p>
                    <p className="text-sm">You need at least 2 medications</p>
                  </div>
                )}
              </div>

              <Button
                variant="medical"
                onClick={checkInteractions}
                disabled={medications.length < 2 || isLoading}
                className="w-full"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Checking...
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-4 h-4 mr-2" />
                    Check Interactions
                  </>
                )}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Right Panel - Results */}
        <div className="w-1/2 flex flex-col">
          <Card className="flex-1 flex flex-col">
            <CardHeader>
              <CardTitle className="text-lg">Interaction Results</CardTitle>
            </CardHeader>
            <CardContent className="flex-1 overflow-y-auto">
              {result ? (
                result.noInteractions ? (
                  <div className="flex flex-col items-center justify-center h-full text-center">
                    <CheckCircle className="w-16 h-16 text-success mb-4" />
                    <h3 className="text-lg font-semibold text-foreground mb-2">No Interactions Found</h3>
                    <p className="text-muted-foreground max-w-md">
                      No known interactions were found between the selected medications.
                      Always consult clinical resources for comprehensive guidance.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {result.interactions.map((interaction, idx) => (
                      <Card key={idx} className="border-l-4" style={{ 
                        borderLeftColor: interaction.severity === 'major' ? 'hsl(var(--destructive))' : 
                                         interaction.severity === 'moderate' ? 'rgb(249, 115, 22)' : 'rgb(234, 179, 8)'
                      }}>
                        <CardContent className="p-4">
                          <div className="flex items-start justify-between mb-2">
                            <div className="flex gap-2 flex-wrap">
                              {interaction.drugs.map((drug) => (
                                <Badge key={drug} variant="outline">{drug}</Badge>
                              ))}
                            </div>
                            <Badge className={getSeverityColor(interaction.severity)}>
                              {interaction.severity.toUpperCase()}
                            </Badge>
                          </div>
                          <p className="text-sm text-foreground mb-2">{interaction.description}</p>
                          {interaction.recommendation && (
                            <div className="flex items-start gap-2 mt-3 p-2 rounded bg-accent/50">
                              <Info className="w-4 h-4 text-primary mt-0.5 flex-shrink-0" />
                              <p className="text-sm text-muted-foreground">{interaction.recommendation}</p>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )
              ) : (
                <div className="flex flex-col items-center justify-center h-full text-center text-muted-foreground">
                  <AlertTriangle className="w-16 h-16 mb-4 opacity-30" />
                  <p className="text-lg font-medium">No Results Yet</p>
                  <p className="text-sm">Add medications and click "Check Interactions"</p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Disclaimer */}
          <div className="mt-4 p-3 rounded-lg bg-muted/50 border border-border">
            <p className="text-xs text-muted-foreground text-center">
              <strong>Disclaimer:</strong> This tool provides general information and should not replace professional 
              clinical judgment. Always verify interactions with authoritative sources.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
