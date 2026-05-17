import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { format, subMonths, startOfMonth, endOfMonth, differenceInDays } from "date-fns";
import { 
  TrendingDown, 
  DollarSign, 
  FileX, 
  Clock, 
  CheckCircle2,
  AlertTriangle,
  Loader2,
  FileText,
  Gavel,
  BarChart3,
  PieChart,
  Sparkles
} from "lucide-react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart as RechartsPie, Pie, Cell, BarChart, Bar, Legend } from "recharts";

interface DeniedClaim {
  id: string;
  claimNumber: string;
  patientName: string;
  serviceDate: string;
  denialReason: string;
  denialCode?: string;
  totalBilled: number;
  payerName: string;
  submittedAt: string;
  appealedAt?: string;
  appealNotes?: string;
  status: string;
}

interface DenialStats {
  totalDenials: number;
  totalDeniedAmount: number;
  denialRate: number;
  avgDaysToAppeal: number;
  appealSuccessRate: number;
  appealedCount: number;
  overturnedCount: number;
}

const COLORS = ['#2563eb', '#dc2626', '#16a34a', '#ca8a04', '#9333ea', '#0891b2'];

const DENIAL_REASON_LABELS: Record<string, string> = {
  'missing_info': 'Missing Information',
  'duplicate': 'Duplicate Claim',
  'not_covered': 'Not Covered',
  'auth_required': 'Auth Required',
  'timely_filing': 'Timely Filing',
  'coding_error': 'Coding Error',
  'other': 'Other',
};

