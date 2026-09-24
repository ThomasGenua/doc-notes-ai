import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Pill, RefreshCw, AlertCircle, Calendar } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { format, addDays, isBefore } from "date-fns";
import { isViewEnabled } from "@/lib/viewReadiness";
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface RenewalItem {
  id: string;
  patientName: string;
  medicationName: string;
  dosage: string;
  refillsRemaining: number;
  expirationDate?: Date;
  reason: 'no-refills' | 'expiring-soon';
}

interface PrescriptionRenewalQueueProps {
  onNavigate: (view: string) => void;
}

export function PrescriptionRenewalQueue({ onNavigate }: PrescriptionRenewalQueueProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [renewalItems, setRenewalItems] = useState<RenewalItem[]>([]);


  useEffect(() => {
    if (user) fetchRenewals();
  }, [user]);


  const fetchRenewals = async () => {
    if (!user) return;

    const { data } = await supabase
      .from('prescriptions')
      .select('*')
      .eq('physician_id', user.id)
      .neq('status', 'discontinued')
      .order('created_at', { ascending: false });

    if (data) {
      const thirtyDaysFromNow = addDays(new Date(), 30);
      const items: RenewalItem[] = [];

      data.forEach((rx: any) => {
        const expirationDate = rx.expiration_date ? new Date(rx.expiration_date) : undefined;
        const refillsRemaining = rx.refills_remaining ?? rx.refills ?? 0;

        // Check if no refills remaining
        if (refillsRemaining <= 0 && rx.status !== 'discontinued') {
          items.push({
            id: rx.id,
            patientName: rx.patient_name,
            medicationName: rx.medication_name,
            dosage: rx.dosage,
            refillsRemaining,
            expirationDate,
            reason: 'no-refills',
          });
        }
        // Check if expiring soon (within 30 days)
        else if (expirationDate && isBefore(expirationDate, thirtyDaysFromNow) && !isBefore(expirationDate, new Date())) {
          items.push({
            id: rx.id,
            patientName: rx.patient_name,
            medicationName: rx.medication_name,
            dosage: rx.dosage,
            refillsRemaining,
            expirationDate,
            reason: 'expiring-soon',
          });
        }
      });

      setRenewalItems(items.slice(0, 5));
    }
  };

  if (renewalItems.length === 0) {
    return null;
  }

  // Not rendered when `prescriptions` is not in this build — the whole widget is a
  // doorway into that screen. The gate sits AFTER every hook and every
  // declaration, deliberately, and the history is worth its four lines:
  // above the hooks it made every hook conditional (rules-of-hooks), and
  // above the fetch declarations it left the mounted effect calling a
  // const that never initialized — the dashboard crashed with a TDZ error
  // in the shipped build. Returning null HERE is the only safe row.
  if (!isViewEnabled('prescriptions')) return null;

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
              className="flex items-center gap-3 p-3 rounded-lg bg-warning dark:bg-warning/10 border border-warning dark:border-warning cursor-pointer hover:bg-warning dark:hover:bg-warning/10 transition-colors"
              onClick={() => onNavigate('prescriptions')}
            >
              <div className="w-8 h-8 rounded-lg bg-warning/10 flex items-center justify-center">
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
                  : item.expirationDate && ui('Exp {date}', { date: format(item.expirationDate, 'MMM d') })}
              </Badge>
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
