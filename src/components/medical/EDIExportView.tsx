import { useState, useEffect } from 'react';
import { FileDown, CheckCircle, AlertCircle, AlertTriangle, Search, Filter, FileText, Download, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { currentPracticeId } from '@/lib/practice';
import {
  assessClaimReadiness,
  diagnosisCodeOf,
  procedureCodeOf,
  relationshipCode,
} from '@/lib/edi/claimReadiness';
import { useAuth } from '@/hooks/useAuth';
import { format as formatDate } from 'date-fns';
import { Patient } from '@/types/medical';
import {
  EDI837ClaimData,
  EDIValidationResult,
  EDIValidationError,
  EDIExportResult,
  PLACE_OF_SERVICE_CODES,
} from '@/types/edi';
import {
  generateEDI837P,
  generateBatchEDI837P,
  validateClaimForEDI,
  generateControlNumber,
  exportClaimAsJSON,
} from '@/utils/edi837Generator';

interface EDIExportViewProps {
  patients: Patient[];
}

interface ClaimForExport {
  id: string;
  patientId?: string;
  patientName: string;
  payerName?: string;
  serviceDate: Date;
  totalBilled: number;
  status: string;
  claimData?: any;
  insuranceId?: string;
}

interface ValidationStatus {
  claimId: string;
  isValid: boolean;
  errors: EDIValidationError[];
  warnings: EDIValidationError[];
}

export function EDIExportView({ patients }: EDIExportViewProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [claims, setClaims] = useState<ClaimForExport[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedClaims, setSelectedClaims] = useState<Set<string>>(new Set());
  const [validationResults, setValidationResults] = useState<Map<string, ValidationStatus>>(new Map());
  const [validating, setValidating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [showValidationDialog, setShowValidationDialog] = useState(false);
  const [currentValidationErrors, setCurrentValidationErrors] = useState<EDIValidationError[]>([]);
  const [practiceInfo, setPracticeInfo] = useState<any>(null);
  const [payers, setPayers] = useState<any[]>([]);
  const [insurances, setInsurances] = useState<any[]>([]);

  useEffect(() => {
    fetchData();
  }, [user]);

  const fetchData = async () => {
    if (!user) return;
    setLoading(true);

    // Fetch data - using explicit typing to avoid TS2589
    const { data: claimsData } = await supabase
      .from('claims')
      .select('id, patient_id, patient_name, payer_name, service_date, total_billed, status, claim_data, insurance_id')
      .eq('physician_id', user.id)
      .in('status', ['submitted', 'pending', 'draft'])
      .order('created_at', { ascending: false });

    // Through practice_members. This used to filter `practices.owner_id`,
    // which does not exist — so the read 500'd and practiceData was always
    // undefined, leaving the exporter with no sender identity at all. That is
    // the input to the very validation that must refuse to invent one.
    const practiceId = await currentPracticeId(user.id);
    // @ts-ignore - Supabase types can be too deep
    const { data: practiceData } = practiceId
      ? await supabase
          .from('practices')
          .select('name, npi, tax_id, address, phone')
          .eq('id', practiceId)
          .limit(1)
      : { data: null };

    const { data: payersData } = await supabase
      .from('payers')
      .select('id, name, electronic_payer_id')
      .eq('physician_id', user.id);
    
    const { data: insurancesData } = await supabase
      .from('patient_insurance')
      .select('id, patient_id, payer_id, member_id, group_number, is_primary, relationship_to_patient')
      .eq('physician_id', user.id);

    if (claimsData) {
      setClaims(claimsData.map((c: any) => ({
        id: c.id,
        patientId: c.patient_id || undefined,
        patientName: c.patient_name,
        payerName: c.payer_name || undefined,
        serviceDate: new Date(c.service_date),
        totalBilled: parseFloat(String(c.total_billed)),
        status: c.status,
        claimData: c.claim_data,
        insuranceId: c.insurance_id || undefined,
      })));
    }

    if (practiceData && practiceData.length > 0) {
      setPracticeInfo(practiceData[0]);
    }

    if (payersData) {
      setPayers(payersData);
    }

    if (insurancesData) {
      setInsurances(insurancesData);
    }

    setLoading(false);
  };

  const toggleClaimSelection = (claimId: string) => {
    const newSelection = new Set(selectedClaims);
    if (newSelection.has(claimId)) {
      newSelection.delete(claimId);
    } else {
      newSelection.add(claimId);
    }
    setSelectedClaims(newSelection);
  };

  const selectAllClaims = () => {
    if (selectedClaims.size === filteredClaims.length) {
      setSelectedClaims(new Set());
    } else {
      setSelectedClaims(new Set(filteredClaims.map(c => c.id)));
    }
  };

  /**
   * Checks whether a claim can be represented honestly, without substituting
   * anything. Returns the problems rather than a claim.
   */
  const readinessOf = (claim: ClaimForExport) =>
    assessClaimReadiness({
      claim: {
        id: claim.id,
        patientId: claim.patientId,
        patientName: claim.patientName,
        payerName: claim.payerName,
        totalBilled: claim.totalBilled,
        serviceDate: claim.serviceDate,
        claimData: claim.claimData,
      },
      patient: patients.find((p) => p.id === claim.patientId) ?? null,
      insurance: insurances.find((i) => i.patient_id === claim.patientId && i.is_primary) ?? null,
      payer:
        payers.find(
          (p) =>
            p.name === claim.payerName ||
            insurances.some((i) => i.patient_id === claim.patientId && i.payer_id === p.id),
        ) ?? null,
      practice: practiceInfo ?? null,
    });

  /**
   * Builds the 837 payload, or returns null when the claim is not ready.
   *
   * Every `|| 'SENDER'`, `|| 'RECEIVER'`, `|| new Date('1980-01-01')`,
   * `|| [{ code: 'Z00.00' }]` and `|| '99213'` that used to live here is gone.
   * A claim is a statement to an insurer that a named patient received a named
   * service for a named reason; completing that statement with a plausible
   * value is not a formatting default, and Z00.00 plus 99213 is a specific
   * clinical assertion nobody made. If anything required is missing the claim
   * is refused and the operator is told which field.
   */
  const buildEDIClaimData = (claim: ClaimForExport): EDI837ClaimData | null => {
    if (!readinessOf(claim).isValid) return null;

    const patient = patients.find((p) => p.id === claim.patientId)!;
    const insurance = insurances.find((i) => i.patient_id === claim.patientId && i.is_primary)!;
    const payer = payers.find(
      (p) =>
        p.name === claim.payerName ||
        insurances.some((i) => i.patient_id === claim.patientId && i.payer_id === p.id),
    )!;

    return {
      interchange: {
        senderId: practiceInfo!.npi!,
        senderQualifier: 'ZZ',
        receiverId: payer.electronic_payer_id!,
        receiverQualifier: 'ZZ',
        controlNumber: generateControlNumber(),
        date: new Date(),
      },
      submitter: {
        name: practiceInfo!.name!,
        npi: practiceInfo!.npi!,
        taxId: practiceInfo!.tax_id!,
        address: { street: practiceInfo!.address!, city: '', state: '', zip: '' },
        phone: practiceInfo?.phone || '',
        contactName: practiceInfo!.name!,
      },
      receiver: {
        name: payer.name || claim.payerName || '',
        electronicPayerId: payer.electronic_payer_id!,
      },
      billingProvider: {
        name: practiceInfo!.name!,
        npi: practiceInfo!.npi!,
        taxId: practiceInfo!.tax_id!,
        address: { street: practiceInfo!.address!, city: '', state: '', zip: '' },
        phone: practiceInfo?.phone || '',
      },
      subscriber: {
        firstName: patient.firstName,
        lastName: patient.lastName,
        memberId: insurance.member_id!,
        groupNumber: insurance.group_number || '',
        dateOfBirth: patient.dateOfBirth!,
        gender: (patient.gender?.charAt(0).toUpperCase() as 'M' | 'F') || 'U',
        address: { street: patient.address || '', city: '', state: '', zip: '' },
        // Was `=== 'self' ? '18' : '18'` — identical branches, so every claim
        // asserted the subscriber was the patient regardless of the chart.
        relationshipCode: relationshipCode(insurance.relationship_to_patient),
        payerResponsibilityCode: insurance.is_primary ? 'P' : 'S',
      },
      claim: {
        claimId: claim.id.substring(0, 20),
        totalCharge: claim.totalBilled,
        serviceDate: claim.serviceDate,
        placeOfService: '11',
        frequencyCode: '1',
        providerSignatureOnFile: true,
        releaseInfoCode: 'Y',
        assignmentAccepted: 'Y',
      },
      diagnoses: (claim.claimData?.diagnoses ?? []).map((d: unknown) => ({
        code: diagnosisCodeOf(d)!,
        qualifier: 'ABK' as const,
      })),
      serviceLines: (claim.claimData?.serviceLines ?? []).map((sl: any, idx: number) => ({
        lineNumber: idx + 1,
        cptCode: procedureCodeOf(sl)!,
        charge: sl.charge ?? claim.totalBilled,
        units: sl.units || 1,
        serviceDate: claim.serviceDate,
        diagnosisPointers: [1],
        placeOfService: '11',
      })),
    };
  };

  const validateSelectedClaims = async () => {
    setValidating(true);
    const results = new Map<string, ValidationStatus>();

    for (const claimId of selectedClaims) {
      const claim = claims.find(c => c.id === claimId);
      if (!claim) continue;

      // Readiness first: it names the missing field, where the old path could
      // only say "Failed to build claim data" — which told an operator nothing
      // about which of a dozen values was absent.
      const readiness = readinessOf(claim);
      if (!readiness.isValid) {
        results.set(claimId, {
          claimId,
          isValid: false,
          errors: readiness.errors,
          warnings: readiness.warnings,
        });
        continue;
      }

      const ediData = buildEDIClaimData(claim);
      if (!ediData) {
        results.set(claimId, {
          claimId,
          isValid: false,
          errors: [{ field: 'claim', message: 'Failed to build claim data', severity: 'error' }],
          warnings: [],
        });
        continue;
      }

      const validation = validateClaimForEDI(ediData);
      results.set(claimId, {
        claimId,
        isValid: validation.isValid,
        errors: validation.errors,
        warnings: validation.warnings,
      });
    }

    setValidationResults(results);
    setValidating(false);

    const validCount = Array.from(results.values()).filter(r => r.isValid).length;
    const invalidCount = results.size - validCount;

    toast({
      title: 'Validation Complete',
      description: `${validCount} claims valid, ${invalidCount} claims have errors`,
      variant: invalidCount > 0 ? 'destructive' : 'default',
    });
  };

  const exportSelectedClaims = async (format: 'edi' | 'json') => {
    if (selectedClaims.size === 0) {
      toast({ title: 'No Claims Selected', description: 'Please select claims to export', variant: 'destructive' });
      return;
    }

    setExporting(true);
    const selectedClaimData = claims.filter(c => selectedClaims.has(c.id));
    
    try {
      if (format === 'edi') {
        if (selectedClaimData.length === 1) {
          // Single claim export
          const ediData = buildEDIClaimData(selectedClaimData[0]);
          if (!ediData) {
            toast({ title: 'Export Failed', description: 'Failed to build claim data', variant: 'destructive' });
            return;
          }

          const result = generateEDI837P(ediData);
          if (result.success && result.content) {
            downloadFile(result.content, result.filename || '837P.edi', 'text/plain');
            toast({ title: 'Export Successful', description: `Downloaded ${result.filename}` });
          } else {
            setCurrentValidationErrors(result.errors?.map(e => ({ field: '', message: e, severity: 'error' as const })) || []);
            setShowValidationDialog(true);
          }
        } else {
          // Batch export.
          //
          // This used to address the interchange to the literal strings
          // 'CLEARINGHOUSE' and 'CLRH', with 'SENDER' as a fallback sender.
          // Those are not identifiers — a file addressed with them is either
          // rejected or, worse, routed somewhere by coincidence. There is no
          // configured clearinghouse in this schema, so a batch cannot honestly
          // be addressed at all and the export is refused rather than sent
          // somewhere invented.
          const unready = selectedClaimData
            .map((claim) => ({ claim, readiness: readinessOf(claim) }))
            .filter((r) => !r.readiness.isValid);

          if (unready.length > 0) {
            setCurrentValidationErrors(
              unready.flatMap(({ claim, readiness }) =>
                readiness.errors.map((e) => ({
                  ...e,
                  message: `${claim.patientName}: ${e.message}`,
                })),
              ),
            );
            setShowValidationDialog(true);
            return;
          }

          if (!practiceInfo?.npi) {
            setCurrentValidationErrors([
              {
                field: 'practice.npi',
                message: 'Practice NPI is required as the interchange sender ID',
                severity: 'error',
              },
            ]);
            setShowValidationDialog(true);
            return;
          }

          setCurrentValidationErrors([
            {
              field: 'clearinghouse',
              message:
                'Batch export needs a configured clearinghouse (trading partner ID and receiver ID). ' +
                'None is configured, and the previous behaviour — addressing the file to "CLEARINGHOUSE"/"CLRH" — ' +
                'sent a claim file to an identifier that does not exist. Export claims individually to a matched ' +
                'payer, or configure a clearinghouse first.',
              severity: 'error',
            },
          ]);
          setShowValidationDialog(true);
          return;

        }
      } else {
        // JSON export. Refuses the same claims the EDI path refuses — otherwise
        // this becomes a way to get an unvalidated claim out of the system, and
        // buildEDIClaimData returns null for those, so the file would contain
        // `null` entries a reader would have to notice.
        const unready = selectedClaimData
          .map((claim) => ({ claim, readiness: readinessOf(claim) }))
          .filter((r) => !r.readiness.isValid);

        if (unready.length > 0) {
          setCurrentValidationErrors(
            unready.flatMap(({ claim, readiness }) =>
              readiness.errors.map((e) => ({ ...e, message: `${claim.patientName}: ${e.message}` })),
            ),
          );
          setShowValidationDialog(true);
          return;
        }

        const exportData = selectedClaimData.map(claim => buildEDIClaimData(claim));
        const content = JSON.stringify(exportData, null, 2);
        downloadFile(content, `837P_export_${formatDate(new Date(), 'yyyyMMdd')}.json`, 'application/json');
        toast({ title: 'Export Successful', description: `Downloaded ${selectedClaimData.length} claims as JSON` });
      }
    } catch (error) {
      toast({ title: 'Export Failed', description: 'An error occurred during export', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  };

  const downloadFile = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const getValidationIcon = (claimId: string) => {
    const result = validationResults.get(claimId);
    if (!result) return null;
    if (result.isValid) return <CheckCircle className="w-4 h-4 text-success" />;
    if (result.errors.length > 0) return <AlertCircle className="w-4 h-4 text-destructive" />;
    if (result.warnings.length > 0) return <AlertTriangle className="w-4 h-4 text-warning" />;
    return null;
  };

  const showClaimErrors = (claimId: string) => {
    const result = validationResults.get(claimId);
    if (result) {
      setCurrentValidationErrors([...result.errors, ...result.warnings]);
      setShowValidationDialog(true);
    }
  };

  const filteredClaims = claims.filter(c => {
    const matchesSearch = c.patientName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.payerName?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'all' || c.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const validClaimsCount = Array.from(validationResults.values()).filter(r => r.isValid).length;
  const invalidClaimsCount = Array.from(validationResults.values()).filter(r => !r.isValid).length;

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between p-6 border-b border-border">
        <div>
          <h1 className="text-xl font-semibold text-foreground">EDI 837P Export</h1>
          <p className="text-sm text-muted-foreground">Generate electronic claim files for clearinghouse submission</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={fetchData} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Info Alert */}
      {!practiceInfo?.npi && (
        <div className="p-4 border-b border-border">
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Missing Practice Information</AlertTitle>
            <AlertDescription>
              Please configure your practice NPI and Tax ID in Practice Management before exporting claims.
            </AlertDescription>
          </Alert>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-6 border-b border-border">
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold">{claims.length}</div>
            <div className="text-sm text-muted-foreground">Available Claims</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold text-primary">{selectedClaims.size}</div>
            <div className="text-sm text-muted-foreground">Selected</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold text-primary">{validClaimsCount}</div>
            <div className="text-sm text-muted-foreground">Valid</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold text-destructive">{invalidClaimsCount}</div>
            <div className="text-sm text-muted-foreground">Has Errors</div>
          </CardContent>
        </Card>
      </div>

      {/* Filters & Actions */}
      <div className="p-6 border-b border-border flex flex-wrap gap-4 items-center justify-between">
        <div className="flex flex-wrap gap-4 flex-1">
          <div className="relative min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="Search claims..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10"
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[150px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Status</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="submitted">Submitted</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={validateSelectedClaims}
            disabled={selectedClaims.size === 0 || validating}
          >
            {validating ? (
              <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <CheckCircle className="w-4 h-4 mr-2" />
            )}
            Validate ({selectedClaims.size})
          </Button>
          <Button
            variant="outline"
            onClick={() => exportSelectedClaims('json')}
            disabled={selectedClaims.size === 0 || exporting}
          >
            <FileText className="w-4 h-4 mr-2" />
            Export JSON
          </Button>
          <Button
            onClick={() => exportSelectedClaims('edi')}
            disabled={selectedClaims.size === 0 || exporting}
          >
            {exporting ? (
              <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <FileDown className="w-4 h-4 mr-2" />
            )}
            Export 837P
          </Button>
        </div>
      </div>

      {/* Claims Table */}
      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center h-48">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
          </div>
        ) : filteredClaims.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-center">
            <FileText className="w-12 h-12 text-muted-foreground mb-4" />
            <h3 className="font-medium text-muted-foreground">No Claims Ready for Export</h3>
            <p className="text-sm text-muted-foreground mt-1">
              Create and finalize claims in Claims Management first
            </p>
          </div>
        ) : (
          <Card>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12">
                    <Checkbox
                      checked={selectedClaims.size === filteredClaims.length && filteredClaims.length > 0}
                      onCheckedChange={selectAllClaims}
                    />
                  </TableHead>
                  <TableHead>Patient</TableHead>
                  <TableHead>Payer</TableHead>
                  <TableHead>Service Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-center">Validation</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredClaims.map((claim) => (
                  <TableRow
                    key={claim.id}
                    className={selectedClaims.has(claim.id) ? 'bg-accent/50' : ''}
                  >
                    <TableCell>
                      <Checkbox
                        checked={selectedClaims.has(claim.id)}
                        onCheckedChange={() => toggleClaimSelection(claim.id)}
                      />
                    </TableCell>
                    <TableCell className="font-medium">{claim.patientName}</TableCell>
                    <TableCell>{claim.payerName || '-'}</TableCell>
                    <TableCell>{formatDate(claim.serviceDate, 'MM/dd/yyyy')}</TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {claim.status.charAt(0).toUpperCase() + claim.status.slice(1)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">${claim.totalBilled.toFixed(2)}</TableCell>
                    <TableCell className="text-center">
                      {validationResults.has(claim.id) ? (
                        <button
                          onClick={() => showClaimErrors(claim.id)}
                          className="inline-flex items-center justify-center"
                        >
                          {getValidationIcon(claim.id)}
                        </button>
                      ) : (
                        <span className="text-muted-foreground text-sm">-</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      </div>

      {/* Validation Errors Dialog */}
      <Dialog open={showValidationDialog} onOpenChange={setShowValidationDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Validation Results</DialogTitle>
            <DialogDescription>
              The following issues were found during validation
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-80">
            <div className="space-y-3 p-1">
              {currentValidationErrors.map((error, idx) => (
                <div
                  key={idx}
                  className={`p-3 rounded-lg border ${
                    error.severity === 'error'
                      ? 'bg-destructive border-destructive dark:bg-destructive/10 dark:border-destructive'
                      : 'bg-warning border-warning dark:bg-warning/10 dark:border-warning'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {error.severity === 'error' ? (
                      <AlertCircle className="w-4 h-4 text-destructive mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-warning mt-0.5" />
                    )}
                    <div>
                      {error.field && (
                        <p className="text-xs font-medium text-muted-foreground">{error.field}</p>
                      )}
                      <p className="text-sm">{error.message}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </ScrollArea>
          <DialogFooter>
            <Button onClick={() => setShowValidationDialog(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
