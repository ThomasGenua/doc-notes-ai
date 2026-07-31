import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Share2, Download, Eye, FileJson, FileText, Loader2, ShieldCheck } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { toast } from 'sonner';
import { exportPatientToFHIR, downloadFHIRBundle, generateCCDA, downloadCCDA } from '@/utils/fhirExport';
import { compareRoundTrip, type RoundTripReport } from '@/utils/ccdaRoundTrip';
import { Patient, Prescription, Problem, LabResult, Vitals, Immunization } from '@/types/medical';

export function FHIRExportView() {
  const { user } = useAuth();
  const [patients, setPatients] = useState<any[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState('');
  const [previewFormat, setPreviewFormat] = useState<'fhir' | 'ccda'>('fhir');
  const [roundTrip, setRoundTrip] = useState<RoundTripReport | null>(null);


  // Data section toggles
  const [sections, setSections] = useState({
    demographics: true,
    problems: true,
    medications: true,
    allergies: true,
    labs: true,
    vitals: true,
    immunizations: true,
  });

  useEffect(() => {
    if (user) fetchPatients();
  }, [user]);

  const fetchPatients = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('patients')
      .select('id, first_name, last_name, date_of_birth, gender, phone, email, address, allergies, medical_history, current_medications, created_at, updated_at')
      .eq('physician_id', user.id)
      .order('last_name');
    if (data) setPatients(data);
  };

  const mapPatient = (p: any): Patient => ({
    id: p.id,
    firstName: p.first_name,
    lastName: p.last_name,
    dateOfBirth: p.date_of_birth ? new Date(p.date_of_birth) : undefined,
    gender: p.gender,
    phone: p.phone,
    email: p.email,
    address: p.address,
    allergies: p.allergies || [],
    medicalHistory: p.medical_history || [],
    currentMedications: p.current_medications || [],
    createdAt: new Date(p.created_at),
    updatedAt: new Date(p.updated_at),
  });

  const fetchPatientData = async () => {
    if (!user || !selectedPatientId) return null;

    const [prescRes, problemsRes, labsRes, vitalsRes, immRes] = await Promise.all([
      sections.medications
        ? supabase.from('prescriptions').select('*').eq('physician_id', user.id).eq('patient_id', selectedPatientId)
        : Promise.resolve({ data: [] }),
      sections.problems
        ? supabase.from('patient_problems').select('*').eq('physician_id', user.id).eq('patient_id', selectedPatientId)
        : Promise.resolve({ data: [] }),
      sections.labs
        ? supabase.from('lab_results').select('*').eq('physician_id', user.id).eq('patient_id', selectedPatientId).order('test_date', { ascending: false }).limit(50)
        : Promise.resolve({ data: [] }),
      sections.vitals
        ? supabase.from('vitals').select('*').eq('physician_id', user.id).eq('patient_id', selectedPatientId).order('recorded_at', { ascending: false }).limit(20)
        : Promise.resolve({ data: [] }),
      sections.immunizations
        ? supabase.from('immunizations').select('*').eq('physician_id', user.id).eq('patient_id', selectedPatientId)
        : Promise.resolve({ data: [] }),
    ]);

    const prescriptions: Prescription[] = (prescRes.data || []).map((r: any) => ({
      id: r.id, patientName: r.patient_name, medicationName: r.medication_name,
      dosage: r.dosage, frequency: r.frequency, duration: r.duration,
      refills: r.refills || 0, warnings: r.warnings || [],
      status: r.status, createdAt: new Date(r.created_at),
    }));

    const problems: Problem[] = (problemsRes.data || []).map((r: any) => ({
      id: r.id, patientName: r.patient_name, problemName: r.problem_name,
      icdCode: r.icd_code, status: r.status, severity: r.severity,
      onsetDate: r.onset_date ? new Date(r.onset_date) : undefined,
      createdAt: new Date(r.created_at), updatedAt: new Date(r.updated_at),
    }));

    const labs: LabResult[] = (labsRes.data || []).map((r: any) => ({
      id: r.id, patientName: r.patient_name, testName: r.test_name,
      value: r.value, unit: r.unit, referenceRange: r.reference_range,
      isAbnormal: r.is_abnormal, testDate: new Date(r.test_date),
      releasedToPatient: r.released_to_patient ?? false,
      createdAt: new Date(r.created_at),

    }));

    const vitals: Vitals[] = (vitalsRes.data || []).map((r: any) => ({
      id: r.id, patientName: r.patient_name,
      bloodPressureSystolic: r.blood_pressure_systolic,
      bloodPressureDiastolic: r.blood_pressure_diastolic,
      heartRate: r.heart_rate, temperature: r.temperature,
      weight: r.weight, height: r.height,
      oxygenSaturation: r.oxygen_saturation,
      respiratoryRate: r.respiratory_rate,
      recordedAt: new Date(r.recorded_at),
      createdAt: new Date(r.created_at), updatedAt: new Date(r.updated_at),
    }));

    const immunizations: Immunization[] = (immRes.data || []).map((r: any) => ({
      id: r.id, patientName: r.patient_name, vaccineName: r.vaccine_name,
      vaccineCode: r.vaccine_code, doseNumber: r.dose_number || 1,
      administeredDate: new Date(r.administered_date),
      lotNumber: r.lot_number, manufacturer: r.manufacturer,
      createdAt: new Date(r.created_at), updatedAt: new Date(r.updated_at),
    }));

    return { prescriptions, problems, labs, vitals, immunizations };
  };

  const generatePreview = async (format: 'fhir' | 'ccda') => {
    if (!selectedPatientId) { toast.error('Select a patient'); return; }
    setLoading(true);
    setPreviewFormat(format);
    try {
      const patientRaw = patients.find(p => p.id === selectedPatientId);
      if (!patientRaw) throw new Error('Patient not found');
      const patient = mapPatient(patientRaw);
      const data = await fetchPatientData();
      if (!data) throw new Error('Failed to fetch data');

      if (format === 'fhir') {
        const bundle = exportPatientToFHIR(patient, data.prescriptions, data.problems, data.labs, data.vitals, data.immunizations);
        setPreview(JSON.stringify(bundle, null, 2));
      } else {
        const xml = generateCCDA(patient, data.prescriptions, data.problems, data.labs, data.immunizations);
        setPreview(xml);
      }
    } catch (err) {
      toast.error('Failed to generate export');
    }
    setLoading(false);
  };

  const handleDownload = async (format: 'fhir' | 'ccda') => {
    if (!selectedPatientId) { toast.error('Select a patient'); return; }
    setLoading(true);
    try {
      const patientRaw = patients.find(p => p.id === selectedPatientId);
      if (!patientRaw) throw new Error('Patient not found');
      const patient = mapPatient(patientRaw);
      const patientName = `${patient.firstName}_${patient.lastName}`;
      const data = await fetchPatientData();
      if (!data) throw new Error('Failed to fetch data');

      if (format === 'fhir') {
        const bundle = exportPatientToFHIR(patient, data.prescriptions, data.problems, data.labs, data.vitals, data.immunizations);
        downloadFHIRBundle(bundle, patientName);
      } else {
        const xml = generateCCDA(patient, data.prescriptions, data.problems, data.labs, data.immunizations);
        downloadCCDA(xml, patientName);
      }
      toast.success(`${format.toUpperCase()} file downloaded`);
    } catch (err) {
      toast.error('Failed to download');
    }
    setLoading(false);
  };

  const handleRoundTrip = async () => {
    if (!selectedPatientId) { toast.error('Select a patient'); return; }
    setLoading(true);
    setRoundTrip(null);
    try {
      const patientRaw = patients.find(p => p.id === selectedPatientId);
      if (!patientRaw) throw new Error('Patient not found');
      const patient = mapPatient(patientRaw);
      const data = await fetchPatientData();
      if (!data) throw new Error('Failed to fetch data');
      const xml = generateCCDA(patient, data.prescriptions, data.problems, data.labs, data.immunizations);
      const report = compareRoundTrip({
        patient: {
          firstName: patient.firstName, lastName: patient.lastName,
          dob: patient.dateOfBirth ? patient.dateOfBirth.toISOString().substring(0, 10) : '',
          gender: patient.gender,
        },
        problems: data.problems.map(p => ({ name: p.problemName, code: p.icdCode })),
        medications: data.prescriptions.map(m => ({ name: m.medicationName })),
        allergies: (patient.allergies || []).map(a => ({ substance: a })),
        immunizations: data.immunizations.map(i => ({ vaccine: i.vaccineName })),
        labResults: data.labs.map(l => ({ testName: l.testName, value: l.value?.toString(), unit: l.unit })),
      }, xml);
      setRoundTrip(report);
      toast.success(`Round-trip fidelity: ${report.fidelityScore}%`);
    } catch (err) {
      toast.error('Round-trip validation failed');
    }
    setLoading(false);
  };

  const selectedPatient = patients.find(p => p.id === selectedPatientId);

  return (
    <ScrollArea className="flex-1">
      <div className="p-4 md:p-6 space-y-6 max-w-6xl mx-auto">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Share2 className="h-6 w-6 text-primary" />
            FHIR Patient Summary Export
          </h1>
          <p className="text-muted-foreground">Export patient data in FHIR R4 JSON or C-CDA XML formats</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Controls */}
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Export Settings</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <Label>Select Patient</Label>
                  <Select value={selectedPatientId} onValueChange={setSelectedPatientId}>
                    <SelectTrigger><SelectValue placeholder="Choose a patient..." /></SelectTrigger>
                    <SelectContent>
                      {patients.map(p => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.last_name}, {p.first_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <Label className="mb-2 block">Data Sections</Label>
                  <div className="space-y-2">
                    {Object.entries(sections).map(([key, value]) => (
                      <div key={key} className="flex items-center space-x-2">
                        <Checkbox
                          id={key}
                          checked={value}
                          onCheckedChange={checked => setSections(prev => ({ ...prev, [key]: !!checked }))}
                        />
                        <Label htmlFor={key} className="capitalize cursor-pointer">{key}</Label>
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Actions</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <Button className="w-full justify-start" onClick={() => generatePreview('fhir')} disabled={!selectedPatientId || loading}>
                  <Eye className="h-4 w-4 mr-2" /> Preview FHIR R4
                </Button>
                <Button className="w-full justify-start" variant="outline" onClick={() => generatePreview('ccda')} disabled={!selectedPatientId || loading}>
                  <Eye className="h-4 w-4 mr-2" /> Preview C-CDA
                </Button>
                <div className="border-t pt-2 mt-2 space-y-2">
                  <Button className="w-full justify-start" onClick={() => handleDownload('fhir')} disabled={!selectedPatientId || loading}>
                    {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Download className="h-4 w-4 mr-2" />}
                    Download FHIR JSON
                  </Button>
                  <Button className="w-full justify-start" variant="outline" onClick={() => handleDownload('ccda')} disabled={!selectedPatientId || loading}>
                    {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Download className="h-4 w-4 mr-2" />}
                    Download C-CDA XML
                  </Button>
                </div>
                <div className="border-t pt-2 mt-2">
                  <Button className="w-full justify-start" variant="secondary" onClick={handleRoundTrip} disabled={!selectedPatientId || loading}>
                    <ShieldCheck className="h-4 w-4 mr-2" /> Validate C-CDA Round-Trip
                  </Button>
                </div>
              </CardContent>
            </Card>

            {roundTrip && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg flex items-center justify-between">
                    Round-Trip Report
                    <Badge variant={roundTrip.fidelityScore >= 90 ? 'default' : roundTrip.fidelityScore >= 70 ? 'secondary' : 'destructive'}>
                      {roundTrip.fidelityScore}%
                    </Badge>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {roundTrip.matches} match · {roundTrip.mismatches} mismatch · {roundTrip.missing} missing
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-1 max-h-64 overflow-auto text-xs">
                    {roundTrip.diffs.filter(d => d.status !== 'match').map((d, i) => (
                      <div key={i} className="border-l-2 border-destructive pl-2">
                        <div className="font-mono text-foreground">{d.field}</div>
                        <div className="text-muted-foreground">expected: {d.expected || '—'}</div>
                        <div className="text-destructive">actual: {d.actual || '(missing)'}</div>
                      </div>
                    ))}
                    {roundTrip.diffs.every(d => d.status === 'match') && (
                      <p className="text-muted-foreground">All checked fields round-tripped successfully.</p>
                    )}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

          {/* Preview */}
          <div className="lg:col-span-2">
            <Card className="h-full">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg flex items-center gap-2">
                    {previewFormat === 'fhir' ? <FileJson className="h-5 w-5" /> : <FileText className="h-5 w-5" />}
                    Preview
                  </CardTitle>
                  {preview && (
                    <Badge variant="outline">
                      {previewFormat === 'fhir' ? 'FHIR R4 JSON' : 'C-CDA XML'}
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {preview ? (
                  <pre className="text-xs bg-muted p-4 rounded-lg overflow-auto max-h-[600px] whitespace-pre-wrap font-mono">
                    {preview}
                  </pre>
                ) : (
                  <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
                    <Share2 className="h-12 w-12 mb-4 opacity-30" />
                    <p>Select a patient and click Preview to see the export</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </ScrollArea>
  );
}
