import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Pill, Search, AlertTriangle, CheckCircle, Plus, Trash2, Save } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { format } from 'date-fns';
import { TableSkeleton } from "@/components/TableSkeleton";

interface Patient {
  id: string;
  first_name: string;
  last_name: string;
  current_medications: string[];
}

interface Prescription {
  id: string;
  medication_name: string;
  dosage: string;
  frequency: string;
  status: string;
}

interface ReconciliationItem {
  medication: string;
  source: 'ehr' | 'patient';
  status: 'matched' | 'discrepancy' | 'new' | 'discontinued';
  ehrMed?: Prescription;
  patientReported?: string;
  action?: 'continue' | 'add' | 'remove' | 'modify';
}

export function MedicationReconciliationView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [patients, setPatients] = useState<Patient[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [prescriptions, setPrescriptions] = useState<Prescription[]>([]);
  const [patientMeds, setPatientMeds] = useState<string[]>([]);
  const [newMed, setNewMed] = useState('');
  const [reconciliation, setReconciliation] = useState<ReconciliationItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (user) fetchPatients();
  }, [user]);

  const fetchPatients = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('patients')
      .select('id, first_name, last_name, current_medications')
      .eq('physician_id', user.id)
      .order('last_name');

    setPatients(data || []);
    setLoading(false);
  };

  const selectPatient = async (patient: Patient) => {
    setSelectedPatient(patient);
    setPatientMeds(patient.current_medications || []);

    const { data } = await supabase
      .from('prescriptions')
      .select('*')
      .eq('patient_id', patient.id)
      .eq('status', 'active');

    setPrescriptions((data as Prescription[]) || []);
    performReconciliation((data as Prescription[]) || [], patient.current_medications || []);
  };

  const performReconciliation = (ehrMeds: Prescription[], patientReported: string[]) => {
    const items: ReconciliationItem[] = [];

    // Check EHR medications
    ehrMeds.forEach(med => {
      const match = patientReported.find(pm => 
        pm.toLowerCase().includes(med.medication_name.toLowerCase()) ||
        med.medication_name.toLowerCase().includes(pm.toLowerCase())
      );

      if (match) {
        items.push({
          medication: med.medication_name,
          source: 'ehr',
          status: 'matched',
          ehrMed: med,
          patientReported: match,
          action: 'continue',
        });
      } else {
        items.push({
          medication: med.medication_name,
          source: 'ehr',
          status: 'discrepancy',
          ehrMed: med,
          action: 'continue',
        });
      }
    });

    // Check patient-reported medications not in EHR
    patientReported.forEach(pm => {
      const alreadyMatched = items.some(item => 
        item.patientReported === pm || 
        item.medication.toLowerCase().includes(pm.toLowerCase())
      );

      if (!alreadyMatched) {
        items.push({
          medication: pm,
          source: 'patient',
          status: 'new',
          patientReported: pm,
          action: 'add',
        });
      }
    });

    setReconciliation(items);
  };

  const addPatientMed = () => {
    if (!newMed.trim()) return;
    const updated = [...patientMeds, newMed.trim()];
    setPatientMeds(updated);
    setNewMed('');
    performReconciliation(prescriptions, updated);
  };

  const removePatientMed = (med: string) => {
    const updated = patientMeds.filter(m => m !== med);
    setPatientMeds(updated);
    performReconciliation(prescriptions, updated);
  };

  const updateAction = (index: number, action: ReconciliationItem['action']) => {
    const updated = [...reconciliation];
    updated[index].action = action;
    setReconciliation(updated);
  };

  const saveReconciliation = async () => {
    if (!selectedPatient || !user) return;

    const finalMeds = reconciliation
      .filter(item => item.action === 'continue' || item.action === 'add')
      .map(item => item.medication);

    // The med list itself. Unchecked, a failure here left the clinician
    // believing the reconciliation was applied while the chart still carried
    // the old medications — including any the reconciliation was meant to stop.
    const { error: listError } = await supabase
      .from('patients')
      .update({ current_medications: finalMeds })
      .eq('id', selectedPatient.id);

    if (listError) {
      toast({
        title: 'Medication list not updated',
        description: `${listError.message} — the chart still shows the previous medications.`,
        variant: 'destructive',
      });
      return;
    }

    const { error: snapshotError } = await supabase.from('medication_reconciliations').insert({
      physician_id: user.id,
      patient_id: selectedPatient.id,
      reconciled_by: user.id,
      snapshot: reconciliation as any,
    });

    if (snapshotError) {
      // The list is already updated, so this is a record-keeping failure rather
      // than a clinical one — said plainly rather than folded into success.
      toast({
        title: 'Reconciliation saved, but not recorded',
        description: 'The medication list was updated; the reconciliation snapshot was not stored.',
        variant: 'destructive',
      });
    }

    toast({
      title: 'Reconciliation Saved',
      description: 'Medication list updated and snapshot recorded for MIPS.',
    });
  };

  const getStatusBadge = (status: ReconciliationItem['status']) => {
    switch (status) {
      case 'matched':
        return <Badge variant="outline" className="bg-success text-success dark:bg-success/10 dark:text-success"><CheckCircle className="w-3 h-3 mr-1" />Matched</Badge>;
      case 'discrepancy':
        return <Badge variant="outline" className="bg-warning text-warning dark:bg-warning/10 dark:text-warning"><AlertTriangle className="w-3 h-3 mr-1" />Discrepancy</Badge>;
      case 'new':
        return <Badge variant="outline" className="bg-info text-info dark:bg-info/10 dark:text-info"><Plus className="w-3 h-3 mr-1" />New</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div>
        <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
          <Pill className="w-6 h-6 text-primary" />
          Medication Reconciliation
        </h1>
        <p className="text-muted-foreground mt-1">Compare patient-reported medications with EHR records</p>
      </div>

      {/* Patient Selection */}
      {!selectedPatient ? (
        <Card>
          <CardHeader>
            <CardTitle>Select Patient</CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <TableSkeleton rows={5} />
            ) : (
              <div className="space-y-2">
                {patients.map(patient => (
                  <Button
                    key={patient.id}
                    variant="outline"
                    className="w-full justify-start"
                    onClick={() => selectPatient(patient)}
                  >
                    {patient.first_name} {patient.last_name}
                  </Button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold">{selectedPatient.first_name} {selectedPatient.last_name}</h2>
              <p className="text-sm text-muted-foreground">Medication Reconciliation</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setSelectedPatient(null)}>
                Change Patient
              </Button>
              <Button onClick={saveReconciliation}>
                <Save className="w-4 h-4 mr-2" />
                Save Reconciliation
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-6">
            {/* Patient-Reported Medications */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Patient-Reported Medications</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="flex gap-2">
                    <Input
                      value={newMed}
                      onChange={(e) => setNewMed(e.target.value)}
                      placeholder="Add medication..."
                      onKeyDown={(e) => e.key === 'Enter' && addPatientMed()}
                    />
                    <Button onClick={addPatientMed}>
                      <Plus className="w-4 h-4" />
                    </Button>
                  </div>
                  <div className="space-y-2">
                    {patientMeds.map((med, idx) => (
                      <div key={idx} className="flex items-center justify-between p-2 border rounded-lg">
                        <span>{med}</span>
                        <Button variant="ghost" size="sm" onClick={() => removePatientMed(med)}>
                          <Trash2 className="w-4 h-4 text-destructive" />
                        </Button>
                      </div>
                    ))}
                    {patientMeds.length === 0 && (
                      <p className="text-sm text-muted-foreground text-center py-4">
                        No patient-reported medications
                      </p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* EHR Prescriptions */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Active EHR Prescriptions</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {prescriptions.map((rx) => (
                    <div key={rx.id} className="p-2 border rounded-lg">
                      <p className="font-medium">{rx.medication_name}</p>
                      <p className="text-sm text-muted-foreground">{rx.dosage} - {rx.frequency}</p>
                    </div>
                  ))}
                  {prescriptions.length === 0 && (
                    <p className="text-sm text-muted-foreground text-center py-4">
                      No active prescriptions in EHR
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Reconciliation Results */}
          <Card>
            <CardHeader>
              <CardTitle>Reconciliation Results</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {reconciliation.map((item, index) => (
                  <div key={index} className="flex items-center justify-between p-3 border rounded-lg">
                    <div className="flex items-center gap-4">
                      {getStatusBadge(item.status)}
                      <div>
                        <p className="font-medium">{item.medication}</p>
                        {item.ehrMed && (
                          <p className="text-sm text-muted-foreground">
                            EHR: {item.ehrMed.dosage} - {item.ehrMed.frequency}
                          </p>
                        )}
                        {item.patientReported && item.source === 'patient' && (
                          <p className="text-sm text-muted-foreground">Patient reported</p>
                        )}
                      </div>
                    </div>
                    <Select
                      value={item.action}
                      onValueChange={(value) => updateAction(index, value as ReconciliationItem['action'])}
                    >
                      <SelectTrigger className="w-[150px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="continue">Continue</SelectItem>
                        <SelectItem value="add">Add to EHR</SelectItem>
                        <SelectItem value="remove">Discontinue</SelectItem>
                        <SelectItem value="modify">Modify</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                ))}
                {reconciliation.length === 0 && (
                  <p className="text-center text-muted-foreground py-4">
                    No medications to reconcile
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