export function DenialAnalyticsView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [deniedClaims, setDeniedClaims] = useState<DeniedClaim[]>([]);
  const [stats, setStats] = useState<DenialStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [timeRange, setTimeRange] = useState('6m');
  const [trendData, setTrendData] = useState<any[]>([]);
  const [reasonData, setReasonData] = useState<any[]>([]);
  const [payerData, setPayerData] = useState<any[]>([]);
  const [appealDialogOpen, setAppealDialogOpen] = useState(false);
  const [selectedClaim, setSelectedClaim] = useState<DeniedClaim | null>(null);
  const [appealNotes, setAppealNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isDrafting, setIsDrafting] = useState(false);
  const [aiRootCause, setAiRootCause] = useState<string>('');

  useEffect(() => {
    if (user) {
      fetchDenialData();
    }
  }, [user, timeRange]);

  const fetchDenialData = async () => {
    if (!user) return;
    setIsLoading(true);

    try {
      const monthsBack = timeRange === '3m' ? 3 : timeRange === '6m' ? 6 : 12;
      const startDate = startOfMonth(subMonths(new Date(), monthsBack));

      // Fetch denied claims
      const { data: claims, error } = await supabase
        .from('claims')
        .select('*')
        .eq('physician_id', user.id)
        .in('status', ['denied', 'appealed'])
        .gte('created_at', startDate.toISOString())
        .order('created_at', { ascending: false });

      if (error) throw error;

      // Fetch all claims for calculating denial rate
      const { data: allClaims, error: allError } = await supabase
        .from('claims')
        .select('id, status')
        .eq('physician_id', user.id)
        .gte('created_at', startDate.toISOString());

      if (allError) throw allError;

      const deniedList: DeniedClaim[] = (claims || []).map(c => ({
        id: c.id,
        claimNumber: c.claim_number || c.id.slice(0, 8).toUpperCase(),
        patientName: c.patient_name,
        serviceDate: c.service_date,
        denialReason: c.denial_reason || 'Not specified',
        denialCode: (c as any).denial_code,
        totalBilled: c.total_billed,
        payerName: c.payer_name || 'Unknown',
        submittedAt: c.submitted_at || c.created_at,
        appealedAt: (c as any).appealed_at,
        appealNotes: c.appeal_notes,
        status: c.status,
      }));

      setDeniedClaims(deniedList);

      // Calculate stats
      const totalClaims = allClaims?.length || 0;
      const deniedCount = deniedList.length;
      const appealedClaims = deniedList.filter(c => c.appealedAt);
      const overturnedClaims = deniedList.filter(c => c.status === 'paid' && c.appealedAt);

      const avgDays = appealedClaims.length > 0
        ? appealedClaims.reduce((sum, c) => {
            const submitted = new Date(c.submittedAt);
            const appealed = new Date(c.appealedAt!);
            return sum + differenceInDays(appealed, submitted);
          }, 0) / appealedClaims.length
        : 0;

      setStats({
        totalDenials: deniedCount,
        totalDeniedAmount: deniedList.reduce((sum, c) => sum + c.totalBilled, 0),
        denialRate: totalClaims > 0 ? (deniedCount / totalClaims) * 100 : 0,
        avgDaysToAppeal: Math.round(avgDays),
        appealSuccessRate: appealedClaims.length > 0 
          ? (overturnedClaims.length / appealedClaims.length) * 100 
          : 0,
        appealedCount: appealedClaims.length,
        overturnedCount: overturnedClaims.length,
      });

      // Build trend data by month
      const monthlyData = new Map<string, { denials: number; total: number }>();
      for (let i = 0; i < monthsBack; i++) {
        const month = format(subMonths(new Date(), i), 'MMM yyyy');
        monthlyData.set(month, { denials: 0, total: 0 });
      }

      allClaims?.forEach(c => {
        const month = format(new Date((c as any).created_at || new Date()), 'MMM yyyy');
        if (monthlyData.has(month)) {
          const data = monthlyData.get(month)!;
          data.total++;
          if (c.status === 'denied' || c.status === 'appealed') {
            data.denials++;
          }
        }
      });

      const trend = Array.from(monthlyData.entries())
        .map(([month, data]) => ({
          month,
          denials: data.denials,
          rate: data.total > 0 ? ((data.denials / data.total) * 100).toFixed(1) : 0,
        }))
        .reverse();

      setTrendData(trend);

      // Build reason breakdown
      const reasonCounts = new Map<string, number>();
      deniedList.forEach(c => {
        const reason = c.denialReason.toLowerCase().includes('missing') ? 'missing_info'
          : c.denialReason.toLowerCase().includes('duplicate') ? 'duplicate'
          : c.denialReason.toLowerCase().includes('not covered') ? 'not_covered'
          : c.denialReason.toLowerCase().includes('auth') ? 'auth_required'
          : c.denialReason.toLowerCase().includes('timely') ? 'timely_filing'
          : c.denialReason.toLowerCase().includes('coding') ? 'coding_error'
          : 'other';
        reasonCounts.set(reason, (reasonCounts.get(reason) || 0) + 1);
      });

      setReasonData(
        Array.from(reasonCounts.entries()).map(([name, value]) => ({
          name: DENIAL_REASON_LABELS[name] || name,
          value,
        }))
      );

      // Build payer breakdown
      const payerCounts = new Map<string, number>();
      deniedList.forEach(c => {
        payerCounts.set(c.payerName, (payerCounts.get(c.payerName) || 0) + 1);
      });

      setPayerData(
        Array.from(payerCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([name, denials]) => ({ name, denials }))
      );

    } catch (error) {
      console.error('Error fetching denial data:', error);
      toast({
        title: "Error",
        description: "Failed to load denial analytics",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleStartAppeal = (claim: DeniedClaim) => {
    setSelectedClaim(claim);
    setAppealNotes(claim.appealNotes || '');
    setAiRootCause('');
    setAppealDialogOpen(true);
  };

  const handleDraftWithAI = async () => {
    if (!selectedClaim) return;
    setIsDrafting(true);
    try {
      const { data, error } = await supabase.functions.invoke('analyze-denial', {
        body: {
          mode: 'appeal',
          denialReason: selectedClaim.denialReason,
          denialCode: selectedClaim.denialCode,
          payerName: selectedClaim.payerName,
          claim: {
            claimNumber: selectedClaim.claimNumber,
            patientName: selectedClaim.patientName,
            serviceDate: selectedClaim.serviceDate,
            totalBilled: selectedClaim.totalBilled,
          },
        },
      });
      if (error) throw error;
      if (data?.appealLetter) {
        const attachments = Array.isArray(data.suggestedAttachments) && data.suggestedAttachments.length
          ? `\n\nSuggested attachments:\n- ${data.suggestedAttachments.join('\n- ')}`
          : '';
        setAppealNotes(data.appealLetter + attachments);
        setAiRootCause(data.rootCause || '');
        toast({ title: 'Appeal drafted', description: 'AI-generated letter populated below.' });
      } else {
        throw new Error('No draft returned');
      }
    } catch (e: any) {
      toast({ title: 'Draft failed', description: e?.message || 'Try again', variant: 'destructive' });
    } finally {
      setIsDrafting(false);
    }
  };

  const handleSaveAppeal = async () => {
    if (!selectedClaim || !user) return;
    setIsSaving(true);

    try {
      const { error } = await supabase
        .from('claims')
        .update({
          status: 'appealed',
          appeal_notes: appealNotes,
          appealed_at: new Date().toISOString(),
        })
        .eq('id', selectedClaim.id);

      if (error) throw error;

      toast({ title: "Appeal Started", description: "Claim marked as appealed" });
      setAppealDialogOpen(false);
      fetchDenialData();
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to save appeal",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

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
            <TrendingDown className="w-6 h-6 text-destructive" />
            Denial Analytics
          </h1>
          <p className="text-muted-foreground">Track claim denials, trends, and appeal outcomes</p>
        </div>
        <Select value={timeRange} onValueChange={setTimeRange}>
          <SelectTrigger className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="3m">Last 3 Months</SelectItem>
            <SelectItem value="6m">Last 6 Months</SelectItem>
            <SelectItem value="12m">Last 12 Months</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <FileX className="w-5 h-5 text-destructive" />
              <div>
                <p className="text-2xl font-bold">{stats?.totalDenials || 0}</p>
                <p className="text-xs text-muted-foreground">Total Denials</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <DollarSign className="w-5 h-5 text-destructive" />
              <div>
                <p className="text-2xl font-bold">${(stats?.totalDeniedAmount || 0).toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">Denied Amount</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-yellow-500" />
              <div>
                <p className="text-2xl font-bold">{(stats?.denialRate || 0).toFixed(1)}%</p>
                <p className="text-xs text-muted-foreground">Denial Rate</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-muted-foreground" />
              <div>
                <p className="text-2xl font-bold">{stats?.avgDaysToAppeal || 0}</p>
                <p className="text-xs text-muted-foreground">Avg Days to Appeal</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-green-500" />
              <div>
                <p className="text-2xl font-bold">{(stats?.appealSuccessRate || 0).toFixed(0)}%</p>
                <p className="text-xs text-muted-foreground">Appeal Success</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="trends">
        <TabsList>
          <TabsTrigger value="trends" className="gap-2">
            <BarChart3 className="w-4 h-4" /> Trends
          </TabsTrigger>
          <TabsTrigger value="reasons" className="gap-2">
            <PieChart className="w-4 h-4" /> Reasons
          </TabsTrigger>
          <TabsTrigger value="claims" className="gap-2">
            <FileText className="w-4 h-4" /> Denied Claims
          </TabsTrigger>
        </TabsList>

        <TabsContent value="trends" className="space-y-4">
          <div className="grid md:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Denial Trend</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trendData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="month" fontSize={12} />
                      <YAxis fontSize={12} />
                      <Tooltip />
                      <Line type="monotone" dataKey="denials" stroke="#dc2626" strokeWidth={2} dot={{ r: 4 }} name="Denials" />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Denials by Payer</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={payerData} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis type="number" fontSize={12} />
                      <YAxis type="category" dataKey="name" fontSize={12} width={120} />
                      <Tooltip />
                      <Bar dataKey="denials" fill="#dc2626" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="reasons">
          <Card>
            <CardHeader>
              <CardTitle>Denial Reasons Breakdown</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-80 flex items-center justify-center">
                {reasonData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <RechartsPie>
                      <Pie
                        data={reasonData}
                        cx="50%"
                        cy="50%"
                        outerRadius={100}
                        dataKey="value"
                        label={({ name, percent }) => `${name} (${(percent * 100).toFixed(0)}%)`}
                      >
                        {reasonData.map((_, index) => (
                          <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </RechartsPie>
                  </ResponsiveContainer>
                ) : (
                  <p className="text-muted-foreground">No denial data available</p>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="claims">
          <Card>
            <CardHeader>
              <CardTitle>Denied Claims List</CardTitle>
            </CardHeader>
            <CardContent>
              {deniedClaims.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  <CheckCircle2 className="w-12 h-12 mx-auto mb-4 opacity-50" />
                  <p>No denied claims in this period</p>
                </div>
              ) : (
                <ScrollArea className="h-[400px]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Claim #</TableHead>
                        <TableHead>Patient</TableHead>
                        <TableHead>Service Date</TableHead>
                        <TableHead>Payer</TableHead>
                        <TableHead>Amount</TableHead>
                        <TableHead>Reason</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {deniedClaims.map(claim => (
                        <TableRow key={claim.id}>
                          <TableCell className="font-mono">{claim.claimNumber}</TableCell>
                          <TableCell>{claim.patientName}</TableCell>
                          <TableCell>{format(new Date(claim.serviceDate), 'MMM d, yyyy')}</TableCell>
                          <TableCell>{claim.payerName}</TableCell>
                          <TableCell>${claim.totalBilled.toLocaleString()}</TableCell>
                          <TableCell className="max-w-[200px] truncate" title={claim.denialReason}>
                            {claim.denialReason}
                          </TableCell>
                          <TableCell>
                            {claim.status === 'appealed' ? (
                              <Badge variant="outline" className="text-yellow-600">
                                <Gavel className="w-3 h-3 mr-1" /> Appealed
                              </Badge>
                            ) : (
                              <Badge variant="destructive">Denied</Badge>
                            )}
                          </TableCell>
                          <TableCell>
                            {claim.status !== 'appealed' && (
                              <Button size="sm" variant="outline" onClick={() => handleStartAppeal(claim)}>
                                Start Appeal
                              </Button>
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
        </TabsContent>
      </Tabs>

      {/* Appeal Dialog */}
      <Dialog open={appealDialogOpen} onOpenChange={setAppealDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Start Appeal</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <p className="text-sm text-muted-foreground">Claim: {selectedClaim?.claimNumber}</p>
              <p className="text-sm text-muted-foreground">Patient: {selectedClaim?.patientName}</p>
              <p className="text-sm text-muted-foreground">Denial Reason: {selectedClaim?.denialReason}</p>
            </div>
            {aiRootCause && (
              <div className="rounded-md border border-primary/20 bg-primary/5 p-3 text-sm">
                <div className="font-medium flex items-center gap-1.5 mb-1">
                  <Sparkles className="w-3.5 h-3.5 text-primary" /> AI root cause
                </div>
                <p className="text-muted-foreground">{aiRootCause}</p>
              </div>
            )}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Appeal Notes</Label>
                <Button variant="ghost" size="sm" onClick={handleDraftWithAI} disabled={isDrafting} className="gap-1.5 h-7">
                  {isDrafting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  Draft with AI
                </Button>
              </div>
              <Textarea
                value={appealNotes}
                onChange={e => setAppealNotes(e.target.value)}
                placeholder="Enter appeal justification and any corrections made..."
                rows={8}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAppealDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSaveAppeal} disabled={isSaving}>
              {isSaving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Submit Appeal
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
