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
      // Fetch superbills as basis for claims
      const { data } = await supabase
        .from('superbills')
        .select('*')
        .eq('physician_id', user.id)
        .order('service_date', { ascending: false });

      if (data) {
        // Transform superbills into claims with mock status
        const claimStatuses = ['submitted', 'pending', 'paid', 'denied', 'appealed'];
        setClaims(data.map((s, index) => ({
          id: s.id,
          patientName: s.patient_name,
          serviceDate: new Date(s.service_date),
          totalCharges: s.total_charges || 0,
          status: claimStatuses[index % claimStatuses.length] as any,
          payerName: 'Insurance Co.',
          claimNumber: `CLM-${s.id.slice(0, 8).toUpperCase()}`,
          paidAmount: s.status === 'submitted' ? s.total_charges * 0.8 : undefined,
        })));
      }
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
      case 'paid': return 'bg-green-500 text-green-500';
      case 'denied': return 'bg-red-500 text-red-500';
      case 'pending': return 'bg-yellow-500 text-yellow-500';
      case 'appealed': return 'bg-orange-500 text-orange-500';
      default: return 'bg-blue-500 text-blue-500';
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
              <div className="w-10 h-10 rounded-lg bg-yellow-500/10 flex items-center justify-center">
                <Clock className="w-5 h-5 text-yellow-500" />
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
              <div className="w-10 h-10 rounded-lg bg-green-500/10 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5 text-green-500" />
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
              <div className="w-10 h-10 rounded-lg bg-blue-500/10 flex items-center justify-center">
                <DollarSign className="w-5 h-5 text-blue-500" />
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
              <div className="w-10 h-10 rounded-lg bg-green-500/10 flex items-center justify-center">
                <TrendingUp className="w-5 h-5 text-green-500" />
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
            <p className="text-muted-foreground text-center py-8">Loading claims...</p>
          ) : filteredClaims.length === 0 ? (
            <div className="text-center py-12">
              <Receipt className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
              <p className="text-muted-foreground">No claims found</p>
              <p className="text-sm text-muted-foreground mt-1">
                Claims are generated from submitted superbills
              </p>
            </div>
          ) : (
            <ScrollArea className="h-[500px]">
              <div className="divide-y divide-border">
                {filteredClaims.map(claim => {
                  const StatusIcon = getStatusIcon(claim.status);
                  const colorClass = getStatusColor(claim.status);
                  return (
                    <div 
                      key={claim.id}
                      className="flex items-center justify-between p-4 hover:bg-accent/50 transition-colors"
                    >
                      <div className="flex items-center gap-4">
                        <div className={`w-2 h-12 rounded-full ${colorClass.split(' ')[0]}`} />
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="font-medium">{claim.patientName}</p>
                            <Badge variant="outline">{claim.claimNumber}</Badge>
                          </div>
                          <p className="text-sm text-muted-foreground">
                            Service: {format(claim.serviceDate, 'MMM d, yyyy')} • {claim.payerName}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-6">
                        <div className="text-right">
                          <p className="font-medium">${claim.totalCharges.toLocaleString()}</p>
                          {claim.paidAmount && (
                            <p className="text-sm text-green-500">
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
