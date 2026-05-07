import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { format, differenceInDays } from "date-fns";
import { 
  Clock, 
  DollarSign, 
  Download,
  TrendingUp,
  AlertTriangle,
  Loader2,
  BarChart3,
  Filter
} from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, PieChart, Pie, Legend } from "recharts";

interface AgingClaim {
  id: string;
  claimNumber: string;
  patientName: string;
  serviceDate: string;
  submittedAt: string;
  payerName: string;
  totalBilled: number;
  totalPaid: number;
  balance: number;
  daysOutstanding: number;
  agingBucket: string;
  status: string;
}

interface AgingBucket {
  name: string;
  range: string;
  count: number;
  amount: number;
  percentage: number;
  color: string;
}

const BUCKET_COLORS = {
  'Current': '#22c55e',
  '31-60': '#eab308',
  '61-90': '#f97316',
  '91-120': '#ef4444',
  '120+': '#dc2626',
};

export function ARAgingReportView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [claims, setClaims] = useState<AgingClaim[]>([]);
  const [buckets, setBuckets] = useState<AgingBucket[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [payerFilter, setPayerFilter] = useState<string>('all');
  const [bucketFilter, setBucketFilter] = useState<string>('all');
  const [payers, setPayers] = useState<string[]>([]);
  const [totalAR, setTotalAR] = useState(0);

  useEffect(() => {
    if (user) {
      fetchAgingData();
    }
  }, [user]);

  const fetchAgingData = async () => {
    if (!user) return;
    setIsLoading(true);

    try {
      // Fetch claims that have outstanding balances
      const { data, error } = await supabase
        .from('claims')
        .select('*')
        .eq('physician_id', user.id)
        .in('status', ['submitted', 'pending', 'partial', 'appealed']);

      if (error) throw error;

      const today = new Date();
      const agingClaims: AgingClaim[] = (data || []).map(claim => {
        const submittedDate = new Date(claim.submitted_at || claim.created_at);
        const daysOut = differenceInDays(today, submittedDate);
        const balance = claim.total_billed - (claim.total_paid || 0);

        let bucket: string;
        if (daysOut <= 30) bucket = 'Current';
        else if (daysOut <= 60) bucket = '31-60';
        else if (daysOut <= 90) bucket = '61-90';
        else if (daysOut <= 120) bucket = '91-120';
        else bucket = '120+';

        return {
          id: claim.id,
          claimNumber: claim.claim_number || claim.id.slice(0, 8).toUpperCase(),
          patientName: claim.patient_name,
          serviceDate: claim.service_date,
          submittedAt: claim.submitted_at || claim.created_at,
          payerName: claim.payer_name || 'Unknown',
          totalBilled: claim.total_billed,
          totalPaid: claim.total_paid || 0,
          balance,
          daysOutstanding: daysOut,
          agingBucket: bucket,
          status: claim.status,
        };
      }).filter(c => c.balance > 0);

      setClaims(agingClaims);

      // Calculate bucket totals
      const bucketData: Record<string, { count: number; amount: number }> = {
        'Current': { count: 0, amount: 0 },
        '31-60': { count: 0, amount: 0 },
        '61-90': { count: 0, amount: 0 },
        '91-120': { count: 0, amount: 0 },
        '120+': { count: 0, amount: 0 },
      };

      let total = 0;
      agingClaims.forEach(claim => {
        bucketData[claim.agingBucket].count++;
        bucketData[claim.agingBucket].amount += claim.balance;
        total += claim.balance;
      });

      setTotalAR(total);

      const bucketList: AgingBucket[] = Object.entries(bucketData).map(([name, data]) => ({
        name,
        range: name === 'Current' ? '0-30 days' : name === '120+' ? '120+ days' : `${name} days`,
        count: data.count,
        amount: data.amount,
        percentage: total > 0 ? (data.amount / total) * 100 : 0,
        color: BUCKET_COLORS[name as keyof typeof BUCKET_COLORS],
      }));

      setBuckets(bucketList);

      // Extract unique payers
      const uniquePayers = [...new Set(agingClaims.map(c => c.payerName))];
      setPayers(uniquePayers);

    } catch (error) {
      console.error('Error fetching aging data:', error);
      toast({
        title: "Error",
        description: "Failed to load A/R aging data",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const filteredClaims = claims.filter(c => {
    if (payerFilter !== 'all' && c.payerName !== payerFilter) return false;
    if (bucketFilter !== 'all' && c.agingBucket !== bucketFilter) return false;
    return true;
  });

  const filteredTotal = filteredClaims.reduce((sum, c) => sum + c.balance, 0);

  const exportToCSV = () => {
    const headers = ['Claim #', 'Patient', 'Service Date', 'Submitted', 'Payer', 'Billed', 'Paid', 'Balance', 'Days Outstanding', 'Aging Bucket'];
    const rows = filteredClaims.map(c => [
      c.claimNumber,
      c.patientName,
      c.serviceDate,
      c.submittedAt,
      c.payerName,
      c.totalBilled.toFixed(2),
      c.totalPaid.toFixed(2),
      c.balance.toFixed(2),
      c.daysOutstanding.toString(),
      c.agingBucket,
    ]);

    const csv = [headers, ...rows].map(row => row.map(c => `"${c}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ar-aging-report-${format(new Date(), 'yyyy-MM-dd')}.csv`;
    a.click();
    URL.revokeObjectURL(url);

    toast({ title: "Exported", description: "CSV downloaded successfully" });
  };

  const getBucketBadge = (bucket: string) => {
    const colors: Record<string, string> = {
      'Current': 'bg-green-500',
      '31-60': 'bg-yellow-500',
      '61-90': 'bg-orange-500',
      '91-120': 'bg-red-500',
      '120+': 'bg-red-700',
    };
    return <Badge className={colors[bucket]}>{bucket}</Badge>;
  };

  const chartData = buckets.map(b => ({
    name: b.name,
    amount: b.amount,
    count: b.count,
  }));

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="flex-1 p-4 md:p-6 space-y-6 overflow-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Clock className="w-6 h-6 text-primary" />
            A/R Aging Report
          </h1>
          <p className="text-muted-foreground">Track accounts receivable by aging bucket</p>
        </div>
        <Button variant="outline" onClick={exportToCSV}>
          <Download className="w-4 h-4 mr-2" />
          Export CSV
        </Button>
      </div>

      {/* Summary Card */}
      <Card className="bg-gradient-to-r from-primary/10 to-primary/5">
        <CardContent className="p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Total Accounts Receivable</p>
              <p className="text-4xl font-bold">${totalAR.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
              <p className="text-sm text-muted-foreground mt-1">{claims.length} outstanding claims</p>
            </div>
            <DollarSign className="w-16 h-16 text-primary/30" />
          </div>
        </CardContent>
      </Card>

      {/* Aging Buckets */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {buckets.map(bucket => (
          <Card 
            key={bucket.name}
            className={`cursor-pointer transition-all ${bucketFilter === bucket.name ? 'ring-2 ring-primary' : 'hover:shadow-md'}`}
            onClick={() => setBucketFilter(bucketFilter === bucket.name ? 'all' : bucket.name)}
          >
            <CardContent className="p-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium">{bucket.name}</span>
                <div className="w-3 h-3 rounded-full" style={{ backgroundColor: bucket.color }} />
              </div>
              <p className="text-2xl font-bold">${bucket.amount.toLocaleString(undefined, { minimumFractionDigits: 0 })}</p>
              <div className="flex items-center justify-between mt-1">
                <span className="text-xs text-muted-foreground">{bucket.count} claims</span>
                <span className="text-xs text-muted-foreground">{bucket.percentage.toFixed(1)}%</span>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs defaultValue="chart">
        <TabsList>
          <TabsTrigger value="chart" className="gap-2">
            <BarChart3 className="w-4 h-4" /> Charts
          </TabsTrigger>
          <TabsTrigger value="details" className="gap-2">
            <DollarSign className="w-4 h-4" /> Details
          </TabsTrigger>
        </TabsList>

        <TabsContent value="chart" className="space-y-4">
          <div className="grid md:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>A/R by Aging Bucket</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" fontSize={12} />
                      <YAxis fontSize={12} tickFormatter={v => `$${(v / 1000).toFixed(0)}k`} />
                      <Tooltip formatter={(value: number) => [`$${value.toLocaleString()}`, 'Amount']} />
                      <Bar dataKey="amount">
                        {chartData.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={buckets[index]?.color || '#888'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Distribution</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={buckets.filter(b => b.amount > 0)}
                        cx="50%"
                        cy="50%"
                        outerRadius={80}
                        dataKey="amount"
                        label={({ name, percentage }) => `${name} (${percentage.toFixed(0)}%)`}
                      >
                        {buckets.map((bucket, index) => (
                          <Cell key={`cell-${index}`} fill={bucket.color} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value: number) => [`$${value.toLocaleString()}`, 'Amount']} />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="details">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Outstanding Claims</CardTitle>
                <div className="flex gap-2">
                  <Select value={payerFilter} onValueChange={setPayerFilter}>
                    <SelectTrigger className="w-40">
                      <Filter className="w-4 h-4 mr-2" />
                      <SelectValue placeholder="All Payers" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Payers</SelectItem>
                      {payers.map(p => (
                        <SelectItem key={p} value={p}>{p}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={bucketFilter} onValueChange={setBucketFilter}>
                    <SelectTrigger className="w-32">
                      <SelectValue placeholder="All Buckets" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Buckets</SelectItem>
                      <SelectItem value="Current">Current</SelectItem>
                      <SelectItem value="31-60">31-60</SelectItem>
                      <SelectItem value="61-90">61-90</SelectItem>
                      <SelectItem value="91-120">91-120</SelectItem>
                      <SelectItem value="120+">120+</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {(payerFilter !== 'all' || bucketFilter !== 'all') && (
                <div className="text-sm text-muted-foreground mt-2">
                  Showing {filteredClaims.length} claims • Total: ${filteredTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </div>
              )}
            </CardHeader>
            <CardContent>
              {filteredClaims.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  <DollarSign className="w-12 h-12 mx-auto mb-4 opacity-50" />
                  <p>No outstanding claims match the current filters</p>
                </div>
              ) : (
                <ScrollArea className="h-[400px]">
                  {/* Mobile cards */}
                  <div className="space-y-2 md:hidden">
                    {filteredClaims.map(claim => (
                      <div key={claim.id} className="p-3 border border-border rounded-lg bg-card">
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div className="min-w-0">
                            <p className="font-medium truncate">{claim.patientName}</p>
                            <p className="text-xs font-mono text-muted-foreground">{claim.claimNumber}</p>
                          </div>
                          {getBucketBadge(claim.agingBucket)}
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                          <span>Service: {format(new Date(claim.serviceDate), 'MMM d, yyyy')}</span>
                          <span>Days: {claim.daysOutstanding}</span>
                          <span className="col-span-2 truncate">Payer: {claim.payerName}</span>
                        </div>
                        <div className="flex justify-between items-baseline mt-2 pt-2 border-t border-border">
                          <span className="text-xs text-muted-foreground">Balance</span>
                          <span className="font-bold">${claim.balance.toLocaleString()}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  {/* Desktop table */}
                  <Table className="hidden md:table">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Claim #</TableHead>
                        <TableHead>Patient</TableHead>
                        <TableHead>Service Date</TableHead>
                        <TableHead>Payer</TableHead>
                        <TableHead className="text-right">Billed</TableHead>
                        <TableHead className="text-right">Paid</TableHead>
                        <TableHead className="text-right">Balance</TableHead>
                        <TableHead>Days</TableHead>
                        <TableHead>Bucket</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredClaims.map(claim => (
                        <TableRow key={claim.id}>
                          <TableCell className="font-mono">{claim.claimNumber}</TableCell>
                          <TableCell>{claim.patientName}</TableCell>
                          <TableCell>{format(new Date(claim.serviceDate), 'MMM d, yyyy')}</TableCell>
                          <TableCell>{claim.payerName}</TableCell>
                          <TableCell className="text-right">${claim.totalBilled.toLocaleString()}</TableCell>
                          <TableCell className="text-right">${claim.totalPaid.toLocaleString()}</TableCell>
                          <TableCell className="text-right font-bold">${claim.balance.toLocaleString()}</TableCell>
                          <TableCell>{claim.daysOutstanding}</TableCell>
                          <TableCell>{getBucketBadge(claim.agingBucket)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </ScrollArea>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
