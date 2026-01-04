import { useState, useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { 
  User, 
  Calendar, 
  AlertTriangle, 
  Pill, 
  Activity,
  FileText
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { format, differenceInYears } from "date-fns";
import { Patient } from "@/types/medical";

interface PatientSummaryCardProps {
  patient: Patient;
  compact?: boolean;
}

interface PatientSummary {
  lastVisit?: Date;
  activeProblems: number;
  activeMedications: number;
  recentNotes: number;
  lastVitals?: {
    bp?: string;
    hr?: number;
    recordedAt: Date;
  };
}

export function PatientSummaryCard({ patient, compact = false }: PatientSummaryCardProps) {
  const [summary, setSummary] = useState<PatientSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchPatientSummary();
  }, [patient.id]);

  const fetchPatientSummary = async () => {
    setLoading(true);
    try {
      // Fetch last appointment
      const { data: appointments } = await supabase
        .from('appointments')
        .select('scheduled_at')
        .eq('patient_id', patient.id)
        .eq('status', 'completed')
        .order('scheduled_at', { ascending: false })
        .limit(1);

      // Fetch active problems count
      const { count: problemsCount } = await supabase
        .from('patient_problems')
        .select('*', { count: 'exact', head: true })
        .eq('patient_id', patient.id)
        .eq('status', 'active');

      // Fetch active prescriptions count
      const { count: medsCount } = await supabase
        .from('prescriptions')
        .select('*', { count: 'exact', head: true })
        .eq('patient_id', patient.id)
        .eq('status', 'active');

      // Fetch recent notes count (last 30 days)
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      
      const { count: notesCount } = await supabase
        .from('patient_notes')
        .select('*', { count: 'exact', head: true })
        .eq('patient_id', patient.id)
        .gte('created_at', thirtyDaysAgo.toISOString());

      // Fetch last vitals
      const { data: vitals } = await supabase
        .from('vitals')
        .select('blood_pressure_systolic, blood_pressure_diastolic, heart_rate, recorded_at')
        .eq('patient_id', patient.id)
        .order('recorded_at', { ascending: false })
        .limit(1);

      setSummary({
        lastVisit: appointments?.[0]?.scheduled_at ? new Date(appointments[0].scheduled_at) : undefined,
        activeProblems: problemsCount || 0,
        activeMedications: medsCount || 0,
        recentNotes: notesCount || 0,
        lastVitals: vitals?.[0] ? {
          bp: vitals[0].blood_pressure_systolic && vitals[0].blood_pressure_diastolic 
            ? `${vitals[0].blood_pressure_systolic}/${vitals[0].blood_pressure_diastolic}`
            : undefined,
          hr: vitals[0].heart_rate || undefined,
          recordedAt: new Date(vitals[0].recorded_at)
        } : undefined
      });
    } catch (error) {
      console.error('Error fetching patient summary:', error);
    } finally {
      setLoading(false);
    }
  };

  const age = patient.dateOfBirth 
    ? differenceInYears(new Date(), patient.dateOfBirth)
    : null;

  if (compact) {
    return (
      <div className="flex items-center gap-3 p-2 rounded-lg bg-muted/50">
        <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
          <User className="w-4 h-4 text-primary" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-medium text-sm truncate">
            {patient.firstName} {patient.lastName}
          </p>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {age && <span>{age}y</span>}
            {patient.gender && <span className="capitalize">{patient.gender}</span>}
            {patient.allergies.length > 0 && (
              <Badge variant="destructive" className="text-xs h-4">
                <AlertTriangle className="w-3 h-3 mr-1" />
                {patient.allergies.length} allergy
              </Badge>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
            <User className="w-6 h-6 text-primary" />
          </div>
          
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <h3 className="font-semibold text-lg">
                {patient.firstName} {patient.lastName}
              </h3>
              {patient.allergies.length > 0 && (
                <Badge variant="destructive">
                  <AlertTriangle className="w-3 h-3 mr-1" />
                  Allergies
                </Badge>
              )}
            </div>
            
            <div className="flex items-center gap-4 text-sm text-muted-foreground mb-3">
              {age && <span>{age} years old</span>}
              {patient.gender && <span className="capitalize">{patient.gender}</span>}
              {patient.phone && <span>{patient.phone}</span>}
            </div>

            {patient.allergies.length > 0 && (
              <div className="mb-3 p-2 bg-destructive/10 rounded-lg">
                <p className="text-xs font-medium text-destructive mb-1">Allergies:</p>
                <div className="flex flex-wrap gap-1">
                  {patient.allergies.map((allergy, i) => (
                    <Badge key={i} variant="outline" className="text-xs border-destructive text-destructive">
                      {allergy}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {loading ? (
              <p className="text-sm text-muted-foreground">Loading summary...</p>
            ) : summary && (
              <div className="grid grid-cols-2 gap-3">
                <div className="flex items-center gap-2 text-sm">
                  <Calendar className="w-4 h-4 text-muted-foreground" />
                  <span>
                    {summary.lastVisit 
                      ? `Last visit: ${format(summary.lastVisit, 'MMM d, yyyy')}`
                      : 'No recent visits'}
                  </span>
                </div>
                
                <div className="flex items-center gap-2 text-sm">
                  <FileText className="w-4 h-4 text-muted-foreground" />
                  <span>{summary.activeProblems} active problems</span>
                </div>
                
                <div className="flex items-center gap-2 text-sm">
                  <Pill className="w-4 h-4 text-muted-foreground" />
                  <span>{summary.activeMedications} medications</span>
                </div>
                
                {summary.lastVitals && (
                  <div className="flex items-center gap-2 text-sm">
                    <Activity className="w-4 h-4 text-muted-foreground" />
                    <span>
                      {summary.lastVitals.bp && `BP: ${summary.lastVitals.bp}`}
                      {summary.lastVitals.bp && summary.lastVitals.hr && ' | '}
                      {summary.lastVitals.hr && `HR: ${summary.lastVitals.hr}`}
                    </span>
                  </div>
                )}
              </div>
            )}

            {patient.currentMedications.length > 0 && (
              <div className="mt-3">
                <p className="text-xs font-medium text-muted-foreground mb-1">Current Medications:</p>
                <div className="flex flex-wrap gap-1">
                  {patient.currentMedications.slice(0, 3).map((med, i) => (
                    <Badge key={i} variant="secondary" className="text-xs">
                      {med}
                    </Badge>
                  ))}
                  {patient.currentMedications.length > 3 && (
                    <Badge variant="secondary" className="text-xs">
                      +{patient.currentMedications.length - 3} more
                    </Badge>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
