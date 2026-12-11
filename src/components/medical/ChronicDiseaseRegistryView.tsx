import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Activity, Search, Users, TrendingUp, AlertCircle, FileDown } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/lib/api/client';
import { format } from 'date-fns';
import { TableSkeleton } from "@/components/TableSkeleton";

interface PatientWithCondition {
  id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string | null;
  condition: string;
  icd_code: string | null;
  onset_date: string | null;
  lastA1c?: string | number;
  lastBP?: string;
  lastVisit?: string;
  riskScore?: number;
}

const CONDITIONS = [
  { value: 'diabetes', label: 'Diabetes', icdPrefix: 'E11', diagnosticCode: '250' },
  { value: 'hypertension', label: 'Hypertension', icdPrefix: 'I10', diagnosticCode: '401' },
  { value: 'heart-failure', label: 'Heart Failure', icdPrefix: 'I50', diagnosticCode: '428' },
  { value: 'copd', label: 'COPD', icdPrefix: 'J44', diagnosticCode: '496' },
  { value: 'asthma', label: 'Asthma', icdPrefix: 'J45', diagnosticCode: '493' },
  { value: 'ckd', label: 'Chronic Kidney Disease', icdPrefix: 'N18', diagnosticCode: '585' },
];

export function ChronicDiseaseRegistryView() {
  const { user } = useAuth();
  const [patients, setPatients] = useState<PatientWithCondition[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCondition, setSelectedCondition] = useState('diabetes');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (user) fetchRegistryData();
  }, [user, selectedCondition]);

  const fetchRegistryData = async () => {
    if (!user) return;
    setLoading(true);

    const condition = CONDITIONS.find(c => c.value === selectedCondition);
    if (!condition) return;

    // Fetch patients with the selected condition
    const { data: problemsData } = await api
      .from('patient_problems')
      .select(`
        id,
        patient_id,
        problem_name,
        icd_code,
        onset_date,
        patients!inner(id, first_name, last_name, date_of_birth, physician_id)
      `)
      .eq('status', 'active')
      .or(`icd_code.eq.${condition.diagnosticCode},icd_code.ilike.${condition.icdPrefix}%`);

    if (!problemsData) {
      setPatients([]);
      setLoading(false);
      return;
    }

    // Filter by physician
    const patientIds = problemsData
      .filter((p: any) => p.patients?.physician_id === user.id)
      .map((p: any) => p.patient_id);

    if (patientIds.length === 0) {
      setPatients([]);
      setLoading(false);
      return;
    }

    // Fetch latest lab results for relevant metrics
    const { data: labsData } = await api
      .from('lab_results')
      .select('*')
      .in('patient_id', patientIds)
      .in('test_name', ['Hemoglobin A1c', 'HbA1c', 'A1c'])
      .order('test_date', { ascending: false });

    // Fetch latest vitals
    const { data: vitalsData } = await api
      .from('vitals')
      .select('*')
      .in('patient_id', patientIds)
      .order('recorded_at', { ascending: false });

    // Fetch risk scores
    const { data: riskData } = await api
      .from('patient_risk_scores')
      .select('*')
      .in('patient_id', patientIds)
      .order('calculated_at', { ascending: false });

    // Fetch latest visits
    const { data: visitsData } = await api
      .from('appointments')
      .select('*')
      .in('patient_id', patientIds)
      .eq('status', 'completed')
      .order('scheduled_at', { ascending: false });

    // Build patient list with metrics
    const patientList: PatientWithCondition[] = problemsData
      .filter((p: any) => p.patients?.physician_id === user.id)
      .map((problem: any) => {
        const patientLab = labsData?.find(l => l.patient_id === problem.patient_id);
        const patientVitals = vitalsData?.find(v => v.patient_id === problem.patient_id);
        const patientRisk = riskData?.find(r => r.patient_id === problem.patient_id);
        const patientVisit = visitsData?.find(v => v.patient_id === problem.patient_id);

        return {
          id: problem.patient_id,
          first_name: problem.patients.first_name,
          last_name: problem.patients.last_name,
          date_of_birth: problem.patients.date_of_birth,
          condition: problem.problem_name,
          icd_code: problem.icd_code,
          onset_date: problem.onset_date,
          lastA1c: patientLab?.value?.toString(),
          lastBP: patientVitals ? `${patientVitals.blood_pressure_systolic}/${patientVitals.blood_pressure_diastolic}` : undefined,
          lastVisit: patientVisit?.scheduled_at,
          riskScore: patientRisk?.score_value,
        };
      });

    setPatients(patientList);
    setLoading(false);
  };

  const filteredPatients = patients.filter(p => 
    `${p.first_name} ${p.last_name}`.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const stats = {
    total: patients.length,
    controlled: patients.filter(p => {
      if (selectedCondition === 'diabetes') {
        const a1c = parseFloat(String(p.lastA1c || ''));
        return !isNaN(a1c) && a1c < 7;
      }
      if (selectedCondition === 'hypertension') {
        const bp = p.lastBP?.split('/');
        if (bp && bp.length === 2) {
          const systolic = parseInt(bp[0]);
          return !isNaN(systolic) && systolic < 140;
        }
      }
      return false;
    }).length,
    highRisk: patients.filter(p => (p.riskScore || 0) >= 70).length,
    needsVisit: patients.filter(p => {
      if (!p.lastVisit) return true;
      const daysSinceVisit = (Date.now() - new Date(p.lastVisit).getTime()) / (1000 * 60 * 60 * 24);
      return daysSinceVisit > 90;
    }).length,
  };

  const exportRegistry = () => {
    const csv = [
      ['Name', 'DOB', 'Condition', 'Diagnosis code', 'Last A1c', 'Last BP', 'Last Visit', 'Risk Score'].join(','),
      ...filteredPatients.map(p => [
        `"${p.first_name} ${p.last_name}"`,
        p.date_of_birth || '',
        `"${p.condition}"`,
        p.icd_code || '',
        p.lastA1c || '',
        p.lastBP || '',
        p.lastVisit ? format(new Date(p.lastVisit), 'MM/dd/yyyy') : '',
        p.riskScore || '',
      ].join(','))
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedCondition}_registry_${format(new Date(), 'yyyy-MM-dd')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Activity className="w-6 h-6 text-primary" />
            Chronic Disease Registry
          </h1>
          <p className="text-muted-foreground mt-1">Track and manage patients with chronic conditions</p>
        </div>
        <Button onClick={exportRegistry}>
          <FileDown className="w-4 h-4 mr-2" />
          Export Registry
        </Button>
      </div>

      {/* Condition Selector */}
      <div className="flex gap-4">
        <Select value={selectedCondition} onValueChange={setSelectedCondition}>
          <SelectTrigger className="w-[250px]">
            <SelectValue placeholder="Select condition" />
          </SelectTrigger>
          <SelectContent>
            {CONDITIONS.map(c => (
              <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search patients..."
            className="pl-10"
          />
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <Users className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.total}</p>
                <p className="text-sm text-muted-foreground">Total Patients</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center">
                <TrendingUp className="w-5 h-5 text-success" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.controlled}</p>
                <p className="text-sm text-muted-foreground">At Goal</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-destructive/10 flex items-center justify-center">
                <AlertCircle className="w-5 h-5 text-destructive" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.highRisk}</p>
                <p className="text-sm text-muted-foreground">High Risk</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-warning/10 flex items-center justify-center">
                <Activity className="w-5 h-5 text-warning" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.needsVisit}</p>
                <p className="text-sm text-muted-foreground">Overdue Visit</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Patient Table */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <TableSkeleton rows={5} />
          ) : filteredPatients.length === 0 ? (
            <div className="text-center py-8">
              <Activity className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
              <p className="text-muted-foreground">No patients found with {CONDITIONS.find(c => c.value === selectedCondition)?.label}</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Patient</TableHead>
                  <TableHead>DOB</TableHead>
                  <TableHead>Condition</TableHead>
                  {selectedCondition === 'diabetes' && <TableHead>Last A1c</TableHead>}
                  {selectedCondition === 'hypertension' && <TableHead>Last BP</TableHead>}
                  <TableHead>Last Visit</TableHead>
                  <TableHead>Risk</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredPatients.map((patient) => {
                  const isControlled = selectedCondition === 'diabetes' 
                    ? parseFloat(String(patient.lastA1c || '')) < 7 
                    : parseInt(patient.lastBP?.split('/')[0] || '') < 140;
                  
                  return (
                    <TableRow key={patient.id}>
                      <TableCell className="font-medium">
                        {patient.first_name} {patient.last_name}
                      </TableCell>
                      <TableCell>
                        {patient.date_of_birth 
                          ? format(new Date(patient.date_of_birth), 'MM/dd/yyyy')
                          : '-'}
                      </TableCell>
                      <TableCell>
                        <div>
                          <span>{patient.condition}</span>
                          {patient.icd_code && (
                            <Badge variant="outline" className="ml-2 text-xs">{patient.icd_code}</Badge>
                          )}
                        </div>
                      </TableCell>
                      {selectedCondition === 'diabetes' && (
                        <TableCell>
                          {patient.lastA1c ? (
                            <Badge variant={parseFloat(String(patient.lastA1c)) < 7 ? 'outline' : 'destructive'}>
                              {patient.lastA1c}%
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </TableCell>
                      )}
                      {selectedCondition === 'hypertension' && (
                        <TableCell>
                          {patient.lastBP ? (
                            <Badge variant={parseInt(patient.lastBP.split('/')[0]) < 140 ? 'outline' : 'destructive'}>
                              {patient.lastBP}
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </TableCell>
                      )}
                      <TableCell>
                        {patient.lastVisit 
                          ? format(new Date(patient.lastVisit), 'MM/dd/yyyy')
                          : <span className="text-warning">No visits</span>}
                      </TableCell>
                      <TableCell>
                        {patient.riskScore !== undefined ? (
                          <Badge variant={
                            patient.riskScore >= 70 ? 'destructive' :
                            patient.riskScore >= 40 ? 'outline' : 'secondary'
                          }>
                            {patient.riskScore}%
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
