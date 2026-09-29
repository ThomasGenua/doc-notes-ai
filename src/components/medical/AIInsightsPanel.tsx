import { useState, useEffect } from "react";
import { Brain, Loader2, RefreshCw, AlertTriangle, Lightbulb, Pill, TestTube, Calendar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { supabase } from "@/integrations/supabase/client";

interface PatientData {
  /**
   * Not used in the prompt — it names the patient in the PHI disclosure the
   * edge function records before sending this to the model gateway.
   */
  id?: string;
  name: string;
  age?: number;
  gender?: string;
  allergies?: string[];
  medications?: string[];
  problems?: string[];
  recentLabs?: Array<{ name: string; value: number; unit?: string; isAbnormal?: boolean }>;
  vitals?: { bp?: string; hr?: string; weight?: string };
  lastVisit?: string;
}

interface AIInsightsPanelProps {
  patient: PatientData;
}

export function AIInsightsPanel({ patient }: AIInsightsPanelProps) {
  const { toast } = useToast();
  const ui = useUiTranslation();
  const [suggestions, setSuggestions] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);

  const fetchSuggestions = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('treatment-suggestions', {
        body: { patient },
      });

      if (error) throw error;

      // Only the model's text is kept here. An empty answer is said below, in
      // the interface language, rather than stored as if the model wrote it.
      setSuggestions(data?.suggestions || "");
      setHasLoaded(true);
    } catch (error) {
      console.error('Error fetching suggestions:', error);
      // The server says why it refused — the function is off for this clinic,
      // consent is missing, the gateway is down — and that is what the
      // clinician can act on, so it is shown rather than a generic failure.
      const reason = (error as { message?: unknown } | null)?.message;
      toast({
        title: ui("Failed to load insights"),
        description: typeof reason === 'string' && reason.trim() ? reason : ui("Could not generate AI recommendations."),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  // Parse suggestions into sections
  const parseSuggestions = (text: string) => {
    const sections: Array<{ title: string; icon: typeof Pill; items: string[] }> = [];
    
    // Simple parsing - split by numbered items or headers
    const lines = text.split('\n').filter(l => l.trim());
    let currentSection = { title: ui('Recommendations'), icon: Lightbulb, items: [] as string[] };
    
    lines.forEach(line => {
      const trimmed = line.trim();
      
      // Check for section headers
      if (trimmed.toLowerCase().includes('medication')) {
        if (currentSection.items.length > 0) sections.push(currentSection);
        currentSection = { title: ui('Medication Recommendations'), icon: Pill, items: [] };
      } else if (trimmed.toLowerCase().includes('lab') || trimmed.toLowerCase().includes('test')) {
        if (currentSection.items.length > 0) sections.push(currentSection);
        currentSection = { title: ui('Recommended Labs/Tests'), icon: TestTube, items: [] };
      } else if (trimmed.toLowerCase().includes('follow') || trimmed.toLowerCase().includes('monitor')) {
        if (currentSection.items.length > 0) sections.push(currentSection);
        currentSection = { title: ui('Follow-up & Monitoring'), icon: Calendar, items: [] };
      } else if (trimmed.toLowerCase().includes('alert') || trimmed.toLowerCase().includes('urgent')) {
        if (currentSection.items.length > 0) sections.push(currentSection);
        currentSection = { title: ui('Clinical Alerts'), icon: AlertTriangle, items: [] };
      } else if (trimmed && !trimmed.startsWith('#')) {
        currentSection.items.push(trimmed);
      }
    });
    
    if (currentSection.items.length > 0) sections.push(currentSection);
    
    return sections.length > 0 ? sections : [{ title: ui('AI Insights'), icon: Lightbulb, items: lines }];
  };

  const sections = suggestions
    ? parseSuggestions(suggestions)
    : hasLoaded
      ? [{ title: ui('AI Insights'), icon: Lightbulb, items: [ui('No suggestions available.')] }]
      : [];

  return (
    <Card className="border-primary/20 bg-gradient-to-br from-primary/5 to-transparent">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Brain className="w-5 h-5 text-primary" />
            {ui("AI Clinical Insights")}
          </CardTitle>
          <Button 
            variant="ghost" 
            size="sm" 
            onClick={fetchSuggestions}
            disabled={loading}
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {!hasLoaded && !loading ? (
          <div className="text-center py-6">
            <Brain className="w-12 h-12 mx-auto text-muted-foreground/50 mb-3" />
            <p className="text-sm text-muted-foreground mb-3">
              {ui("Get AI-powered treatment recommendations based on this patient's clinical data.")}
            </p>
            <Button variant="medical" onClick={fetchSuggestions}>
              {ui("Generate Insights")}
            </Button>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="w-6 h-6 animate-spin text-primary mr-2" />
            <span className="text-sm text-muted-foreground">{ui("Analyzing patient data...")}</span>
          </div>
        ) : (
          <div className="space-y-4">
            {sections.map((section, idx) => {
              const Icon = section.icon;
              return (
                <div key={idx} className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Icon className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm font-medium">{section.title}</span>
                  </div>
                  <div className="pl-6 space-y-1">
                    {section.items.slice(0, 5).map((item, i) => (
                      <p key={i} className="text-sm text-muted-foreground leading-relaxed">
                        {item}
                      </p>
                    ))}
                  </div>
                </div>
              );
            })}
            
            <div className="pt-3 border-t border-border">
              <p className="text-xs text-muted-foreground italic">
                {ui("AI-generated suggestions for clinical decision support. Always verify with current guidelines.")}
              </p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
