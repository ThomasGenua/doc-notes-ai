import { useState } from 'react';
import { Stethoscope, AlertTriangle, Loader2, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { CitationList, type Citation } from './CitationList';
import { useVerifiedCitations } from '@/hooks/useVerifiedCitations';

interface Diagnosis {
  name: string;
  probability: 'high' | 'moderate' | 'low';
  reasoning: string;
  redFlags: string[];
  suggestedWorkup: string[];
}

interface DifferentialDiagnosisWidgetProps {
  patientContext?: {
    age?: number;
    gender?: string;
    medicalHistory?: string[];
    currentMedications?: string[];
  };
}

export function DifferentialDiagnosisWidget({ patientContext }: DifferentialDiagnosisWidgetProps) {
  const { toast } = useToast();
  const [symptoms, setSymptoms] = useState('');
  const [loading, setLoading] = useState(false);
  const [differentials, setDifferentials] = useState<Diagnosis[]>([]);
  const { citations, verifying: verifyingCitations, receive: receiveCitations, reset: resetCitations } = useVerifiedCitations();
  const [expandedDx, setExpandedDx] = useState<string | null>(null);

  const generateDifferential = async () => {
    if (!symptoms.trim()) {
      toast({ title: 'Enter Symptoms', description: 'Please describe the symptoms to generate a differential.', variant: 'destructive' });
      return;
    }

    setLoading(true);
    setDifferentials([]);
    resetCitations();

    try {
      const contextInfo = patientContext ? `
Patient Demographics:
- Age: ${patientContext.age || 'Unknown'}
- Gender: ${patientContext.gender || 'Unknown'}
- Medical History: ${patientContext.medicalHistory?.join(', ') || 'None documented'}
- Current Medications: ${patientContext.currentMedications?.join(', ') || 'None documented'}
` : '';

      const { data, error } = await supabase.functions.invoke('differential-diagnosis', {
        body: { 
          symptoms,
          patientContext: contextInfo,
        },
      });

      if (error) throw error;

      if (data?.differentials) {
        setDifferentials(data.differentials);
        void receiveCitations(Array.isArray(data.citations) ? data.citations : []);
      } else {
        throw new Error('Invalid response from AI');
      }
    } catch (error) {
      console.error('Differential diagnosis error:', error);
      toast({ 
        title: 'Error', 
        description: 'Failed to generate differential diagnosis. Please try again.', 
        variant: 'destructive' 
      });
    } finally {
      setLoading(false);
    }
  };

  const getProbabilityColor = (prob: string): string => {
    switch (prob) {
      case 'high': return 'bg-destructive/10 text-destructive border-destructive/30';
      case 'moderate': return 'bg-warning text-warning dark:bg-warning/10 dark:text-warning border-warning';
      case 'low': return 'bg-success text-success dark:bg-success/10 dark:text-success border-success';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  return (
    <Card className="border border-border shadow-card">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Stethoscope className="w-5 h-5 text-primary" />
          AI Differential Diagnosis
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Textarea
            value={symptoms}
            onChange={(e) => setSymptoms(e.target.value)}
            placeholder="Describe the patient's symptoms, duration, and relevant findings...

Example: 45yo male with 3 days of sharp chest pain worse with deep breathing, low grade fever, dry cough. History of recent URI."
            className="min-h-[100px] resize-none"
          />
          <Button 
            onClick={generateDifferential} 
            disabled={loading || !symptoms.trim()}
            className="w-full"
            variant="medical"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Analyzing...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4 mr-2" />
                Generate Differential
              </>
            )}
          </Button>
        </div>

        {differentials.length > 0 && (
          <div className="space-y-3 pt-2">
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" />
              AI-generated suggestions. Clinical judgment required.
            </p>
            
            {differentials.map((dx, index) => (
              <Collapsible
                key={dx.name}
                open={expandedDx === dx.name}
                onOpenChange={(open) => setExpandedDx(open ? dx.name : null)}
              >
                <div className={cn(
                  "border rounded-lg overflow-hidden",
                  getProbabilityColor(dx.probability)
                )}>
                  <CollapsibleTrigger className="w-full p-3 flex items-center justify-between hover:bg-accent/50 transition-colors">
                    <div className="flex items-center gap-3">
                      <span className="w-6 h-6 rounded-full bg-background flex items-center justify-center text-sm font-medium">
                        {index + 1}
                      </span>
                      <span className="font-medium">{dx.name}</span>
                      <Badge variant="outline" className="text-xs capitalize">
                        {dx.probability} probability
                      </Badge>
                    </div>
                    {expandedDx === dx.name ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </CollapsibleTrigger>
                  
                  <CollapsibleContent>
                    <div className="p-3 pt-0 space-y-3 bg-background/50">
                      <div>
                        <p className="text-xs font-medium text-muted-foreground mb-1">Reasoning</p>
                        <p className="text-sm">{dx.reasoning}</p>
                      </div>
                      
                      {dx.redFlags.length > 0 && (
                        <div>
                          <p className="text-xs font-medium text-destructive mb-1 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            Red Flags to Watch
                          </p>
                          <ul className="text-sm space-y-1">
                            {dx.redFlags.map((flag, i) => (
                              <li key={i} className="flex items-start gap-2">
                                <span className="text-destructive">•</span>
                                {flag}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      
                      {dx.suggestedWorkup.length > 0 && (
                        <div>
                          <p className="text-xs font-medium text-primary mb-1">Suggested Workup</p>
                          <div className="flex flex-wrap gap-1">
                            {dx.suggestedWorkup.map((item, i) => (
                              <Badge key={i} variant="secondary" className="text-xs">
                                {item}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </CollapsibleContent>
                </div>
              </Collapsible>
            ))}
            <CitationList citations={citations} verifying={verifyingCitations} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
