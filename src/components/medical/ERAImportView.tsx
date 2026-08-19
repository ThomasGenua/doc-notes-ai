import { useState, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { format } from "date-fns";
import { 
  Upload, 
  FileText, 
  CheckCircle2, 
  XCircle, 
  AlertTriangle,
  DollarSign,
  Loader2,
  Download,
  Play,
  RefreshCw,
  Link2,
  Link2Off
} from "lucide-react";
import { parseERA835, generateSampleERA835, ERA835Payment, ERA835Claim } from "@/utils/era835Parser";
import { classifyAdjustments, CARC_MAP } from "@/utils/carcCodes";

interface MatchedClaim extends ERA835Claim {
  matchedClaimId?: string;
  isMatched: boolean;
}

export function ERAImportView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isPosting, setIsPosting] = useState(false);
  const [parsedData, setParsedData] = useState<ERA835Payment | null>(null);
  const [matchedClaims, setMatchedClaims] = useState<MatchedClaim[]>([]);
  const [fileName, setFileName] = useState<string>('');

  const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    setIsLoading(true);

    try {
      const content = await file.text();
      const parsed = parseERA835(content);

      if (!parsed) {
        throw new Error('Failed to parse ERA file');
      }

      setParsedData(parsed);
      await matchClaimsToDatabase(parsed.claims);

      toast({
        title: "File Parsed Successfully",
        description: `Found ${parsed.claims.length} claims in remittance`,
      });
    } catch (error: any) {
      console.error('Error parsing ERA file:', error);
      toast({
        title: "Parse Error",
        description: error.message || "Failed to parse ERA file",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const matchClaimsToDatabase = async (claims: ERA835Claim[]) => {
    if (!user) return;

    const claimNumbers = claims.map(c => c.claimNumber);

    // Try to match by claim number
    const { data: dbClaims } = await supabase
      .from('claims')
      .select('id, claim_number, patient_name')
      .eq('physician_id', user.id)
      .in('claim_number', claimNumbers);

    const claimMap = new Map(dbClaims?.map(c => [c.claim_number, c]) || []);

    const matched: MatchedClaim[] = claims.map(claim => {
      const dbMatch = claimMap.get(claim.claimNumber);
      return {
        ...claim,
        matchedClaimId: dbMatch?.id,
        isMatched: !!dbMatch,
      };
    });

    setMatchedClaims(matched);
  };

  const handleLoadSample = () => {
    setIsLoading(true);
    setFileName('sample-era-835.edi');

    try {
      const sampleContent = generateSampleERA835();
      const parsed = parseERA835(sampleContent);

      if (parsed) {
        setParsedData(parsed);
        // For sample data, we won't have real matches
        setMatchedClaims(parsed.claims.map(c => ({
          ...c,
          isMatched: false,
        })));

        toast({
          title: "Sample Loaded",
          description: "Sample ERA 835 file loaded for demonstration",
        });
      }
    } catch (error) {
      console.error('Error loading sample:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const handlePostPayments = async () => {
    if (!user || !parsedData) return;

    const matchedOnly = matchedClaims.filter(c => c.isMatched && c.matchedClaimId);
    if (matchedOnly.length === 0) {
      toast({
        title: "No Matched Claims",
        description: "No claims could be matched to post payments",
        variant: "destructive",
      });
      return;
    }

    setIsPosting(true);

    try {
      let posted = 0;
      let patientBillsCreated = 0;

      // Record the batch first
      const { data: batchRow } = await supabase
        .from('era_batches')
        .insert({
          physician_id: user.id,
          file_name: fileName,
          payer_name: parsedData.payerName,
          trace_number: parsedData.traceNumber,
          payment_date: parsedData.paymentDate || new Date().toISOString().split('T')[0],
          payment_amount: parsedData.paymentAmount,
          claims_total: matchedClaims.length,
          claims_matched: matchedOnly.length,
          raw_summary: { check: parsedData.checkEftNumber, payee: parsedData.payeeName },
        })
        .select('id')
        .single();

      // Fetch patient_ids for matched claims so we can auto-bill responsibility
      const matchedClaimIds = matchedOnly.map(c => c.matchedClaimId!);
      const { data: claimsForPatients } = await supabase
        .from('claims')
        .select('id, patient_id')
        .in('id', matchedClaimIds);
      const patientByClaim = new Map(claimsForPatients?.map(c => [c.id, c.patient_id]) || []);

      for (const claim of matchedOnly) {
        const { error: paymentError } = await supabase
          .from('claim_payments')
          .insert({
            claim_id: claim.matchedClaimId!,
            physician_id: user.id,
            amount: claim.paidAmount,
            payment_type: parsedData.checkEftNumber === 'EFT' ? 'insurance_eft' : 'insurance_check',
            payment_date: parsedData.paymentDate || new Date().toISOString().split('T')[0],
            check_number: parsedData.traceNumber,
            notes: `ERA Import - ${parsedData.payerName}`,
          });

        if (paymentError) {
          console.error('Error posting payment:', paymentError);
          continue;
        }

        // Classify denial/adjustments via CARC map
        const classification = classifyAdjustments(claim.adjustments);
        const newStatus = claim.status === 'denied' ? 'denied' : claim.paidAmount > 0 ? 'paid' : 'pending';

        const eraDataJson = {
          traceNumber: parsedData.traceNumber,
          paymentDate: parsedData.paymentDate,
          batchId: batchRow?.id,
          classification,
          adjustments: claim.adjustments.map(a => ({
            groupCode: a.groupCode,
            reasonCode: a.reasonCode,
            amount: a.amount,
            description: a.description || CARC_MAP[a.reasonCode]?.description || null,
          })),
        };

        await supabase
          .from('claims')
          .update({
            status: newStatus,
            total_paid: claim.paidAmount,
            patient_responsibility: claim.patientResponsibility,
            era_data: eraDataJson,
            denial_reason: claim.denialReason || classification.description,
            denial_code: classification.primaryCode,
            suggested_action: classification.action,
          })
          .eq('id', claim.matchedClaimId!);

        // Auto-create patient bill for outstanding responsibility
        const patientId = patientByClaim.get(claim.matchedClaimId!);
        if (patientId && claim.patientResponsibility > 0) {
          // Same three nonexistent columns as the denial workqueue: this table
          // is scoped through the patient, and records a date via created_at.
          const { error: billErr } = await supabase.from('patient_payments').insert({
            patient_id: patientId,
            claim_id: claim.matchedClaimId!,
            amount: claim.patientResponsibility,
            status: 'pending',
            notes: `Patient responsibility — auto-billed from ERA ${parsedData.traceNumber} (${parsedData.payerName})`,
          });
          if (!billErr) patientBillsCreated++;
        }

        posted++;
      }

      if (batchRow?.id) {
        // The batch's own record of how many claims it posted. Unchecked, a
        // reconciliation against the ERA reads a count that was never stored.
        const { error } = await supabase.from('era_batches').update({ claims_posted: posted }).eq('id', batchRow.id);
        if (error) {
          toast({
            title: "Payments posted, but the batch total did not save",
            description: `${error.message}. The claims are updated; this batch will not reconcile.`,
            variant: "destructive",
          });
        }
      }

      toast({
        title: "Payments Posted",
        description: `Posted ${posted}/${matchedOnly.length} payments · Created ${patientBillsCreated} patient bill(s)`,
      });

      setParsedData(null);
      setMatchedClaims([]);
      setFileName('');

    } catch (error) {
      console.error('Error posting payments:', error);
      toast({
        title: "Error",
        description: "Failed to post payments",
        variant: "destructive",
      });
    } finally {
      setIsPosting(false);
    }
  };

  const handleClear = () => {
    setParsedData(null);
    setMatchedClaims([]);
    setFileName('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const getStatusBadge = (claim: MatchedClaim) => {
    if (claim.status === 'denied') {
      return <Badge variant="destructive"><XCircle className="w-3 h-3 mr-1" /> Denied</Badge>;
    }
    if (claim.status === 'partial') {
      return <Badge className="bg-warning"><AlertTriangle className="w-3 h-3 mr-1" /> Partial</Badge>;
    }
    return <Badge className="bg-success"><CheckCircle2 className="w-3 h-3 mr-1" /> Paid</Badge>;
  };

  const matchedCount = matchedClaims.filter(c => c.isMatched).length;
  const unmatchedCount = matchedClaims.length - matchedCount;
  const totalPaid = matchedClaims.reduce((sum, c) => sum + c.paidAmount, 0);

  return (
    <div className="flex-1 p-4 md:p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Upload className="w-6 h-6 text-primary" />
            ERA/835 Import
          </h1>
          <p className="text-muted-foreground">Import Electronic Remittance Advice files for payment posting</p>
        </div>
        {parsedData && (
          <Button variant="outline" onClick={handleClear}>
            <RefreshCw className="w-4 h-4 mr-2" />
            Clear & Start Over
          </Button>
        )}
      </div>

      {!parsedData ? (
        <Card>
          <CardHeader>
            <CardTitle>Upload ERA 835 File</CardTitle>
            <CardDescription>
              Import an Electronic Remittance Advice (835) file from your clearinghouse or payer
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div 
              className="border-2 border-dashed border-muted-foreground/25 rounded-lg p-12 text-center cursor-pointer hover:border-primary/50 transition-colors"
              onClick={() => fileInputRef.current?.click()}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".835,.edi,.txt"
                onChange={handleFileSelect}
                className="hidden"
              />
              {isLoading ? (
                <Loader2 className="w-12 h-12 mx-auto mb-4 text-muted-foreground animate-spin" />
              ) : (
                <FileText className="w-12 h-12 mx-auto mb-4 text-muted-foreground" />
              )}
              <p className="text-lg font-medium">Click to upload or drag and drop</p>
              <p className="text-sm text-muted-foreground mt-1">
                Supports .835, .edi, and .txt files in X12 835 format
              </p>
            </div>

            <Separator />

            <div className="text-center">
              <p className="text-sm text-muted-foreground mb-3">Don't have an ERA file? Try a sample:</p>
              <Button variant="outline" onClick={handleLoadSample}>
                <Download className="w-4 h-4 mr-2" />
                Load Sample ERA 835
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Remittance Summary */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Remittance Summary</CardTitle>
                  <CardDescription>{fileName}</CardDescription>
                </div>
                <Badge variant="outline" className="text-lg px-4 py-2">
                  <DollarSign className="w-4 h-4 mr-1" />
                  {parsedData.paymentAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <p className="text-sm text-muted-foreground">Payer</p>
                  <p className="font-medium">{parsedData.payerName || 'Unknown'}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Payment Date</p>
                  <p className="font-medium">{parsedData.paymentDate || 'Not specified'}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Trace Number</p>
                  <p className="font-medium font-mono">{parsedData.traceNumber || 'N/A'}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Payment Method</p>
                  <p className="font-medium">{parsedData.checkEftNumber}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Match Stats */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-2">
                  <FileText className="w-5 h-5 text-muted-foreground" />
                  <div>
                    <p className="text-2xl font-bold">{matchedClaims.length}</p>
                    <p className="text-xs text-muted-foreground">Total Claims</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-2">
                  <Link2 className="w-5 h-5 text-success" />
                  <div>
                    <p className="text-2xl font-bold text-success">{matchedCount}</p>
                    <p className="text-xs text-muted-foreground">Matched</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-2">
                  <Link2Off className="w-5 h-5 text-warning" />
                  <div>
                    <p className="text-2xl font-bold text-warning">{unmatchedCount}</p>
                    <p className="text-xs text-muted-foreground">Unmatched</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-2">
                  <DollarSign className="w-5 h-5 text-primary" />
                  <div>
                    <p className="text-2xl font-bold">${totalPaid.toLocaleString()}</p>
                    <p className="text-xs text-muted-foreground">Total Paid</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {unmatchedCount > 0 && (
            <Alert>
              <AlertTriangle className="w-4 h-4" />
              <AlertDescription>
                {unmatchedCount} claim(s) could not be matched to existing records. These will need to be posted manually or the claim numbers verified.
              </AlertDescription>
            </Alert>
          )}

          {/* Claims Table */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Claim Details</CardTitle>
                <Button 
                  onClick={handlePostPayments} 
                  disabled={matchedCount === 0 || isPosting}
                >
                  {isPosting ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4 mr-2" />
                  )}
                  Post Matched Payments ({matchedCount})
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <Tabs defaultValue="all">
                <TabsList>
                  <TabsTrigger value="all">All ({matchedClaims.length})</TabsTrigger>
                  <TabsTrigger value="matched">Matched ({matchedCount})</TabsTrigger>
                  <TabsTrigger value="unmatched">Unmatched ({unmatchedCount})</TabsTrigger>
                </TabsList>

                <TabsContent value="all">
                  <ClaimsTable claims={matchedClaims} getStatusBadge={getStatusBadge} />
                </TabsContent>
                <TabsContent value="matched">
                  <ClaimsTable claims={matchedClaims.filter(c => c.isMatched)} getStatusBadge={getStatusBadge} />
                </TabsContent>
                <TabsContent value="unmatched">
                  <ClaimsTable claims={matchedClaims.filter(c => !c.isMatched)} getStatusBadge={getStatusBadge} />
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function ClaimsTable({ 
  claims, 
  getStatusBadge 
}: { 
  claims: MatchedClaim[];
  getStatusBadge: (claim: MatchedClaim) => React.ReactNode;
}) {
  if (claims.length === 0) {
    return (
      <div className="text-center py-8 text-muted-foreground">
        <FileText className="w-12 h-12 mx-auto mb-4 opacity-50" />
        <p>No claims in this category</p>
      </div>
    );
  }

  return (
    <ScrollArea className="h-[400px]">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Match</TableHead>
            <TableHead>Claim #</TableHead>
            <TableHead>Patient</TableHead>
            <TableHead>Service Date</TableHead>
            <TableHead className="text-right">Charged</TableHead>
            <TableHead className="text-right">Paid</TableHead>
            <TableHead className="text-right">Patient Resp</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {claims.map((claim, index) => (
            <TableRow key={index}>
              <TableCell>
                {claim.isMatched ? (
                  <Link2 className="w-4 h-4 text-success" />
                ) : (
                  <Link2Off className="w-4 h-4 text-muted-foreground" />
                )}
              </TableCell>
              <TableCell className="font-mono">{claim.claimNumber}</TableCell>
              <TableCell>{claim.patientName || 'Unknown'}</TableCell>
              <TableCell>{claim.serviceDate || '-'}</TableCell>
              <TableCell className="text-right">${claim.chargedAmount.toLocaleString()}</TableCell>
              <TableCell className="text-right font-medium">${claim.paidAmount.toLocaleString()}</TableCell>
              <TableCell className="text-right">${claim.patientResponsibility.toLocaleString()}</TableCell>
              <TableCell>{getStatusBadge(claim)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </ScrollArea>
  );
}
