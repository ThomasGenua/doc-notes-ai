import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { format, addDays, startOfToday } from "date-fns";
import { 
  Shield, 
  Play, 
  Download, 
  CheckCircle2, 
  XCircle, 
  AlertTriangle, 
  Loader2,
  Calendar,
  Users,
  RefreshCw
} from "lucide-react";

interface PatientEligibility {
  id: string;
  patientId: string;
  patientName: string;
  appointmentDate: string;
  appointmentType: string;
  payerName: string;
  memberId: string;
  // 'unknown' is distinct from 'inactive'. Collapsing the two told the front
  // desk a patient had no coverage when the truth was that coverage could not
  // be determined — a difference a patient gets billed over.
  status: 'pending' | 'checking' | 'active' | 'inactive' | 'unknown' | 'error';
  planName?: string;
  copay?: number;
  deductibleRemaining?: number;
  errorMessage?: string;
}

export function BatchEligibilityView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [eligibilityList, setEligibilityList] = useState<PatientEligibility[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [verifyProgress, setVerifyProgress] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [dateRange, setDateRange] = useState({
    start: format(startOfToday(), 'yyyy-MM-dd'),
    end: format(addDays(startOfToday(), 7), 'yyyy-MM-dd'),
  });
  const [payerFilter, setPayerFilter] = useState<string>('all');
  const [payers, setPayers] = useState<string[]>([]);
  // Set when any response comes back flagged as sample data, so the banner
  // reflects what was actually returned rather than a build-time assumption.
  const [sawSimulated, setSawSimulated] = useState(false);

  useEffect(() => {
    if (user) {
      fetchAppointmentsWithInsurance();
    }
  }, [user, dateRange]);

  const fetchAppointmentsWithInsurance = async () => {
    if (!user) return;
    setIsLoading(true);

    try {
      // Fetch upcoming appointments
      const { data: appointments, error: apptError } = await supabase
        .from('appointments')
        .select('id, patient_id, patient_name, scheduled_at, appointment_type')
        .eq('physician_id', user.id)
        .gte('scheduled_at', dateRange.start)
        .lte('scheduled_at', dateRange.end + 'T23:59:59')
        .in('status', ['scheduled', 'confirmed'])
        .order('scheduled_at');

      if (apptError) throw apptError;

      // Get unique patient IDs
      const patientIds = [...new Set(appointments?.map(a => a.patient_id).filter(Boolean))];

      // Fetch insurance for those patients
      const { data: insurance, error: insError } = await supabase
        .from('patient_insurance')
        .select('patient_id, payer_name, member_id')
        .in('patient_id', patientIds)
        .eq('is_primary', true);

      if (insError) throw insError;

      // Build insurance map
      const insuranceMap = new Map(
        insurance?.map(i => [i.patient_id, i]) || []
      );

      // Build eligibility list
      const eligList: PatientEligibility[] = (appointments || [])
        .filter(a => a.patient_id && insuranceMap.has(a.patient_id))
        .map(a => {
          const ins = insuranceMap.get(a.patient_id)!;
          return {
            id: a.id,
            patientId: a.patient_id!,
            patientName: a.patient_name,
            appointmentDate: format(new Date(a.scheduled_at), 'MMM d, yyyy h:mm a'),
            appointmentType: a.appointment_type,
            payerName: ins.payer_name,
            memberId: ins.member_id,
            status: 'pending' as const,
          };
        });

      setEligibilityList(eligList);

      // Extract unique payers
      const uniquePayers = [...new Set(eligList.map(e => e.payerName))];
      setPayers(uniquePayers);

    } catch (error) {
      console.error('Error fetching appointments:', error);
      toast({
        title: "Error",
        description: "Failed to load appointments",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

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
    if (selectedIds.size === filteredList.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredList.map(e => e.id)));
    }
  };

  const filteredList = eligibilityList.filter(e => 
    payerFilter === 'all' || e.payerName === payerFilter
  );

  const verifySelected = async () => {
    const toVerify = filteredList.filter(e => selectedIds.has(e.id));
    if (toVerify.length === 0) {
      toast({
        title: "No patients selected",
        description: "Please select patients to verify",
        variant: "destructive",
      });
      return;
    }

    setIsVerifying(true);
    setVerifyProgress(0);

    for (let i = 0; i < toVerify.length; i++) {
      const item = toVerify[i];
      
      // Update status to checking
      setEligibilityList(prev => prev.map(e => 
        e.id === item.id ? { ...e, status: 'checking' as const } : e
      ));

      try {
        const { data, error } = await supabase.functions.invoke('verify-eligibility', {
          body: {
            payerId: item.payerName,
            memberId: item.memberId,
            subscriberDob: '1980-01-01', // Would come from patient record
            serviceDate: format(new Date(), 'yyyy-MM-dd'),
          },
        });

        if (error) throw error;
        if (data?.simulated) setSawSimulated(true);

        const status =
          data?.status === 'active' ? 'active' as const
          : data?.status === 'inactive' ? 'inactive' as const
          : 'unknown' as const;

        setEligibilityList(prev => prev.map(e => 
          e.id === item.id ? {
            ...e,
            status,
            planName: data.planName,
            copay: data.copay?.office,
            deductibleRemaining: data.deductible?.remaining,
            errorMessage: status === 'unknown' ? data?.notice : undefined,
          } : e
        ));

      } catch (error: any) {
        setEligibilityList(prev => prev.map(e => 
          e.id === item.id ? {
            ...e,
            status: 'error' as const,
            errorMessage: error.message || 'Verification failed',
          } : e
        ));
      }

      setVerifyProgress(((i + 1) / toVerify.length) * 100);
      
      // Small delay between requests
      if (i < toVerify.length - 1) {
        await new Promise(r => setTimeout(r, 500));
      }
    }

    setIsVerifying(false);
    toast({
      title: "Verification Complete",
      description: `Verified ${toVerify.length} patients`,
    });
  };

  const exportToCSV = () => {
    const headers = ['Patient Name', 'Appointment Date', 'Payer', 'Member ID', 'Status', 'Plan Name', 'Copay', 'Deductible Remaining'];
    const rows = filteredList.map(e => [
      e.patientName,
      e.appointmentDate,
      e.payerName,
      e.memberId,
      e.status,
      e.planName || '',
      e.copay?.toString() || '',
      e.deductibleRemaining?.toString() || '',
    ]);

    const csv = [headers, ...rows].map(row => row.map(c => `"${c}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `eligibility-verification-${format(new Date(), 'yyyy-MM-dd')}.csv`;
    a.click();
    URL.revokeObjectURL(url);

    toast({ title: "Exported", description: "CSV downloaded successfully" });
  };

  const getStatusBadge = (status: PatientEligibility['status']) => {
    switch (status) {
      case 'active':
        return <Badge className="bg-success"><CheckCircle2 className="w-3 h-3 mr-1" /> Active</Badge>;
      case 'inactive':
        return <Badge variant="destructive"><XCircle className="w-3 h-3 mr-1" /> Inactive</Badge>;
      case 'unknown':
        return <Badge variant="outline" className="text-warning"><AlertTriangle className="w-3 h-3 mr-1" /> Unknown</Badge>;
      case 'error':
        return <Badge variant="outline" className="text-destructive"><AlertTriangle className="w-3 h-3 mr-1" /> Error</Badge>;
      case 'checking':
        return <Badge variant="secondary"><Loader2 className="w-3 h-3 mr-1 animate-spin" /> Checking</Badge>;
      default:
        return <Badge variant="outline">Pending</Badge>;
    }
  };

  const stats = {
    total: filteredList.length,
    active: filteredList.filter(e => e.status === 'active').length,
    inactive: filteredList.filter(e => e.status === 'inactive').length,
    errors: filteredList.filter(e => e.status === 'error').length,
    pending: filteredList.filter(e => e.status === 'pending').length,
  };

  return (
    <div className="flex-1 p-4 md:p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Shield className="w-6 h-6 text-primary" />
            Batch Eligibility Verification
          </h1>
          <p className="text-muted-foreground">Verify insurance coverage for upcoming appointments</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={fetchAppointmentsWithInsurance} disabled={isLoading}>
            <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button variant="outline" onClick={exportToCSV} disabled={filteredList.length === 0}>
            <Download className="w-4 h-4 mr-2" />
            Export CSV
          </Button>
        </div>
      </div>

      {/* Shown only once a flagged response has come back, so it reflects what
          the service actually returned rather than a guess made at build time.
          These figures land on a worklist the front desk works from, and an
          invented copay reaches a patient as a quoted amount. */}
      {sawSimulated && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0 text-warning" />
          <span>
            <strong>Sample data — not payer responses.</strong> No clearinghouse is connected, so
            plan names, copays and deductibles below are illustrative. Verify with the payer before
            quoting or billing.
          </span>
        </div>
      )}

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-muted-foreground" />
              <div>
                <p className="text-2xl font-bold">{stats.total}</p>
                <p className="text-xs text-muted-foreground">Total Patients</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-success" />
              <div>
                <p className="text-2xl font-bold text-success">{stats.active}</p>
                <p className="text-xs text-muted-foreground">Active</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <XCircle className="w-5 h-5 text-destructive" />
              <div>
                <p className="text-2xl font-bold text-destructive">{stats.inactive}</p>
                <p className="text-xs text-muted-foreground">Inactive</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-warning" />
              <div>
                <p className="text-2xl font-bold text-warning">{stats.errors}</p>
                <p className="text-xs text-muted-foreground">Errors</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <Calendar className="w-5 h-5 text-muted-foreground" />
              <div>
                <p className="text-2xl font-bold">{stats.pending}</p>
                <p className="text-xs text-muted-foreground">Pending</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-wrap gap-4 items-end">
            <div className="space-y-2">
              <Label>Start Date</Label>
              <Input
                type="date"
                value={dateRange.start}
                onChange={e => setDateRange(prev => ({ ...prev, start: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>End Date</Label>
              <Input
                type="date"
                value={dateRange.end}
                onChange={e => setDateRange(prev => ({ ...prev, end: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>Payer</Label>
              <Select value={payerFilter} onValueChange={setPayerFilter}>
                <SelectTrigger className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Payers</SelectItem>
                  {payers.map(p => (
                    <SelectItem key={p} value={p}>{p}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button 
              onClick={verifySelected} 
              disabled={isVerifying || selectedIds.size === 0}
              className="ml-auto"
            >
              {isVerifying ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Play className="w-4 h-4 mr-2" />
              )}
              Verify Selected ({selectedIds.size})
            </Button>
          </div>
          {isVerifying && (
            <div className="mt-4 space-y-2">
              <div className="flex justify-between text-sm">
                <span>Verifying...</span>
                <span>{Math.round(verifyProgress)}%</span>
              </div>
              <Progress value={verifyProgress} />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Results Table */}
      <Card>
        <CardHeader>
          <CardTitle>Patients with Upcoming Appointments</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
            </div>
          ) : filteredList.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Shield className="w-12 h-12 mx-auto mb-4 opacity-50" />
              <p>No appointments with insurance found for selected date range</p>
            </div>
          ) : (
            <ScrollArea className="h-[500px]">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">
                      <Checkbox
                        checked={selectedIds.size === filteredList.length && filteredList.length > 0}
                        onCheckedChange={toggleSelectAll}
                      />
                    </TableHead>
                    <TableHead>Patient</TableHead>
                    <TableHead>Appointment</TableHead>
                    <TableHead>Payer</TableHead>
                    <TableHead>Member ID</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Coverage Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredList.map(item => (
                    <TableRow 
                      key={item.id}
                      className={item.status === 'inactive' ? 'bg-destructive/5' : item.status === 'unknown' ? 'bg-warning/5' : undefined}
                    >
                      <TableCell>
                        <Checkbox
                          checked={selectedIds.has(item.id)}
                          onCheckedChange={() => toggleSelect(item.id)}
                          disabled={isVerifying}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{item.patientName}</TableCell>
                      <TableCell>
                        <div className="text-sm">{item.appointmentDate}</div>
                        <div className="text-xs text-muted-foreground capitalize">{item.appointmentType.replace('-', ' ')}</div>
                      </TableCell>
                      <TableCell>{item.payerName}</TableCell>
                      <TableCell className="font-mono text-sm">{item.memberId}</TableCell>
                      <TableCell>{getStatusBadge(item.status)}</TableCell>
                      <TableCell>
                        {item.status === 'active' && (
                          <div className="text-sm">
                            <div>{item.planName}</div>
                            {item.copay !== undefined && (
                              <div className="text-xs text-muted-foreground">Copay: ${item.copay}</div>
                            )}
                            {item.deductibleRemaining !== undefined && (
                              <div className="text-xs text-muted-foreground">Ded. Remaining: ${item.deductibleRemaining}</div>
                            )}
                          </div>
                        )}
                        {item.status === 'error' && (
                          <div className="text-xs text-destructive">{item.errorMessage}</div>
                        )}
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
