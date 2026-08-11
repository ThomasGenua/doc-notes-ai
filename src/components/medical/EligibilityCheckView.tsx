import { useState } from 'react';
import { Search, AlertCircle, RefreshCw, User, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { Patient } from '@/types/medical';

// What this screen can honestly show is the insurance record the practice
// itself entered — nothing here has been checked against the payer.
interface InsuranceOnFile {
  found: boolean;
  payerName?: string;
  memberId?: string;
  groupNumber?: string;
  planType?: string;
  effectiveDate?: string;
  terminationDate?: string;
  copayOnFile?: number;
  deductibleOnFile?: number;
  lookedUpAt: Date;
}

interface EligibilityCheckViewProps {
  patients: Patient[];
}

export function EligibilityCheckView({ patients }: EligibilityCheckViewProps) {
  const { toast } = useToast();
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<InsuranceOnFile | null>(null);

  const lookUpInsurance = async () => {
    if (!selectedPatientId) {
      toast({ title: 'Select Patient', description: 'Please select a patient first', variant: 'destructive' });
      return;
    }

    setChecking(true);
    setResult(null);

    try {
      const { data: insurance } = await supabase
        .from('patient_insurance')
        .select('*')
        .eq('patient_id', selectedPatientId)
        .eq('is_primary', true)
        .maybeSingle();

      // This reads the stored insurance card and stops there. It previously
      // waited 1500ms to imitate a clearinghouse round trip and then declared
      // the patient "active" with copays of $25/$40/$75/$250, a $3,000 family
      // deductible, $750 remaining and a $6,000 out-of-pocket maximum — none of
      // which came from anywhere. Front-desk staff quoted those numbers to
      // patients, who were then billed something else entirely.
      if (insurance) {
        setResult({
          found: true,
          payerName: insurance.payer_name,
          memberId: insurance.member_id,
          groupNumber: insurance.group_number || undefined,
          planType: insurance.plan_type || undefined,
          effectiveDate: insurance.effective_date || undefined,
          terminationDate: insurance.termination_date || undefined,
          copayOnFile: insurance.copay_amount ?? undefined,
          deductibleOnFile: insurance.deductible_amount ?? undefined,
          lookedUpAt: new Date(),
        });
      } else {
        setResult({ found: false, lookedUpAt: new Date() });
        toast({ title: 'No Insurance Found', description: 'No primary insurance on file for this patient', variant: 'destructive' });
      }
    } catch (error) {
      toast({ title: 'Error', description: 'Failed to read insurance on file', variant: 'destructive' });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <div className="flex items-center justify-between p-6 border-b border-border">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Insurance on File</h1>
          <p className="text-sm text-muted-foreground">Coverage recorded by this practice — not verified with the payer</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-2xl mx-auto space-y-6">
          {/* Eligibility verification is not connected */}
          <Card className="border-warning/40">
            <CardContent className="flex gap-3 py-4">
              <AlertCircle className="w-5 h-5 text-warning flex-shrink-0 mt-0.5" />
              <div className="text-sm space-y-1">
                <p className="font-medium">Eligibility verification is not connected.</p>
                <p className="text-muted-foreground">
                  This deployment has no clearinghouse or payer EDI 270/271 connection, so
                  active coverage, copays, deductibles and prior-authorization requirements
                  cannot be checked here. Confirm benefits with the payer directly before
                  quoting a patient any amount.
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Patient Selection */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <User className="w-4 h-4" />
                Select Patient
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex gap-4">
                <div className="flex-1">
                  <Select value={selectedPatientId} onValueChange={setSelectedPatientId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Search and select patient..." />
                    </SelectTrigger>
                    <SelectContent>
                      {patients.map(p => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.firstName} {p.lastName}
                          {p.dateOfBirth && ` (DOB: ${p.dateOfBirth.toLocaleDateString()})`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button onClick={lookUpInsurance} disabled={checking || !selectedPatientId}>
                  {checking ? (
                    <>
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                      Loading...
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4 mr-2" />
                      Show Insurance on File
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* What the practice has recorded */}
          {result && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base flex items-center gap-2">
                    <FileText className="w-5 h-5 text-muted-foreground" />
                    Primary Insurance Record
                  </CardTitle>
                  <Badge variant="secondary">Unverified</Badge>
                </div>
              </CardHeader>
              <CardContent>
                {!result.found ? (
                  <div className="text-center py-4 text-muted-foreground">
                    <AlertCircle className="w-12 h-12 mx-auto mb-4 text-warning" />
                    <p>No insurance information found for this patient.</p>
                    <p className="text-sm mt-2">Please add insurance information in the patient's profile.</p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Card details, exactly as entered */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <div>
                        <p className="text-sm text-muted-foreground">Payer</p>
                        <p className="font-medium">{result.payerName}</p>
                      </div>
                      <div>
                        <p className="text-sm text-muted-foreground">Member ID</p>
                        <p className="font-medium">{result.memberId}</p>
                      </div>
                      <div>
                        <p className="text-sm text-muted-foreground">Group #</p>
                        <p className="font-medium">{result.groupNumber || 'Not recorded'}</p>
                      </div>
                      <div>
                        <p className="text-sm text-muted-foreground">Plan Type</p>
                        <p className="font-medium">{result.planType || 'Not recorded'}</p>
                      </div>
                      <div>
                        <p className="text-sm text-muted-foreground">Effective Date</p>
                        <p className="font-medium">{result.effectiveDate || 'Not recorded'}</p>
                      </div>
                      <div>
                        <p className="text-sm text-muted-foreground">Termination Date</p>
                        <p className="font-medium">{result.terminationDate || 'Not recorded'}</p>
                      </div>
                    </div>

                    <div className="border-t pt-4 space-y-3">
                      <h4 className="font-medium">Amounts entered with this record</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Office copay</span>
                          <span className="font-medium">
                            {result.copayOnFile !== undefined ? `$${result.copayOnFile.toLocaleString()}` : 'Not recorded'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Deductible</span>
                          <span className="font-medium">
                            {result.deductibleOnFile !== undefined ? `$${result.deductibleOnFile.toLocaleString()}` : 'Not recorded'}
                          </span>
                        </div>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        These are the values someone typed into this patient's insurance record.
                        They are not a benefits response, and nothing here tells you how much of
                        the deductible has been met or whether the plan is still active.
                      </p>
                    </div>

                    <div className="border-t pt-4 text-sm text-muted-foreground">
                      Read from patient record: {result.lookedUpAt.toLocaleString()}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Info Card */}
          {!result && !checking && (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center py-12 text-center">
                <Search className="w-12 h-12 text-muted-foreground mb-4" />
                <h3 className="font-medium text-muted-foreground">Insurance on File</h3>
                <p className="text-sm text-muted-foreground mt-2 max-w-md">
                  Select a patient to see the primary insurance record this practice has stored
                  for them. Benefits still have to be confirmed with the payer.
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
