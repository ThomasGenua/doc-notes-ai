import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FileDown, AlertCircle, Activity, Syringe, FileText, User } from 'lucide-react';
import { format } from 'date-fns';

interface PatientPortalHealthSummaryProps {
  patient: {
    id: string;
    first_name: string;
    last_name: string;
    date_of_birth?: string;
    gender?: string;
    phone?: string;
    email?: string;
    allergies?: string[];
    medical_history?: string[];
  };
}

export default function PatientPortalHealthSummary({ patient }: PatientPortalHealthSummaryProps) {
  const [problems, setProblems] = useState<any[]>([]);
  const [immunizations, setImmunizations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchData();
  }, [patient.id]);

  const fetchData = async () => {
    setLoading(true);
    const [problemsRes, immunizationsRes] = await Promise.all([
      supabase
        .from('patient_problems')
        .select('*')
        .eq('patient_id', patient.id)
        .eq('status', 'active')
        .order('onset_date', { ascending: false }),
      supabase
        .from('immunizations')
        .select('*')
        .eq('patient_id', patient.id)
        .order('administered_date', { ascending: false }),
    ]);

    setProblems(problemsRes.data || []);
    setImmunizations(immunizationsRes.data || []);
    setLoading(false);
  };

  const handleDownloadSummary = () => {
    const summary = `
PATIENT HEALTH SUMMARY
Generated: ${format(new Date(), 'MMMM d, yyyy')}

PATIENT INFORMATION
Name: ${patient.first_name} ${patient.last_name}
Date of Birth: ${patient.date_of_birth ? format(new Date(patient.date_of_birth), 'MMMM d, yyyy') : 'Not provided'}
Gender: ${patient.gender || 'Not provided'}
Phone: ${patient.phone || 'Not provided'}
Email: ${patient.email || 'Not provided'}

ALLERGIES
${patient.allergies?.length ? patient.allergies.join('\n') : 'No known allergies'}

ACTIVE PROBLEMS
${problems.length ? problems.map(p => `- ${p.problem_name}${p.icd_code ? ` (${p.icd_code})` : ''}`).join('\n') : 'No active problems'}

MEDICAL HISTORY
${patient.medical_history?.length ? patient.medical_history.join('\n') : 'No medical history recorded'}

IMMUNIZATIONS
${immunizations.length ? immunizations.map(i => `- ${i.vaccine_name} (${format(new Date(i.administered_date), 'MMM d, yyyy')})`).join('\n') : 'No immunizations recorded'}
    `.trim();

    const blob = new Blob([summary], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `health_summary_${patient.last_name}_${format(new Date(), 'yyyy-MM-dd')}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return <div className="text-center py-8 text-muted-foreground">Loading health summary...</div>;
  }

  return (
    <div className="space-y-6">
      {/* Download Button */}
      <div className="flex justify-end">
        <Button onClick={handleDownloadSummary}>
          <FileDown className="w-4 h-4 mr-2" />
          Download Summary
        </Button>
      </div>

      {/* Personal Information */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <User className="w-5 h-5" />
            Personal Information
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-muted-foreground">Full Name</p>
              <p className="font-medium">{patient.first_name} {patient.last_name}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Date of Birth</p>
              <p className="font-medium">
                {patient.date_of_birth 
                  ? format(new Date(patient.date_of_birth), 'MMMM d, yyyy')
                  : 'Not provided'}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Gender</p>
              <p className="font-medium">{patient.gender || 'Not provided'}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Phone</p>
              <p className="font-medium">{patient.phone || 'Not provided'}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Email</p>
              <p className="font-medium">{patient.email || 'Not provided'}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Allergies */}
      <Card className={patient.allergies?.length ? 'border-destructive/50 bg-destructive/5' : ''}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertCircle className={`w-5 h-5 ${patient.allergies?.length ? 'text-destructive' : ''}`} />
            Allergies
          </CardTitle>
        </CardHeader>
        <CardContent>
          {patient.allergies?.length ? (
            <div className="flex flex-wrap gap-2">
              {patient.allergies.map((allergy, idx) => (
                <Badge key={idx} variant="destructive">{allergy}</Badge>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground">No known allergies</p>
          )}
        </CardContent>
      </Card>

      {/* Active Problems */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="w-5 h-5" />
            Active Problems ({problems.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {problems.length === 0 ? (
            <p className="text-muted-foreground">No active problems</p>
          ) : (
            <div className="space-y-3">
              {problems.map((problem) => (
                <div key={problem.id} className="border rounded-lg p-3">
                  <div className="flex items-center justify-between">
                    <div className="font-medium">{problem.problem_name}</div>
                    {problem.icd_code && (
                      <Badge variant="outline">{problem.icd_code}</Badge>
                    )}
                  </div>
                  {problem.onset_date && (
                    <p className="text-sm text-muted-foreground mt-1">
                      Since {format(new Date(problem.onset_date), 'MMM yyyy')}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Medical History */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="w-5 h-5" />
            Medical History
          </CardTitle>
        </CardHeader>
        <CardContent>
          {patient.medical_history?.length ? (
            <ul className="space-y-2">
              {patient.medical_history.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="w-2 h-2 rounded-full bg-primary mt-2 flex-shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">No medical history recorded</p>
          )}
        </CardContent>
      </Card>

      {/* Immunizations */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Syringe className="w-5 h-5" />
            Immunization History ({immunizations.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {immunizations.length === 0 ? (
            <p className="text-muted-foreground">No immunizations on record</p>
          ) : (
            <div className="space-y-3">
              {immunizations.map((imm) => (
                <div key={imm.id} className="border rounded-lg p-3">
                  <div className="flex items-center justify-between">
                    <div className="font-medium">{imm.vaccine_name}</div>
                    {imm.dose_number && (
                      <Badge variant="outline">Dose {imm.dose_number}</Badge>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {format(new Date(imm.administered_date), 'MMM d, yyyy')}
                    {imm.administered_by && ` • ${imm.administered_by}`}
                  </p>
                  {imm.next_dose_due && (
                    <p className="text-sm text-primary mt-1">
                      Next dose due: {format(new Date(imm.next_dose_due), 'MMM d, yyyy')}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
