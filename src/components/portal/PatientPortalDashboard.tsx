import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Pill, TestTube, Syringe, Activity, AlertCircle } from 'lucide-react';
import { format } from 'date-fns';

interface PatientPortalDashboardProps {
  patient: {
    id: string;
    first_name: string;
    last_name: string;
    date_of_birth?: string;
    allergies?: string[];
    current_medications?: string[];
    medical_history?: string[];
  };
}

export default function PatientPortalDashboard({ patient }: PatientPortalDashboardProps) {
  const [prescriptions, setPrescriptions] = useState<any[]>([]);
  const [labResults, setLabResults] = useState<any[]>([]);
  const [immunizations, setImmunizations] = useState<any[]>([]);
  const [vitals, setVitals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchPatientData();
  }, [patient.id]);

  const fetchPatientData = async () => {
    setLoading(true);
    
    const [prescriptionsRes, labsRes, immunizationsRes, vitalsRes] = await Promise.all([
      supabase
        .from('prescriptions')
        .select('*')
        .eq('patient_id', patient.id)
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(5),
      supabase
        .from('lab_results')
        .select('*')
        .eq('patient_id', patient.id)
        .order('test_date', { ascending: false })
        .limit(5),
      supabase
        .from('immunizations')
        .select('*')
        .eq('patient_id', patient.id)
        .order('administered_date', { ascending: false })
        .limit(5),
      supabase
        .from('vitals')
        .select('*')
        .eq('patient_id', patient.id)
        .order('recorded_at', { ascending: false })
        .limit(1),
    ]);

    setPrescriptions(prescriptionsRes.data || []);
    setLabResults(labsRes.data || []);
    setImmunizations(immunizationsRes.data || []);
    setVitals(vitalsRes.data || []);
    setLoading(false);
  };

  const latestVitals = vitals[0];

  return (
    <div className="space-y-6">
      {/* Health Summary */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Active Medications</CardTitle>
            <Pill className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{prescriptions.length}</div>
            <p className="text-xs text-muted-foreground">Currently prescribed</p>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Recent Labs</CardTitle>
            <TestTube className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{labResults.length}</div>
            <p className="text-xs text-muted-foreground">Results available</p>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Immunizations</CardTitle>
            <Syringe className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{immunizations.length}</div>
            <p className="text-xs text-muted-foreground">On record</p>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Latest BP</CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {latestVitals 
                ? `${latestVitals.blood_pressure_systolic || '--'}/${latestVitals.blood_pressure_diastolic || '--'}`
                : '--/--'
              }
            </div>
            <p className="text-xs text-muted-foreground">
              {latestVitals?.recorded_at 
                ? format(new Date(latestVitals.recorded_at), 'MMM d, yyyy')
                : 'No recent reading'
              }
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Allergies Alert */}
      {patient.allergies && patient.allergies.length > 0 && (
        <Card className="border-destructive/50 bg-destructive/5">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2 text-destructive">
              <AlertCircle className="h-4 w-4" />
              Known Allergies
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {patient.allergies.map((allergy, idx) => (
                <Badge key={idx} variant="destructive">{allergy}</Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        {/* Active Medications */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Pill className="h-5 w-5" />
              Active Medications
            </CardTitle>
            <CardDescription>Your current prescriptions</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="text-sm text-muted-foreground">Loading...</div>
            ) : prescriptions.length === 0 ? (
              <div className="text-sm text-muted-foreground">No active medications</div>
            ) : (
              <div className="space-y-3">
                {prescriptions.map((rx) => (
                  <div key={rx.id} className="border rounded-lg p-3">
                    <div className="font-medium">{rx.medication_name}</div>
                    <div className="text-sm text-muted-foreground">
                      {rx.dosage} - {rx.frequency}
                    </div>
                    {rx.instructions && (
                      <div className="text-sm text-muted-foreground mt-1">
                        {rx.instructions}
                      </div>
                    )}
                    {rx.refills_remaining !== null && (
                      <Badge variant="outline" className="mt-2">
                        {rx.refills_remaining} refills remaining
                      </Badge>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Recent Lab Results */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TestTube className="h-5 w-5" />
              Recent Lab Results
            </CardTitle>
            <CardDescription>Your latest test results</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="text-sm text-muted-foreground">Loading...</div>
            ) : labResults.length === 0 ? (
              <div className="text-sm text-muted-foreground">No recent lab results</div>
            ) : (
              <div className="space-y-3">
                {labResults.map((lab) => (
                  <div key={lab.id} className="border rounded-lg p-3">
                    <div className="flex items-center justify-between">
                      <div className="font-medium">{lab.test_name}</div>
                      {lab.is_abnormal && (
                        <Badge variant="destructive">Abnormal</Badge>
                      )}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {lab.value} {lab.unit}
                      {lab.reference_range && (
                        <span className="ml-2">(Ref: {lab.reference_range})</span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground mt-1">
                      {format(new Date(lab.test_date), 'MMM d, yyyy')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Immunizations */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Syringe className="h-5 w-5" />
              Immunization History
            </CardTitle>
            <CardDescription>Your vaccination records</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="text-sm text-muted-foreground">Loading...</div>
            ) : immunizations.length === 0 ? (
              <div className="text-sm text-muted-foreground">No immunizations on record</div>
            ) : (
              <div className="space-y-3">
                {immunizations.map((imm) => (
                  <div key={imm.id} className="border rounded-lg p-3">
                    <div className="font-medium">{imm.vaccine_name}</div>
                    <div className="text-sm text-muted-foreground">
                      {format(new Date(imm.administered_date), 'MMM d, yyyy')}
                      {imm.dose_number && ` - Dose ${imm.dose_number}`}
                    </div>
                    {imm.next_dose_due && (
                      <Badge variant="outline" className="mt-2">
                        Next dose: {format(new Date(imm.next_dose_due), 'MMM d, yyyy')}
                      </Badge>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Latest Vitals */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-5 w-5" />
              Latest Vitals
            </CardTitle>
            <CardDescription>Your most recent measurements</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="text-sm text-muted-foreground">Loading...</div>
            ) : !latestVitals ? (
              <div className="text-sm text-muted-foreground">No vitals recorded</div>
            ) : (
              <div className="grid grid-cols-2 gap-4">
                {latestVitals.blood_pressure_systolic && (
                  <div>
                    <div className="text-sm text-muted-foreground">Blood Pressure</div>
                    <div className="font-medium">
                      {latestVitals.blood_pressure_systolic}/{latestVitals.blood_pressure_diastolic} mmHg
                    </div>
                  </div>
                )}
                {latestVitals.heart_rate && (
                  <div>
                    <div className="text-sm text-muted-foreground">Heart Rate</div>
                    <div className="font-medium">{latestVitals.heart_rate} bpm</div>
                  </div>
                )}
                {latestVitals.temperature && (
                  <div>
                    <div className="text-sm text-muted-foreground">Temperature</div>
                    <div className="font-medium">{latestVitals.temperature}°F</div>
                  </div>
                )}
                {latestVitals.weight && (
                  <div>
                    <div className="text-sm text-muted-foreground">Weight</div>
                    <div className="font-medium">{latestVitals.weight} lbs</div>
                  </div>
                )}
                {latestVitals.oxygen_saturation && (
                  <div>
                    <div className="text-sm text-muted-foreground">O2 Saturation</div>
                    <div className="font-medium">{latestVitals.oxygen_saturation}%</div>
                  </div>
                )}
                {latestVitals.respiratory_rate && (
                  <div>
                    <div className="text-sm text-muted-foreground">Resp Rate</div>
                    <div className="font-medium">{latestVitals.respiratory_rate}/min</div>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
