import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { 
  AlertTriangle, 
  Calendar, 
  Syringe, 
  Activity,
  CheckCircle,
  Clock,
  ChevronRight
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { fetchCareGaps, type CareGap } from "@/lib/careGaps";

interface CareGapsWidgetProps {
  onNavigate?: (view: string, patientId?: string) => void;
  compact?: boolean;
}

export function CareGapsWidget({ onNavigate, compact = false }: CareGapsWidgetProps) {
  const { user } = useAuth();
  const [careGaps, setCareGaps] = useState<CareGap[]>([]);
  const [loading, setLoading] = useState(true);
  // A failed read used to leave the list empty, which this screen renders as
  // "All patients are up to date on preventive care" — a clinical all-clear
  // asserted from having read nothing.
  const [failed, setFailed] = useState(false);

  // Keyed on the id rather than the user object: `useAuth` hands back a new
  // object on every render, so depending on it re-runs the whole panel scan in
  // a loop.
  const userId = user?.id;
  const analyzeCareGaps = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    const { gaps, error } = await fetchCareGaps(userId);
    setCareGaps(gaps);
    setFailed(Boolean(error));
    setLoading(false);
  }, [userId]);

  useEffect(() => { void analyzeCareGaps(); }, [analyzeCareGaps]);

  const getGapIcon = (gapType: string) => {
    switch (gapType) {
      case 'immunization': return Syringe;
      case 'wellness': return Calendar;
      case 'screening': return Activity;
      default: return AlertTriangle;
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'high': return 'bg-destructive text-destructive-foreground';
      case 'medium': return 'bg-warning text-primary-foreground';
      case 'low': return 'bg-muted text-muted-foreground';
      default: return 'bg-muted text-muted-foreground';
    }
  };

  const highPriorityCount = careGaps.filter(g => g.priority === 'high').length;
  const mediumPriorityCount = careGaps.filter(g => g.priority === 'medium').length;

  if (compact) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium flex items-center justify-between">
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-warning" />
              Care Gaps
            </span>
            <Badge variant="secondary">{careGaps.length}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading...</p>
          ) : failed ? (
            <div className="flex items-center gap-2 text-sm text-destructive">
              <AlertTriangle className="w-4 h-4" />
              Could not check
            </div>
          ) : careGaps.length === 0 ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <CheckCircle className="w-4 h-4 text-success" />
              No care gaps identified
            </div>
          ) : (
            <div className="space-y-2">
              {highPriorityCount > 0 && (
                <div className="flex items-center gap-2 text-sm">
                  <Badge className="bg-destructive text-destructive-foreground">{highPriorityCount}</Badge>
                  <span>high priority</span>
                </div>
              )}
              {mediumPriorityCount > 0 && (
                <div className="flex items-center gap-2 text-sm">
                  <Badge className="bg-warning text-primary-foreground">{mediumPriorityCount}</Badge>
                  <span>medium priority</span>
                </div>
              )}
              <Button 
                variant="ghost" 
                size="sm" 
                className="w-full mt-2"
                onClick={() => onNavigate?.('care-gaps')}
              >
                View All
                <ChevronRight className="w-4 h-4 ml-1" />
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <AlertTriangle className="w-6 h-6 text-warning" />
            Care Gaps
          </h1>
          <p className="text-muted-foreground mt-1">
            Preventive care recommendations for your patients
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right">
            <p className="text-2xl font-bold text-foreground">{careGaps.length}</p>
            <p className="text-sm text-muted-foreground">Open gaps</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="w-12 h-12 rounded-lg bg-destructive/10 flex items-center justify-center">
              <AlertTriangle className="w-6 h-6 text-destructive" />
            </div>
            <div>
              <p className="text-2xl font-bold">{highPriorityCount}</p>
              <p className="text-sm text-muted-foreground">High Priority</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="w-12 h-12 rounded-lg bg-warning/10 flex items-center justify-center">
              <Clock className="w-6 h-6 text-warning" />
            </div>
            <div>
              <p className="text-2xl font-bold">{mediumPriorityCount}</p>
              <p className="text-sm text-muted-foreground">Medium Priority</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="w-12 h-12 rounded-lg bg-success/10 flex items-center justify-center">
              <CheckCircle className="w-6 h-6 text-success" />
            </div>
            <div>
              <p className="text-2xl font-bold">{careGaps.filter(g => g.priority === 'low').length}</p>
              <p className="text-sm text-muted-foreground">Low Priority</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {loading ? (
        <div className="text-center py-8 text-muted-foreground">Loading...</div>
      ) : failed ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <AlertTriangle className="w-12 h-12 text-destructive mb-4" />
            <h3 className="font-semibold text-lg">Could not read your panel</h3>
            <p className="text-muted-foreground text-center max-w-md">
              No gaps were computed. This is not a statement that your patients are up to date.
            </p>
            <Button variant="outline" className="mt-4" onClick={() => void analyzeCareGaps()}>Retry</Button>
          </CardContent>
        </Card>
      ) : careGaps.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <CheckCircle className="w-12 h-12 text-success mb-4" />
            <h3 className="font-semibold text-lg">No care gaps identified</h3>
            <p className="text-muted-foreground">All patients are up to date on preventive care</p>
          </CardContent>
        </Card>
      ) : (
        <ScrollArea className="h-[calc(100vh-400px)]">
          <div className="space-y-2">
            {careGaps.map((gap) => {
              const Icon = getGapIcon(gap.gapType);
              return (
                <Card 
                  key={gap.id}
                  className="cursor-pointer hover:bg-accent/50 transition-colors"
                  onClick={() => onNavigate?.('patient-detail', gap.patientId)}
                >
                  <CardContent className="flex items-center gap-4 p-4">
                    <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                      gap.gapType === 'immunization' ? 'bg-info/10' :
                      gap.gapType === 'wellness' ? 'bg-info/10' :
                      'bg-warning/10'
                    }`}>
                      <Icon className={`w-5 h-5 ${
                        gap.gapType === 'immunization' ? 'text-info' :
                        gap.gapType === 'wellness' ? 'text-info' :
                        'text-warning'
                      }`} />
                    </div>
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{gap.patientName}</span>
                        <Badge className={getPriorityColor(gap.priority)}>{gap.priority}</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">{gap.description}</p>
                    </div>
                    <Button 
                      variant="outline" 
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNavigate?.('appointment-form');
                      }}
                    >
                      Schedule
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
