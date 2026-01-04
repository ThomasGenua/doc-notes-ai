import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Pill, RefreshCw, AlertCircle, CheckCircle, Clock } from 'lucide-react';
import { format } from 'date-fns';
import { useToast } from '@/hooks/use-toast';

interface PatientPortalMedicationsProps {
  patientId: string;
}

interface Prescription {
  id: string;
  medication_name: string;
  dosage: string;
  frequency: string;
  instructions: string | null;
  refills_remaining: number;
  status: string;
  created_at: string;
  expiration_date: string | null;
}

export default function PatientPortalMedications({ patientId }: PatientPortalMedicationsProps) {
  const [prescriptions, setPrescriptions] = useState<Prescription[]>([]);
  const [loading, setLoading] = useState(true);
  const [requesting, setRequesting] = useState<string | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    fetchPrescriptions();
  }, [patientId]);

  const fetchPrescriptions = async () => {
    setLoading(true);
    const { data } = await supabase
      .from('prescriptions')
      .select('*')
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false });

    setPrescriptions(data || []);
    setLoading(false);
  };

  const handleRequestRefill = async (prescription: Prescription) => {
    setRequesting(prescription.id);

    // Create a portal message for refill request - get physician_id first
    const { data: rxData } = await supabase
      .from('prescriptions')
      .select('physician_id')
      .eq('id', prescription.id)
      .single();

    const { error } = await supabase.from('portal_messages').insert({
      patient_id: patientId,
      physician_id: rxData?.physician_id,
      subject: `Refill Request: ${prescription.medication_name}`,
      content: `Patient is requesting a refill for ${prescription.medication_name} ${prescription.dosage}. Current refills remaining: ${prescription.refills_remaining}.`,
      sender_type: 'patient',
    });

    if (error) {
      toast({
        title: 'Error',
        description: 'Failed to submit refill request.',
        variant: 'destructive',
      });
    } else {
      toast({
        title: 'Refill Requested',
        description: 'Your refill request has been sent to your care team.',
      });
    }

    setRequesting(null);
  };

  const activePrescriptions = prescriptions.filter(p => p.status === 'active');
  const inactivePrescriptions = prescriptions.filter(p => p.status !== 'active');

  if (loading) {
    return <div className="text-center py-8 text-muted-foreground">Loading medications...</div>;
  }

  return (
    <div className="space-y-6">
      {/* Active Medications */}
      <div>
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <CheckCircle className="w-5 h-5 text-green-500" />
          Active Medications ({activePrescriptions.length})
        </h2>
        
        {activePrescriptions.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center">
              <Pill className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
              <p className="text-muted-foreground">No active medications</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {activePrescriptions.map((rx) => (
              <Card key={rx.id}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between">
                    <div className="flex gap-4">
                      <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                        <Pill className="w-6 h-6 text-primary" />
                      </div>
                      <div>
                        <h3 className="font-medium">{rx.medication_name}</h3>
                        <p className="text-sm text-muted-foreground">{rx.dosage}</p>
                        <p className="text-sm text-muted-foreground">{rx.frequency}</p>
                        {rx.instructions && (
                          <p className="text-sm mt-2 text-muted-foreground italic">
                            {rx.instructions}
                          </p>
                        )}
                        <div className="flex gap-2 mt-3">
                          <Badge variant="outline">
                            {rx.refills_remaining} refills remaining
                          </Badge>
                          {rx.expiration_date && (
                            <Badge variant="outline">
                              Expires {format(new Date(rx.expiration_date), 'MMM d, yyyy')}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleRequestRefill(rx)}
                      disabled={requesting === rx.id || rx.refills_remaining <= 0}
                    >
                      <RefreshCw className={`w-4 h-4 mr-2 ${requesting === rx.id ? 'animate-spin' : ''}`} />
                      Request Refill
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Past Medications */}
      {inactivePrescriptions.length > 0 && (
        <div>
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <Clock className="w-5 h-5 text-muted-foreground" />
            Past Medications ({inactivePrescriptions.length})
          </h2>
          <div className="space-y-4">
            {inactivePrescriptions.map((rx) => (
              <Card key={rx.id} className="opacity-75">
                <CardContent className="p-4">
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-xl bg-muted flex items-center justify-center">
                      <Pill className="w-6 h-6 text-muted-foreground" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-medium text-muted-foreground">{rx.medication_name}</h3>
                        <Badge variant="secondary">{rx.status}</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">{rx.dosage} - {rx.frequency}</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        Prescribed: {format(new Date(rx.created_at), 'MMM d, yyyy')}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
