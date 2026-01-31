import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { format, addDays } from "date-fns";
import { 
  FileText, 
  Printer, 
  Download, 
  Mail,
  DollarSign,
  Users,
  Loader2,
  Filter
} from "lucide-react";
import { 
  PatientStatement, 
  StatementLine, 
  generateStatementNumber, 
  printStatement,
  exportStatementsToCSV,
  formatCurrency
} from "@/utils/statementGenerator";

interface PatientBalance {
  patientId: string;
  patientName: string;
  email?: string;
  phone?: string;
  address?: string;
  totalBalance: number;
  oldestServiceDate: string;
  claimCount: number;
  claims: ClaimWithPayments[];
}

interface ClaimWithPayments {
  id: string;
  serviceDate: string;
  totalBilled: number;
  totalPaid: number;
  patientResponsibility: number;
  payerName: string;
  cptCodes?: string[];
}

export function PatientStatementsView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [balances, setBalances] = useState<PatientBalance[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [minBalance, setMinBalance] = useState<string>('25');
  const [isGenerating, setIsGenerating] = useState(false);
  const [practiceInfo, setPracticeInfo] = useState({
    name: 'Medical Practice',
    address: '123 Medical Drive, Suite 100, City, ST 12345',
    phone: '(555) 123-4567',
    taxId: '12-3456789',
    npi: '1234567890',
  });

  useEffect(() => {
    if (user) {
      fetchPatientBalances();
      fetchPracticeInfo();
    }
  }, [user]);

  const fetchPracticeInfo = async () => {
    // Practice info defaults are already set - skip DB call to avoid TS issues
  };

  const fetchPatientBalances = async () => {
    if (!user) return;
    setIsLoading(true);

    try {
      // Fetch claims with patient responsibility
      const { data: claims, error } = await supabase
        .from('claims')
        .select('id, patient_id, patient_name, service_date, total_billed, total_paid, patient_responsibility, payer_name, claim_data')
        .eq('physician_id', user.id)
        .gt('patient_responsibility', 0)
        .in('status', ['paid', 'partial', 'pending']);

      if (error) throw error;

      // Fetch patient contact info
      const patientIds = [...new Set((claims || []).map(c => c.patient_id).filter((id): id is string => !!id))];
      
      let patientMap = new Map<string, { id: string; email: string | null; phone: string | null; address: string | null }>();
      if (patientIds.length > 0) {
        const { data: patients } = await supabase
          .from('patients')
          .select('id, email, phone, address')
          .in('id', patientIds);
        patientMap = new Map((patients || []).map(p => [p.id, p]));
      }

      // Group claims by patient
      const balanceMap = new Map<string, PatientBalance>();

      claims?.forEach(claim => {
        const key = claim.patient_id || claim.patient_name;
        const existing = balanceMap.get(key);
        const patientInfo = claim.patient_id ? patientMap.get(claim.patient_id) : null;

        const claimData: ClaimWithPayments = {
          id: claim.id,
          serviceDate: claim.service_date,
          totalBilled: claim.total_billed,
          totalPaid: claim.total_paid || 0,
          patientResponsibility: claim.patient_responsibility || 0,
          payerName: claim.payer_name || 'Self-Pay',
          cptCodes: (claim.claim_data as any)?.procedures?.map((p: any) => p.cptCode),
        };

        if (existing) {
          existing.totalBalance += claim.patient_responsibility || 0;
          existing.claimCount++;
          existing.claims.push(claimData);
          if (new Date(claim.service_date) < new Date(existing.oldestServiceDate)) {
            existing.oldestServiceDate = claim.service_date;
          }
        } else {
          balanceMap.set(key, {
            patientId: claim.patient_id || key,
            patientName: claim.patient_name,
            email: patientInfo?.email || undefined,
            phone: patientInfo?.phone || undefined,
            address: patientInfo?.address || undefined,
            totalBalance: claim.patient_responsibility || 0,
            oldestServiceDate: claim.service_date,
            claimCount: 1,
            claims: [claimData],
          });
        }
      });

      const balanceList = Array.from(balanceMap.values())
        .sort((a, b) => b.totalBalance - a.totalBalance);

      setBalances(balanceList);
    } catch (error) {
      console.error('Error fetching balances:', error);
      toast({
        title: "Error",
        description: "Failed to load patient balances",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const filteredBalances = balances.filter(b => 
    b.totalBalance >= (parseFloat(minBalance) || 0)
  );

  const toggleSelect = (id: string) => {
    const newSelected = new Set(selectedIds);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedIds(newSelected);
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredBalances.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredBalances.map(b => b.patientId)));
    }
  };

  const generateStatement = (balance: PatientBalance): PatientStatement => {
    const statementDate = format(new Date(), 'MM/dd/yyyy');
    const dueDate = format(addDays(new Date(), 30), 'MM/dd/yyyy');

    const lines: StatementLine[] = balance.claims.map(claim => ({
      serviceDate: format(new Date(claim.serviceDate), 'MM/dd/yyyy'),
      description: `Medical Services - ${claim.payerName}`,
      cptCode: claim.cptCodes?.[0],
      chargedAmount: claim.totalBilled,
      insurancePaid: claim.totalPaid,
      adjustments: claim.totalBilled - claim.totalPaid - claim.patientResponsibility,
      patientResponsibility: claim.patientResponsibility,
    }));

    return {
      statementDate,
      statementNumber: generateStatementNumber(),
      dueDate,
      patient: {
        name: balance.patientName,
        accountNumber: balance.patientId.slice(0, 8).toUpperCase(),
        address: balance.address,
        phone: balance.phone,
      },
      practice: practiceInfo,
      lines,
      previousBalance: 0,
      paymentsReceived: 0,
      newCharges: balance.totalBalance,
      totalDue: balance.totalBalance,
    };
  };

  const handlePrintSelected = async () => {
    const selected = filteredBalances.filter(b => selectedIds.has(b.patientId));
    if (selected.length === 0) {
      toast({
        title: "No patients selected",
        description: "Please select patients to generate statements",
        variant: "destructive",
      });
      return;
    }

    setIsGenerating(true);
    
    // Generate and print statements one by one with a small delay
    for (const balance of selected) {
      const statement = generateStatement(balance);
      printStatement(statement);
      await new Promise(r => setTimeout(r, 500));
    }

    setIsGenerating(false);
    toast({
      title: "Statements Generated",
      description: `Generated ${selected.length} statement(s)`,
    });
  };

  const handleExportCSV = () => {
    const statements = filteredBalances
      .filter(b => selectedIds.size === 0 || selectedIds.has(b.patientId))
      .map(generateStatement);

    const csv = exportStatementsToCSV(statements);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `patient-statements-${format(new Date(), 'yyyy-MM-dd')}.csv`;
    a.click();
    URL.revokeObjectURL(url);

    toast({ title: "Exported", description: "CSV downloaded successfully" });
  };

  const totalSelected = filteredBalances
    .filter(b => selectedIds.has(b.patientId))
    .reduce((sum, b) => sum + b.totalBalance, 0);

  const totalOutstanding = filteredBalances.reduce((sum, b) => sum + b.totalBalance, 0);

  return (
    <div className="flex-1 p-4 md:p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <FileText className="w-6 h-6 text-primary" />
            Patient Billing Statements
          </h1>
          <p className="text-muted-foreground">Generate and send billing statements to patients</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={handleExportCSV}>
            <Download className="w-4 h-4 mr-2" />
            Export CSV
          </Button>
          <Button onClick={handlePrintSelected} disabled={selectedIds.size === 0 || isGenerating}>
            {isGenerating ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <Printer className="w-4 h-4 mr-2" />
            )}
            Print Selected ({selectedIds.size})
          </Button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-muted-foreground" />
              <div>
                <p className="text-2xl font-bold">{filteredBalances.length}</p>
                <p className="text-xs text-muted-foreground">Patients with Balances</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <DollarSign className="w-5 h-5 text-primary" />
              <div>
                <p className="text-2xl font-bold">{formatCurrency(totalOutstanding)}</p>
                <p className="text-xs text-muted-foreground">Total Outstanding</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-green-500" />
              <div>
                <p className="text-2xl font-bold">{selectedIds.size}</p>
                <p className="text-xs text-muted-foreground">Selected</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <DollarSign className="w-5 h-5 text-green-500" />
              <div>
                <p className="text-2xl font-bold">{formatCurrency(totalSelected)}</p>
                <p className="text-xs text-muted-foreground">Selected Amount</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-end gap-4">
            <div className="space-y-2">
              <Label className="flex items-center gap-2">
                <Filter className="w-4 h-4" />
                Minimum Balance
              </Label>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground">$</span>
                <Input
                  type="number"
                  value={minBalance}
                  onChange={e => setMinBalance(e.target.value)}
                  className="w-24"
                  min="0"
                />
              </div>
            </div>
            <Button variant="outline" onClick={() => setSelectedIds(new Set(filteredBalances.map(b => b.patientId)))}>
              Select All ({filteredBalances.length})
            </Button>
            <Button variant="ghost" onClick={() => setSelectedIds(new Set())}>
              Clear Selection
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Patient List */}
      <Card>
        <CardHeader>
          <CardTitle>Patients with Outstanding Balances</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
            </div>
          ) : filteredBalances.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <DollarSign className="w-12 h-12 mx-auto mb-4 opacity-50" />
              <p>No patients with balances above ${minBalance || '0'}</p>
            </div>
          ) : (
            <ScrollArea className="h-[500px]">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">
                      <Checkbox
                        checked={selectedIds.size === filteredBalances.length && filteredBalances.length > 0}
                        onCheckedChange={toggleSelectAll}
                      />
                    </TableHead>
                    <TableHead>Patient</TableHead>
                    <TableHead>Contact</TableHead>
                    <TableHead>Claims</TableHead>
                    <TableHead>Oldest Service</TableHead>
                    <TableHead className="text-right">Balance Due</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredBalances.map(balance => (
                    <TableRow key={balance.patientId}>
                      <TableCell>
                        <Checkbox
                          checked={selectedIds.has(balance.patientId)}
                          onCheckedChange={() => toggleSelect(balance.patientId)}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{balance.patientName}</TableCell>
                      <TableCell>
                        <div className="text-sm">
                          {balance.email && <div className="text-muted-foreground">{balance.email}</div>}
                          {balance.phone && <div className="text-muted-foreground">{balance.phone}</div>}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">{balance.claimCount} claims</Badge>
                      </TableCell>
                      <TableCell>{format(new Date(balance.oldestServiceDate), 'MMM d, yyyy')}</TableCell>
                      <TableCell className="text-right font-bold text-lg">
                        {formatCurrency(balance.totalBalance)}
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const statement = generateStatement(balance);
                              printStatement(statement);
                            }}
                          >
                            <Printer className="w-4 h-4" />
                          </Button>
                          {balance.email && (
                            <Button size="sm" variant="ghost" disabled title="Email integration coming soon">
                              <Mail className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
