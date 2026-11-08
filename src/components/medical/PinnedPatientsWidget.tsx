import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Star, User } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Patient, ViewType } from "@/types/medical";
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { patientFromRow } from '@/lib/patientRows';

interface PinnedPatientsWidgetProps {
  onNavigate: (view: ViewType) => void;
  onSelectPatient?: (patient: Patient) => void;
}

export function PinnedPatientsWidget({ onNavigate, onSelectPatient }: PinnedPatientsWidgetProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [pinnedPatients, setPinnedPatients] = useState<Patient[]>([]);

  useEffect(() => {
    if (user) fetchPinnedPatients();
  }, [user]);

  const fetchPinnedPatients = async () => {
    if (!user) return;

    const { data: pinnedData, error: pinnedError } = await supabase
      .from('pinned_patients')
      .select('patient_id')
      .eq('physician_id', user.id)
      .order('pinned_at', { ascending: false })
      // More than are shown: archived favourites are dropped below and the
      // five that remain should still be five.
      .limit(25);
    if (pinnedError) {
      console.error('Error loading favourite patients:', pinnedError);
      return;
    }

    if (pinnedData && pinnedData.length > 0) {
      const patientIds = pinnedData.map(p => p.patient_id);
      // Active charts only: a favourite that has since been archived is not a
      // patient to open from the dashboard, and the row it opens with has to
      // carry the same state (archived, legal hold, retention) as the list's.
      const { data: patients, error } = await supabase
        .from('patients')
        .select('*')
        .in('id', patientIds)
        .is('archived_at', null);
      if (error) {
        console.error('Error loading favourite patients:', error);
        return;
      }

      // Maintain the order from pinned_patients
      const orderedPatients = patientIds
        .map(id => patients?.find(p => p.id === id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p))
        .map((p) => patientFromRow(p as unknown as Parameters<typeof patientFromRow>[0]))
        .slice(0, 5);
      setPinnedPatients(orderedPatients);
    } else {
      setPinnedPatients([]);
    }
  };

  if (pinnedPatients.length === 0) {
    return null;
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-lg flex items-center gap-2">
          <Star className="w-5 h-5 fill-primary text-primary" />
          {ui("Favorite Patients")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          {pinnedPatients.map((patient) => (
            <div
              key={patient.id}
              className="flex items-center gap-3 p-3 rounded-lg bg-muted/50 hover:bg-muted cursor-pointer transition-colors"
              onClick={() => onSelectPatient?.(patient)}
            >
              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
                <User className="w-4 h-4 text-primary" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground truncate">
                  {patient.lastName}, {patient.firstName}
                </p>
                {patient.phone && (
                  <p className="text-xs text-muted-foreground truncate">
                    {patient.phone}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
        <Button 
          variant="ghost" 
          size="sm" 
          className="w-full mt-2" 
          onClick={() => onNavigate('patients')}
        >
          {ui("View all patients")}
        </Button>
      </CardContent>
    </Card>
  );
}
