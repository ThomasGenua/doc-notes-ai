import { useState, useEffect } from "react";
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
import { supabase } from "@/integrations/supabase/client";
import { format, differenceInYears, differenceInDays, subMonths, subYears } from "date-fns";

interface CareGap {
  id: string;
  patientId: string;
  patientName: string;
  gapType: string;
  description: string;
  dueDate?: Date;
  lastCompleted?: Date;
  priority: 'low' | 'medium' | 'high';
  status: 'open' | 'scheduled' | 'completed';
}

interface CareGapsWidgetProps {
  onNavigate?: (view: string, patientId?: string) => void;
  compact?: boolean;
}

export function CareGapsWidget({ onNavigate, compact = false }: CareGapsWidgetProps) {
  const { user } = useAuth();
  const [careGaps, setCareGaps] = useState<CareGap[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (user) {
      analyzeCareGaps();
    }
  }, [user]);

  const analyzeCareGaps = async () => {
    if (!user) return;
    setLoading(true);

    try {
      // Fetch all patients
      const { data: patients } = await supabase
        .from('patients')
        .select('*')
        .eq('physician_id', user.id);

      if (!patients) return;

      // Fetch recent immunizations
      const { data: immunizations } = await supabase
        .from('immunizations')
        .select('*')
        .eq('physician_id', user.id)
        .gte('administered_date', subYears(new Date(), 2).toISOString());

      // Fetch recent vitals
      const { data: vitals } = await supabase
        .from('vitals')
        .select('*')
        .eq('physician_id', user.id)
        .gte('recorded_at', subYears(new Date(), 1).toISOString());

      // Fetch recent appointments (for annual physicals)
      const { data: appointments } = await supabase
        .from('appointments')
        .select('*')
        .eq('physician_id', user.id)
        .eq('appointment_type', 'annual-physical')
        .eq('status', 'completed')
        .gte('scheduled_at', subYears(new Date(), 1).toISOString());

      const gaps: CareGap[] = [];

      patients.forEach(patient => {
        const patientName = `${patient.first_name} ${patient.last_name}`;
        const age = patient.date_of_birth 
          ? differenceInYears(new Date(), new Date(patient.date_of_birth))
          : null;

        // Check for flu vaccine (annual)
        const hasFluVaccine = immunizations?.some(
          i => i.patient_id === patient.id && 
               i.vaccine_name.toLowerCase().includes('flu') &&
               differenceInDays(new Date(), new Date(i.administered_date)) < 365
        );

        if (!hasFluVaccine) {
          gaps.push({
            id: `flu-${patient.id}`,
            patientId: patient.id,
            patientName,
            gapType: 'immunization',
            description: 'Annual flu vaccine due',
            priority: 'medium',
            status: 'open'
          });
        }

        // Check for annual physical
        const hasAnnualPhysical = appointments?.some(
          a => a.patient_id === patient.id
        );

        if (!hasAnnualPhysical && age && age >= 40) {
          gaps.push({
            id: `annual-${patient.id}`,
            patientId: patient.id,
            patientName,
            gapType: 'wellness',
            description: 'Annual wellness visit due',
            priority: age >= 65 ? 'high' : 'medium',
            status: 'open'
          });
        }

        // Check for BP check (every 6 months for patients 40+)
        if (age && age >= 40) {
          const hasRecentBP = vitals?.some(
            v => v.patient_id === patient.id && 
                 v.blood_pressure_systolic &&
                 differenceInDays(new Date(), new Date(v.recorded_at)) < 180
          );

          if (!hasRecentBP) {
            gaps.push({
              id: `bp-${patient.id}`,
              patientId: patient.id,
              patientName,
              gapType: 'screening',
              description: 'Blood pressure check overdue',
              priority: 'medium',
              status: 'open'
            });
          }
        }

        // Check for COVID vaccine
        const hasCovidVaccine = immunizations?.some(
          i => i.patient_id === patient.id && 
               i.vaccine_name.toLowerCase().includes('covid') &&
               differenceInDays(new Date(), new Date(i.administered_date)) < 365
        );

        if (!hasCovidVaccine) {
          gaps.push({
            id: `covid-${patient.id}`,
            patientId: patient.id,
            patientName,
            gapType: 'immunization',
            description: 'COVID-19 booster recommended',
            priority: age && age >= 65 ? 'high' : 'low',
            status: 'open'
          });
        }
      });

      // Sort by priority
      gaps.sort((a, b) => {
        const priorityOrder = { high: 0, medium: 1, low: 2 };
        return priorityOrder[a.priority] - priorityOrder[b.priority];
      });

      setCareGaps(gaps);
    } catch (error) {
      console.error('Error analyzing care gaps:', error);
    } finally {
      setLoading(false);
    }
  };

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
      case 'medium': return 'bg-yellow-500 text-white';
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
              <AlertTriangle className="w-4 h-4 text-yellow-500" />
              Care Gaps
            </span>
            <Badge variant="secondary">{careGaps.length}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading...</p>
          ) : careGaps.length === 0 ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <CheckCircle className="w-4 h-4 text-green-500" />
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
                  <Badge className="bg-yellow-500 text-white">{mediumPriorityCount}</Badge>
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
            <AlertTriangle className="w-6 h-6 text-yellow-500" />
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
            <div className="w-12 h-12 rounded-lg bg-yellow-500/10 flex items-center justify-center">
              <Clock className="w-6 h-6 text-yellow-500" />
            </div>
            <div>
              <p className="text-2xl font-bold">{mediumPriorityCount}</p>
              <p className="text-sm text-muted-foreground">Medium Priority</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="w-12 h-12 rounded-lg bg-green-500/10 flex items-center justify-center">
              <CheckCircle className="w-6 h-6 text-green-500" />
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
      ) : careGaps.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <CheckCircle className="w-12 h-12 text-green-500 mb-4" />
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
                      gap.gapType === 'immunization' ? 'bg-blue-100 dark:bg-blue-900' :
                      gap.gapType === 'wellness' ? 'bg-purple-100 dark:bg-purple-900' :
                      'bg-orange-100 dark:bg-orange-900'
                    }`}>
                      <Icon className={`w-5 h-5 ${
                        gap.gapType === 'immunization' ? 'text-blue-600' :
                        gap.gapType === 'wellness' ? 'text-purple-600' :
                        'text-orange-600'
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
