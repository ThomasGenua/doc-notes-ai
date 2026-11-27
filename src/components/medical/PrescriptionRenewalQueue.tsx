import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RefreshCw, AlertCircle, Calendar } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import {addCalendarDays,clinicTodayDate} from '@/lib/followUpDates';
import { isViewEnabled } from "@/lib/viewReadiness";
import { useUiTranslation } from '@/hooks/useUiTranslation';
import {RefillReview} from './RefillReview';

interface RenewalItem {
  id: string;
  patientId: string | null;
  patientName: string;
  medicationName: string;
  dosage: string;
  refillsRemaining: number | null;
  expirationDate?: string;
  reason: 'no-refills' | 'expiring-soon';
}

interface PrescriptionRenewalQueueProps {
  onNavigate: (view: string) => void;
}

export function PrescriptionRenewalQueue({ onNavigate }: PrescriptionRenewalQueueProps) {
  const { user } = useAuth();
  return user&&isViewEnabled('prescriptions')?<Renewals key={user.id} physicianId={user.id} onNavigate={onNavigate}/>:null;
}
function Renewals({physicianId,onNavigate}:PrescriptionRenewalQueueProps&{physicianId:string}){
  const ui = useUiTranslation();
  const [renewalItems, setRenewalItems] = useState<RenewalItem[]>([]);


  useEffect(() => {
    let current=true;
    void (async()=>{
    const { data } = await api
      .from('prescriptions')
      .select('*')
      .eq('physician_id', physicianId)
      .neq('status', 'discontinued')
      .order('created_at', { ascending: false });

    if (data&&current) {
      const today=clinicTodayDate(),thirtyDaysFromNow=addCalendarDays(today,30);
      const items: RenewalItem[] = [];

      data.forEach((rx) => {
        const expirationDate = rx.expiration_date?.slice(0,10);
        const refillsRemaining = rx.refills_remaining ?? null; // the original authorization is not a remaining count

        // Check if no refills remaining
        if (refillsRemaining != null && refillsRemaining <= 0 && rx.status !== 'discontinued') {
          items.push({
            id: rx.id,
            patientName: rx.patient_name,
            medicationName: rx.medication_name,
            dosage: rx.dosage,
            refillsRemaining,
            expirationDate,
            reason: 'no-refills',
            patientId: rx.patient_id,
          });
        }
        // Check if expiring soon (within 30 days)
        else if (expirationDate && expirationDate>=today && expirationDate<=thirtyDaysFromNow) {
          items.push({
            id: rx.id,
            patientName: rx.patient_name,
            medicationName: rx.medication_name,
            dosage: rx.dosage,
            refillsRemaining,
            expirationDate,
            reason: 'expiring-soon',
            patientId: rx.patient_id,
          });
        }
      });

      setRenewalItems(items.slice(0, 5));
    }
    })();
    return ()=>{current=false;};
  }, [physicianId]);

  if (renewalItems.length === 0) {
    return null;
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-lg flex items-center gap-2">
          <RefreshCw className="w-5 h-5 text-warning" />
          {ui("Prescription Renewals")}
        </CardTitle>
        <Badge variant="secondary">{renewalItems.length}</Badge>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          {renewalItems.map((item) => (
            <div
              key={item.id}
              className="space-y-2 p-3 rounded-lg bg-warning dark:bg-warning/10 border border-warning dark:border-warning"
            >
              <div className="flex items-center gap-3"><div className="w-8 h-8 rounded-lg bg-warning/10 flex items-center justify-center">
                {item.reason === 'no-refills' ? (
                  <AlertCircle className="w-4 h-4 text-warning" />
                ) : (
                  <Calendar className="w-4 h-4 text-warning" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground truncate">
                  {item.medicationName} {item.dosage}
                </p>
                <p className="text-xs text-muted-foreground truncate">
                  {item.patientName}
                </p>
              </div>
              <Badge variant="outline" className="text-warning border-warning text-xs">
                {item.reason === 'no-refills'
                  ? ui('No refills')
                  : item.expirationDate && ui('Exp {date}', { date: item.expirationDate })}
              </Badge></div>
              {item.patientId&&<RefillReview kind="prescription" sourceId={item.id} patientId={item.patientId}/>}
            </div>
          ))}
        </div>
        <Button 
          variant="ghost" 
          size="sm" 
          className="w-full mt-2" 
          onClick={() => onNavigate('prescriptions')}
        >
          {ui("View all prescriptions")}
        </Button>
      </CardContent>
    </Card>
  );
}
