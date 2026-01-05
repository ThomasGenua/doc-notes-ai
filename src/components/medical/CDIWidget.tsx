import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Textarea } from '@/components/ui/textarea';
import { Brain, AlertTriangle, CheckCircle, Lightbulb, Loader2, RefreshCw } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

interface CDISuggestion {
  type: 'specificity' | 'missing_diagnosis' | 'hcc' | 'coding';
  severity: 'info' | 'warning' | 'critical';
  current: string;
  suggested: string;
  rationale: string;
  icd10?: string;
}

interface CDIWidgetProps {
  noteContent?: string;
  patientId?: string;
  onApplySuggestion?: (suggestion: CDISuggestion) => void;
}

export function CDIWidget({ noteContent = '', patientId, onApplySuggestion }: CDIWidgetProps) {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [suggestions, setSuggestions] = useState<CDISuggestion[]>([]);
  const [customNote, setCustomNote] = useState(noteContent);

  const analyzeClinicalNote = async () => {
    const textToAnalyze = customNote || noteContent;
    if (!textToAnalyze.trim()) {
      toast.error('Please enter clinical note content to analyze');
      return;
    }

    setIsAnalyzing(true);
    try {
      const { data, error } = await supabase.functions.invoke('clinical-documentation', {
        body: { 
          noteContent: textToAnalyze,
          patientId 
        }
      });

      if (error) throw error;

      setSuggestions(data.suggestions || []);
      
      if (data.suggestions?.length === 0) {
        toast.success('Documentation looks complete! No suggestions found.');
      } else {
        toast.success(`Found ${data.suggestions.length} improvement suggestions`);
      }
    } catch (error) {
      console.error('CDI analysis error:', error);
      toast.error('Failed to analyze clinical documentation');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const getSeverityIcon = (severity: string) => {
    switch (severity) {
      case 'critical':
        return <AlertTriangle className="h-4 w-4 text-destructive" />;
      case 'warning':
        return <Lightbulb className="h-4 w-4 text-amber-500" />;
      default:
        return <CheckCircle className="h-4 w-4 text-primary" />;
    }
  };

  const getSeverityBadge = (severity: string) => {
    switch (severity) {
      case 'critical':
        return <Badge variant="destructive">Critical</Badge>;
      case 'warning':
        return <Badge className="bg-amber-500">Warning</Badge>;
      default:
        return <Badge variant="secondary">Info</Badge>;
    }
  };

  const getTypeLabel = (type: string) => {
    switch (type) {
      case 'specificity':
        return 'Specificity';
      case 'missing_diagnosis':
        return 'Missing Dx';
      case 'hcc':
        return 'HCC/RAF';
      case 'coding':
        return 'Coding';
      default:
        return type;
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg flex items-center gap-2">
          <Brain className="h-5 w-5 text-primary" />
          Clinical Documentation Improvement
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!noteContent && (
          <Textarea
            placeholder="Paste clinical note content here for analysis..."
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
            className="min-h-[100px]"
          />
        )}

        <Button 
          onClick={analyzeClinicalNote} 
          disabled={isAnalyzing}
          className="w-full"
        >
          {isAnalyzing ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Analyzing...
            </>
          ) : (
            <>
              <RefreshCw className="h-4 w-4 mr-2" />
              Analyze Documentation
            </>
          )}
        </Button>

        {suggestions.length > 0 && (
          <ScrollArea className="h-[300px]">
            <div className="space-y-3">
              {suggestions.map((suggestion, index) => (
                <Card key={index} className="p-3">
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2">
                      {getSeverityIcon(suggestion.severity)}
                      <Badge variant="outline">{getTypeLabel(suggestion.type)}</Badge>
                    </div>
                    {getSeverityBadge(suggestion.severity)}
                  </div>

                  <div className="space-y-2 text-sm">
                    <div>
                      <span className="text-muted-foreground">Current: </span>
                      <span className="line-through">{suggestion.current}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Suggested: </span>
                      <span className="font-medium text-primary">{suggestion.suggested}</span>
                      {suggestion.icd10 && (
                        <Badge variant="outline" className="ml-2 text-xs">
                          {suggestion.icd10}
                        </Badge>
                      )}
                    </div>
                    <p className="text-muted-foreground text-xs">{suggestion.rationale}</p>
                  </div>

                  {onApplySuggestion && (
                    <Button 
                      size="sm" 
                      variant="outline" 
                      className="mt-2 w-full"
                      onClick={() => onApplySuggestion(suggestion)}
                    >
                      Apply Suggestion
                    </Button>
                  )}
                </Card>
              ))}
            </div>
          </ScrollArea>
        )}

        {!isAnalyzing && suggestions.length === 0 && (noteContent || customNote) && (
          <p className="text-sm text-muted-foreground text-center py-4">
            Click "Analyze Documentation" to get AI-powered suggestions
          </p>
        )}
      </CardContent>
    </Card>
  );
}
