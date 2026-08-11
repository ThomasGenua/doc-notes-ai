import { useState } from 'react';
import { Search, CheckCircle, XCircle, AlertCircle, CreditCard, RefreshCw, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { Patient } from '@/types/medical';

interface EligibilityResult {
  status: 'active' | 'inactive' | 'unknown';
  planName?: string;
  memberId?: string;
  groupNumber?: string;
  effectiveDate?: string;
  terminationDate?: string;
  copay?: {
    office?: number;
    specialist?: number;
    urgent?: number;
    er?: number;
  };
  deductible?: {
    individual?: number;
    family?: number;
    remaining?: number;
  };
  outOfPocketMax?: {
    individual?: number;
    family?: number;
    remaining?: number;
  };
  coinsurance?: number;
  priorAuthRequired?: boolean;
  lastVerified?: Date;
  /** True when the figures are sample data rather than a payer response. */
  simulated?: boolean;
  notice?: string;
}

interface EligibilityCheckViewProps {
  patients: Patient[];
}

export function EligibilityCheckView({ patients }: EligibilityCheckViewProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<EligibilityResult | null>(null);

  const checkEligibility = async () => {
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

      if (!insurance) {
        setResult({ status: 'unknown', lastVerified: new Date() });
        toast({
          title: 'No Insurance Found',
          description: 'No primary insurance on file for this patient',
          variant: 'destructive',
        });
        return;
      }

      // This screen used to build its own eligibility response inline —
      // specialist copay 40, family deductible 3000, out-of-pocket max 6000 —
      // from constants typed into the component, and report it as verified
      // coverage. It now goes through verify-eligibility like the batch screen
      // does, so there is one path and one place that knows whether the answer
      // came from a payer. That function is itself unconnected to a
      // clearinghouse today and says so in `simulated`, which is rendered
      // rather than dropped.
      const { data, error } = await supabase.functions.invoke('verify-eligibility', {
        body: {
          payerId: insurance.payer_name,
          memberId: insurance.member_id,
          subscriberDob: patients.find(p => p.id === selectedPatientId)?.dateOfBirth
            ?.toISOString().split('T')[0],
          serviceDate: new Date().toISOString().split('T')[0],
        },
      });
      if (error) throw error;

      setResult({
        ...data,
        // The record is authoritative for what is on file; the response is
        // authoritative for coverage.
        memberId: insurance.member_id,
        groupNumber: insurance.group_number || data?.groupNumber || undefined,
        effectiveDate: insurance.effective_date || data?.effectiveDate,
        terminationDate: insurance.termination_date || undefined,
        lastVerified: new Date(),
      });

      toast(
        data?.status === 'active'
          ? {
              title: data?.simulated ? 'Sample response' : 'Eligibility verified',
              description: data?.simulated
                ? 'No clearinghouse is connected — these amounts are not from the payer.'
                : 'Patient is active and eligible',
            }
          : {
              title: 'Coverage not confirmed',
              description: data?.notice ?? 'Verify with the payer directly.',
              variant: 'destructive',
            },
      );
    } catch (error) {
      toast({ title: 'Error', description: 'Failed to verify eligibility', variant: 'destructive' });
    } finally {
      setChecking(false);
    }
  };

  const selectedPatient = patients.find(p => p.id === selectedPatientId);

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <div className="flex items-center justify-between p-6 border-b border-border">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Eligibility Verification</h1>
          <p className="text-sm text-muted-foreground">Verify patient insurance coverage before visits</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-2xl mx-auto space-y-6">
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
                <Button onClick={checkEligibility} disabled={checking || !selectedPatientId}>
                  {checking ? (
                    <>
                      <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                      Checking...
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4 mr-2" />
                      Verify Eligibility
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Eligibility Result */}
          {result && (
            <Card className={
              result.status === 'active' ? 'border-success/30' :
              result.status === 'inactive' ? 'border-destructive/30' : ''
            }>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base flex items-center gap-2">
                    {result.status === 'active' && <CheckCircle className="w-5 h-5 text-success" />}
                    {result.status === 'inactive' && <XCircle className="w-5 h-5 text-destructive" />}
                    {result.status === 'unknown' && <AlertCircle className="w-5 h-5 text-warning" />}
                    Eligibility Status
                  </CardTitle>
                  <Badge variant={result.status === 'active' ? 'default' : 'destructive'}>
                    {result.status.charAt(0).toUpperCase() + result.status.slice(1)}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                {/* Rendered above the figures, not beside them. A clinician
                    quoting a copay to a patient has to see this first. */}
                {result.simulated && (
                  <div className="mb-4 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                    <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0 text-warning" />
                    <span>
                      <strong>Sample data — not a payer response.</strong>{' '}
                      {result.notice ??
                        'No clearinghouse is connected, so these amounts are illustrative. Verify with the payer before quoting them.'}
                    </span>
                  </div>
                )}
                {result.status === 'unknown' ? (
                  <div className="text-center py-4 text-muted-foreground">
                    <AlertCircle className="w-12 h-12 mx-auto mb-4 text-warning" />
                    <p>{result.notice ?? 'Coverage could not be determined for this patient.'}</p>
                    <p className="text-sm mt-2">Verify with the payer directly.</p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Plan Info */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                      <div>
                        <p className="text-sm text-muted-foreground">Plan Name</p>
                        <p className="font-medium">{result.planName}</p>
                      </div>
                      <div>
                        <p className="text-sm text-muted-foreground">Member ID</p>
                        <p className="font-medium">{result.memberId}</p>
                      </div>
                      {result.groupNumber && (
                        <div>
                          <p className="text-sm text-muted-foreground">Group #</p>
                          <p className="font-medium">{result.groupNumber}</p>
                        </div>
                      )}
                      <div>
                        <p className="text-sm text-muted-foreground">Effective Date</p>
                        <p className="font-medium">{result.effectiveDate || 'N/A'}</p>
                      </div>
                    </div>

                    {/* Copays */}
                    {result.copay && (
                      <div className="border-t pt-4">
                        <h4 className="font-medium mb-3 flex items-center gap-2">
                          <CreditCard className="w-4 h-4" />
                          Copays
                        </h4>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                          <div className="bg-muted rounded-lg p-3 text-center">
                            <p className="text-2xl font-bold">${result.copay.office}</p>
                            <p className="text-xs text-muted-foreground">Office Visit</p>
                          </div>
                          <div className="bg-muted rounded-lg p-3 text-center">
                            <p className="text-2xl font-bold">${result.copay.specialist}</p>
                            <p className="text-xs text-muted-foreground">Specialist</p>
                          </div>
                          <div className="bg-muted rounded-lg p-3 text-center">
                            <p className="text-2xl font-bold">${result.copay.urgent}</p>
                            <p className="text-xs text-muted-foreground">Urgent Care</p>
                          </div>
                          <div className="bg-muted rounded-lg p-3 text-center">
                            <p className="text-2xl font-bold">${result.copay.er}</p>
                            <p className="text-xs text-muted-foreground">ER Visit</p>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Deductible & OOP */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t pt-4">
                      {result.deductible && (
                        <div>
                          <h4 className="font-medium mb-3">Deductible</h4>
                          <div className="space-y-2">
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Individual</span>
                              <span className="font-medium">${result.deductible.individual?.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Family</span>
                              <span className="font-medium">${result.deductible.family?.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between text-success">
                              <span>Remaining</span>
                              <span className="font-medium">${result.deductible.remaining?.toLocaleString()}</span>
                            </div>
                          </div>
                        </div>
                      )}
                      {result.outOfPocketMax && (
                        <div>
                          <h4 className="font-medium mb-3">Out-of-Pocket Max</h4>
                          <div className="space-y-2">
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Individual</span>
                              <span className="font-medium">${result.outOfPocketMax.individual?.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Family</span>
                              <span className="font-medium">${result.outOfPocketMax.family?.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between text-success">
                              <span>Remaining</span>
                              <span className="font-medium">${result.outOfPocketMax.remaining?.toLocaleString()}</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Additional Info */}
                    <div className="border-t pt-4 flex items-center justify-between text-sm">
                      <div className="flex items-center gap-4">
                        {result.coinsurance !== undefined && (
                          <span>Coinsurance: <strong>{result.coinsurance}%</strong></span>
                        )}
                        {result.priorAuthRequired !== undefined && (
                          <Badge variant={result.priorAuthRequired ? 'destructive' : 'secondary'}>
                            {result.priorAuthRequired ? 'Prior Auth Required' : 'No Prior Auth'}
                          </Badge>
                        )}
                      </div>
                      {result.lastVerified && (
                        <span className="text-muted-foreground">
                          Verified: {result.lastVerified.toLocaleString()}
                        </span>
                      )}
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
                <h3 className="font-medium text-muted-foreground">Verify Insurance Eligibility</h3>
                <p className="text-sm text-muted-foreground mt-2 max-w-md">
                  Select a patient and click "Verify Eligibility" to check their insurance coverage, 
                  copays, deductibles, and authorization requirements.
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
