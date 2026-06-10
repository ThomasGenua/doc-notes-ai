import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { 
  DollarSign, 
  TrendingUp, 
  TrendingDown, 
  Clock, 
  FileText,
  CreditCard,
  Building2,
  Users
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { format, subMonths, startOfMonth, endOfMonth } from "date-fns";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from "recharts";
import { ClaimScrubTrendCard } from "./ClaimScrubTrendCard";

interface BillingStats {
  totalRevenue: number;
  pendingClaims: number;
  deniedClaims: number;
  averageReimbursement: number;
  monthlyTrend: { month: string; amount: number }[];
  payerMix: { name: string; value: number }[];
  agingBuckets: { bucket: string; amount: number; count: number }[];
}

export function BillingDashboardView() {
  const { user } = useAuth();
  const [stats, setStats] = useState<BillingStats>({
    totalRevenue: 0,
    pendingClaims: 0,
    deniedClaims: 0,
    averageReimbursement: 0,
    monthlyTrend: [],
    payerMix: [],
    agingBuckets: [],
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (user) fetchBillingData();
  }, [user]);

  const fetchBillingData = async () => {
    if (!user) return;
    setLoading(true);

    // Fetch superbills for billing data
    const { data: superbills } = await supabase
      .from('superbills')
      .select('*')
      .eq('physician_id', user.id)
      .gte('service_date', format(subMonths(new Date(), 6), 'yyyy-MM-dd'));

    if (superbills) {
      // Calculate total revenue
      const totalRevenue = superbills
        .filter(s => s.status === 'paid')
        .reduce((sum, s) => sum + (s.total_charges || 0), 0);

      // Calculate pending and denied
      const pendingClaims = superbills.filter(s => s.status === 'submitted' || s.status === 'pending').length;
      const deniedClaims = superbills.filter(s => s.status === 'denied').length;

      // Calculate average reimbursement
      const paidBills = superbills.filter(s => s.status === 'paid' && s.total_charges);
      const averageReimbursement = paidBills.length > 0
        ? paidBills.reduce((sum, s) => sum + (s.total_charges || 0), 0) / paidBills.length
        : 0;

      // Monthly trend (last 6 months)
      const monthlyTrend: { month: string; amount: number }[] = [];
      for (let i = 5; i >= 0; i--) {
        const monthDate = subMonths(new Date(), i);
        const monthStart = startOfMonth(monthDate);
        const monthEnd = endOfMonth(monthDate);
        const monthBills = superbills.filter(s => {
          const serviceDate = new Date(s.service_date);
          return serviceDate >= monthStart && serviceDate <= monthEnd && s.status === 'paid';
        });
        monthlyTrend.push({
          month: format(monthDate, 'MMM'),
          amount: monthBills.reduce((sum, s) => sum + (s.total_charges || 0), 0),
        });
      }

      // Simulated payer mix (in a real app, this would come from claims data)
      const payerMix = [
        { name: 'Medicare', value: 35 },
        { name: 'Medicaid', value: 15 },
        { name: 'Commercial', value: 40 },
        { name: 'Self-Pay', value: 10 },
      ];

      // Aging buckets (simulated)
      const agingBuckets = [
        { bucket: '0-30 days', amount: totalRevenue * 0.4, count: Math.floor(superbills.length * 0.4) },
        { bucket: '31-60 days', amount: totalRevenue * 0.25, count: Math.floor(superbills.length * 0.25) },
        { bucket: '61-90 days', amount: totalRevenue * 0.2, count: Math.floor(superbills.length * 0.2) },
        { bucket: '90+ days', amount: totalRevenue * 0.15, count: Math.floor(superbills.length * 0.15) },
      ];

      setStats({
        totalRevenue,
        pendingClaims,
        deniedClaims,
        averageReimbursement,
        monthlyTrend,
        payerMix,
        agingBuckets,
      });
    }

    setLoading(false);
  };

  const COLORS = ['hsl(var(--primary))', 'hsl(var(--chart-2))', 'hsl(var(--chart-3))', 'hsl(var(--chart-4))'];

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(amount);
  };

  return (
    <div className="flex-1 flex flex-col p-6 overflow-y-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground">Billing Dashboard</h1>
        <p className="text-muted-foreground">Revenue analytics and claims tracking</p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Revenue (6mo)</p>
                <p className="text-2xl font-bold">{formatCurrency(stats.totalRevenue)}</p>
              </div>
              <div className="w-12 h-12 rounded-full bg-green-500/10 flex items-center justify-center">
                <DollarSign className="w-6 h-6 text-green-500" />
              </div>
            </div>
            <div className="flex items-center gap-1 mt-2 text-sm text-green-500">
              <TrendingUp className="w-4 h-4" />
              <span>+12% vs last period</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Pending Claims</p>
                <p className="text-2xl font-bold">{stats.pendingClaims}</p>
              </div>
              <div className="w-12 h-12 rounded-full bg-amber-500/10 flex items-center justify-center">
                <Clock className="w-6 h-6 text-amber-500" />
              </div>
            </div>
            <p className="text-sm text-muted-foreground mt-2">Awaiting processing</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Denied Claims</p>
                <p className="text-2xl font-bold">{stats.deniedClaims}</p>
              </div>
              <div className="w-12 h-12 rounded-full bg-destructive/10 flex items-center justify-center">
                <TrendingDown className="w-6 h-6 text-destructive" />
              </div>
            </div>
            <p className="text-sm text-muted-foreground mt-2">Requires attention</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Avg Reimbursement</p>
                <p className="text-2xl font-bold">{formatCurrency(stats.averageReimbursement)}</p>
              </div>
              <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center">
                <CreditCard className="w-6 h-6 text-primary" />
              </div>
            </div>
            <p className="text-sm text-muted-foreground mt-2">Per encounter</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <ClaimScrubTrendCard />
      </div>



      <Tabs defaultValue="revenue" className="flex-1">
        <TabsList>
          <TabsTrigger value="revenue">Revenue Trend</TabsTrigger>
          <TabsTrigger value="payer">Payer Mix</TabsTrigger>
          <TabsTrigger value="aging">Aging Report</TabsTrigger>
        </TabsList>

        <TabsContent value="revenue" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Monthly Revenue (Last 6 Months)</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.monthlyTrend}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                    <XAxis dataKey="month" className="text-xs" />
                    <YAxis 
                      tickFormatter={(value) => `$${(value / 1000).toFixed(0)}k`}
                      className="text-xs"
                    />
                    <Tooltip 
                      formatter={(value: number) => [formatCurrency(value), 'Revenue']}
                      contentStyle={{ 
                        backgroundColor: 'hsl(var(--card))', 
                        border: '1px solid hsl(var(--border))',
                        borderRadius: '8px',
                      }}
                    />
                    <Bar dataKey="amount" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="payer" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Payer Mix Distribution</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-[300px] flex items-center">
                <div className="w-1/2">
                  <ResponsiveContainer width="100%" height={300}>
                    <PieChart>
                      <Pie
                        data={stats.payerMix}
                        cx="50%"
                        cy="50%"
                        innerRadius={60}
                        outerRadius={100}
                        paddingAngle={2}
                        dataKey="value"
                      >
                        {stats.payerMix.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="w-1/2 space-y-3">
                  {stats.payerMix.map((payer, index) => (
                    <div key={payer.name} className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div 
                          className="w-3 h-3 rounded-full" 
                          style={{ backgroundColor: COLORS[index % COLORS.length] }}
                        />
                        <span>{payer.name}</span>
                      </div>
                      <Badge variant="secondary">{payer.value}%</Badge>
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="aging" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Accounts Receivable Aging</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-4 gap-4">
                {stats.agingBuckets.map((bucket, index) => (
                  <Card key={bucket.bucket} className={index === 3 ? 'border-destructive/50' : ''}>
                    <CardContent className="p-4">
                      <p className="text-sm text-muted-foreground">{bucket.bucket}</p>
                      <p className="text-2xl font-bold mt-1">{formatCurrency(bucket.amount)}</p>
                      <p className="text-sm text-muted-foreground">{bucket.count} claims</p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
