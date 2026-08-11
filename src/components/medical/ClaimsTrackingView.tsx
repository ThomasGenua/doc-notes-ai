import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { 
  Receipt, 
  Search, 
  DollarSign,
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  TrendingUp,
  FileText
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { format, subDays } from "date-fns";
import { TableSkeleton } from "@/components/TableSkeleton";
import { EmptyState } from "@/components/EmptyState";

interface Claim {
  id: string;
  patientName: string;
  serviceDate: Date;
  totalCharges: number;
  status: 'submitted' | 'pending' | 'paid' | 'denied' | 'appealed';
  payerName?: string;
  claimNumber?: string;
  paidAmount?: number;
  denialReason?: string;
}

export function ClaimsTrackingView() {
  const { user } = useAuth();
  const [claims, setClaims] = useState<Claim[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  useEffect(() => {
    if (user) {
      fetchClaims();
    }
  }, [user]);

  const fetchClaims = async () => {
    if (!user) return;
    setLoading(true);

    try {
      // Reads the claims table, which carries a real status, payer, claim
      // number, paid amount and denial reason.
      //
      // This previously read `superbills` and invented every one of those
      // fields: status was `claimStatuses[index % 5]`, so every fifth superbill
      // rendered as DENIED regardless of what had actually happened to it; the
      // payer was always the literal string "Insurance Co."; and paidAmount was
      // 80% of charges. A physician would chase reimbursements that were never
      // refused and miss the ones that were.
      const { data, error } = await supabase
        .from('claims')
        .select('*')
        .eq('physician_id', user.id)
        .order('service_date', { ascending: false });

      if (error) throw error;

      setClaims((data ?? []).map((c) => ({
        id: c.id,
        patientName: c.patient_name,
        serviceDate: new Date(c.service_date),
        totalCharges: c.total_billed ?? 0,
        status: (c.status ?? 'pending') as Claim['status'],
        payerName: c.payer_name ?? undefined,
        claimNumber: c.claim_number ?? undefined,
        paidAmount: c.total_paid ?? undefined,
        denialReason: c.denial_reason ?? undefined,
      })));
    } catch (error) {
      console.error('Error fetching claims:', error);
    } finally {
      setLoading(false);
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'paid': return CheckCircle2;
      case 'denied': return XCircle;
      case 'pending': return Clock;
      case 'appealed': return AlertTriangle;
      default: return FileText;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'paid': return 'bg-success text-success';
      case 'denied': return 'bg-destructive text-destructive';
      case 'pending': return 'bg-warning text-warning';
      case 'appealed': return 'bg-warning text-warning';
      default: return 'bg-info text-info';
    }
  };

  const filteredClaims = claims.filter(claim => {
    const matchesSearch = 
      claim.patientName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      claim.claimNumber?.toLowerCase().includes(searchQuery.toLowerCase());
    
    const matchesStatus = statusFilter === 'all' || claim.status === statusFilter;
    
    return matchesSearch && matchesStatus;
  });

  const stats = {
    total: claims.length,
    pending: claims.filter(c => c.status === 'pending' || c.status === 'submitted').length,
    paid: claims.filter(c => c.status === 'paid').length,
    denied: claims.filter(c => c.status === 'denied').length,
    totalBilled: claims.reduce((sum, c) => sum + c.totalCharges, 0),
    totalPaid: claims.reduce((sum, c) => sum + (c.paidAmount || 0), 0),
  };

  return (
    <div className="flex-1 p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Receipt className="w-6 h-6 text-primary" />
            Claims Tracking
          </h1>
          <p className="text-muted-foreground mt-1">
            Track insurance claims and payment status
          </p>
        </div>
      </div>

      {/* Revenue Stats */}
      <div className="grid grid-cols-5 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <Receipt className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.total}</p>
                <p className="text-sm text-muted-foreground">Total Claims</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-warning/10 flex items-center justify-center">
                <Clock className="w-5 h-5 text-warning" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.pending}</p>
                <p className="text-sm text-muted-foreground">Pending</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5 text-success" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.paid}</p>
                <p className="text-sm text-muted-foreground">Paid</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-info/10 flex items-center justify-center">
                <DollarSign className="w-5 h-5 text-info" />
              </div>
              <div>
                <p className="text-2xl font-bold">${stats.totalBilled.toLocaleString()}</p>
                <p className="text-sm text-muted-foreground">Total Billed</p>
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
                <p className="text-2xl font-bold">${stats.totalPaid.toLocaleString()}</p>
                <p className="text-sm text-muted-foreground">Collected</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input 
            placeholder="Search by patient or claim number..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="pl-10"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="submitted">Submitted</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="paid">Paid</SelectItem>
            <SelectItem value="denied">Denied</SelectItem>
            <SelectItem value="appealed">Appealed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Claims List */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-4"><TableSkeleton rows={5} /></div>
          ) : filteredClaims.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title="No claims found"
              description="Claims are generated from submitted superbills. Submit a superbill to populate this list."
            />
          ) : (
            <ScrollArea className="h-[500px]">
              <div className="divide-y divide-border">
                {filteredClaims.map(claim => {
                  const StatusIcon = getStatusIcon(claim.status);
                  const colorClass = getStatusColor(claim.status);
                  return (
                    <div 
                      key={claim.id}
                      className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 p-4 hover:bg-accent/50 transition-colors"
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <div className={`w-2 h-12 rounded-full flex-shrink-0 ${colorClass.split(' ')[0]}`} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium truncate">{claim.patientName}</p>
                            <Badge variant="outline">{claim.claimNumber}</Badge>
                          </div>
                          <p className="text-sm text-muted-foreground truncate">
                            Service: {format(claim.serviceDate, 'MMM d, yyyy')} • {claim.payerName}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 md:gap-6 md:flex-shrink-0">
                        <div className="md:text-right">
                          <p className="font-medium">${claim.totalCharges.toLocaleString()}</p>
                          {claim.paidAmount && (
                            <p className="text-sm text-success">
                              Paid: ${claim.paidAmount.toLocaleString()}
                            </p>
                          )}
                        </div>
                        <Badge 
                          variant={claim.status === 'paid' ? 'default' : claim.status === 'denied' ? 'destructive' : 'secondary'}
                          className="flex items-center gap-1"
                        >
                          <StatusIcon className="w-3 h-3" />
                          {claim.status}
                        </Badge>
                        {claim.status === 'denied' && (
                          <Button size="sm" variant="outline">
                            Appeal
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
          )}
        </CardContent>
      </Card>

      {/* Denial Summary */}
      {stats.denied > 0 && (
        <Card className="border-destructive/50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-destructive">
              <XCircle className="w-5 h-5" />
              Denied Claims Requiring Action
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {claims.filter(c => c.status === 'denied').map(claim => (
                <div 
                  key={claim.id}
                  className="flex items-center justify-between p-3 bg-destructive/5 rounded-lg"
                >
                  <div>
                    <p className="font-medium">{claim.patientName}</p>
                    <p className="text-sm text-muted-foreground">
                      {claim.claimNumber} • ${claim.totalCharges}
                    </p>
                  </div>
                  <Button size="sm">
                    File Appeal
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
