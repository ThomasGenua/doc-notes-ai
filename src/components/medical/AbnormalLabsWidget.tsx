import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FlaskConical, AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { format, subDays } from "date-fns";
import { isViewEnabled } from "@/lib/viewReadiness";
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface AbnormalLab {
  id: string;
  patientName: string;
  testName: string;
  value: number;
  unit: string;
  testDate: Date;
}

interface AbnormalLabsWidgetProps {
  onNavigate: (view: string) => void;
}

export function AbnormalLabsWidget({ onNavigate }: AbnormalLabsWidgetProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [abnormalLabs, setAbnormalLabs] = useState<AbnormalLab[]>([]);


  useEffect(() => {
    if (user) fetchAbnormalLabs();
  }, [user]);


  const fetchAbnormalLabs = async () => {
    if (!user) return;

    const sevenDaysAgo = subDays(new Date(), 7);
    const { data } = await supabase
      .from('lab_results')
      .select('*')
      .eq('physician_id', user.id)
      .eq('is_abnormal', true)
      .gte('test_date', sevenDaysAgo.toISOString().split('T')[0])
      .order('test_date', { ascending: false })
      .limit(5);

    if (data) {
      setAbnormalLabs(data.map(l => ({
        id: l.id,
        patientName: l.patient_name,
        testName: l.test_name,
        value: l.value || 0,
        unit: l.unit || '',
        testDate: new Date(l.test_date),
      })));
    }
  };

  if (abnormalLabs.length === 0) {
    return null;
  }

  // Not rendered when `labs` is not in this build — the whole widget is a
  // doorway into that screen. The gate sits AFTER every hook and every
  // declaration, deliberately, and the history is worth its four lines:
  // above the hooks it made every hook conditional (rules-of-hooks), and
  // above the fetch declarations it left the mounted effect calling a
  // const that never initialized — the dashboard crashed with a TDZ error
  // in the shipped build. Returning null HERE is the only safe row.
  if (!isViewEnabled('labs')) return null;

  return (
    <Card className="border-destructive/20">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-lg flex items-center gap-2">
          <AlertTriangle className="w-5 h-5 text-destructive" />
          {ui("Abnormal Labs")}
        </CardTitle>
        <Badge variant="destructive">{abnormalLabs.length}</Badge>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          {abnormalLabs.map((lab) => (
            <div
              key={lab.id}
              className="flex items-center gap-3 p-3 rounded-lg bg-destructive/5 border border-destructive/10 cursor-pointer hover:bg-destructive/10 transition-colors"
              onClick={() => onNavigate('labs')}
            >
              <div className="w-8 h-8 rounded-lg bg-destructive/10 flex items-center justify-center">
                <FlaskConical className="w-4 h-4 text-destructive" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground truncate">
                  {lab.testName}
                </p>
                <p className="text-xs text-muted-foreground truncate">
                  {lab.patientName}
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-bold text-destructive">
                  {lab.value} {lab.unit}
                </p>
                <p className="text-xs text-muted-foreground">
                  {format(lab.testDate, 'MMM d')}
                </p>
              </div>
            </div>
          ))}
        </div>
        <Button 
          variant="ghost" 
          size="sm" 
          className="w-full mt-2" 
          onClick={() => onNavigate('labs')}
        >
          {ui("View all lab results")}
        </Button>
      </CardContent>
    </Card>
  );
}
