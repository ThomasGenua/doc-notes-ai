import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TrendingUp, TrendingDown, DollarSign, Clock, AlertTriangle, Target } from "lucide-react";
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, PieChart, Pie, Cell, Legend } from "recharts";
import { supabase } from "@/integrations/supabase/client";

interface KPIs {
  totalAR: number;
  daysInAR: number;
  denialRate: number;
  netCollectionRate: number;
  cleanClaimRate: number;
  avgReimbursement: number;
  totalCharges: number;
  totalPayments: number;
  outstandingClaims: number;
}

export function RevenueDashboardView() {
  const [period, setPeriod] = useState<"30" | "90" | "180" | "365">("90");
  const [kpis, setKpis] = useState<KPIs | null>(null);
  // Distinguishes "nothing billed yet" from "everything is zero", so an
  // onboarding practice is told why the dashboard is empty.
  const [hasClaims, setHasClaims] = useState(true);
  const [arAging, setArAging] = useState<Array<{ bucket: string; amount: number }>>([]);
  const [trends, setTrends] = useState<Array<{ month: string; charges: number; payments: number }>>([]);
  const [denialReasons, setDenialReasons] = useState<Array<{ reason: string; count: number }>>([]);

  useEffect(() => {
    const load = async () => {
      const days = parseInt(period);
      const since = new Date(Date.now() - days * 86400e3).toISOString();

      const [{ data: claims }, { data: payments }] = await Promise.all([
        supabase.from("claims").select("*").gte("created_at", since),
        supabase.from("claim_payments").select("*").gte("created_at", since),
      ]);

      const claimsArr = claims || [];
      const paymentsArr = payments || [];

      const totalCharges = claimsArr.reduce((s, c: any) => s + (Number(c.total_billed) || 0), 0);
      const totalPayments = paymentsArr.reduce((s, p: any) => s + (Number(p.amount) || 0), 0);
      const denied = claimsArr.filter((c: any) => c.status === "denied").length;
      const totalSubmitted = claimsArr.filter((c: any) => c.status !== "draft").length || 1;
      const clean = claimsArr.filter((c: any) => c.status === "paid" || c.status === "accepted").length;
      const outstanding = claimsArr.filter((c: any) => ["submitted", "pending", "in_process"].includes(c.status)).length;
      const totalAR = claimsArr.filter((c: any) => !["paid", "denied", "draft"].includes(c.status)).reduce((s, c: any) => s + (Number(c.total_billed) || 0), 0);

      // No mock fallback. This used to substitute invented financials
      // (`$184,320` A/R, 94.2% net collection, 8.4% denial rate) whenever the
      // claims query came back empty — which is every account on day one, and
      // every account that never files a claim. An empty claims table is
      // precisely the state of a newly onboarded practice, so the people most
      // likely to see those figures were the ones with no way to know they
      // were invented.
      //
      // The fallback also masked the two wrong column names above:
      // `total_charge` and `payment_amount` do not exist on these tables, so
      // with real claims every figure computed to zero and the fixtures were
      // the only thing that ever looked plausible. Sample data belongs in demo
      // mode, where it is labelled.
      const k: KPIs = {
        totalAR,
        daysInAR: totalCharges > 0 ? Math.round((totalAR / (totalCharges / days)) * 10) / 10 : 0,
        denialRate: Math.round((denied / totalSubmitted) * 1000) / 10,
        netCollectionRate: totalCharges > 0 ? Math.round((totalPayments / totalCharges) * 1000) / 10 : 0,
        cleanClaimRate: Math.round((clean / totalSubmitted) * 1000) / 10,
        avgReimbursement: paymentsArr.length > 0 ? Math.round((totalPayments / paymentsArr.length) * 100) / 100 : 0,
        totalCharges,
        totalPayments,
        outstandingClaims: outstanding,
      };
      setKpis(k);

      // A/R Aging buckets
      const now = Date.now();
      const buckets = { "0-30": 0, "31-60": 0, "61-90": 0, "91-120": 0, "120+": 0 };
      claimsArr.filter((c: any) => !["paid", "denied", "draft"].includes(c.status)).forEach((c: any) => {
        const age = (now - new Date(c.created_at).getTime()) / 86400e3;
        const amt = Number(c.total_billed) || 0;
        if (age <= 30) buckets["0-30"] += amt;
        else if (age <= 60) buckets["31-60"] += amt;
        else if (age <= 90) buckets["61-90"] += amt;
        else if (age <= 120) buckets["91-120"] += amt;
        else buckets["120+"] += amt;
      });
      setArAging(Object.entries(buckets).map(([bucket, amount]) => ({ bucket, amount })));

      // Monthly trend
      const months: Record<string, { charges: number; payments: number }> = {};
      for (let i = 5; i >= 0; i--) {
        const d = new Date();
        d.setMonth(d.getMonth() - i);
        const key = d.toLocaleDateString(undefined, { month: "short" });
        months[key] = { charges: 0, payments: 0 };
      }
      claimsArr.forEach((c: any) => {
        const key = new Date(c.created_at).toLocaleDateString(undefined, { month: "short" });
        if (months[key]) months[key].charges += Number(c.total_billed) || 0;
      });
      paymentsArr.forEach((p: any) => {
        const key = new Date(p.created_at).toLocaleDateString(undefined, { month: "short" });
        if (months[key]) months[key].payments += Number(p.amount) || 0;
      });
      setTrends(Object.entries(months).map(([month, v]) => ({ month, ...v })));

      // Denial reasons
      const reasons: Record<string, number> = {};
      claimsArr.filter((c: any) => c.status === "denied").forEach((c: any) => {
        const r = c.denial_reason || "Unspecified";
        reasons[r] = (reasons[r] || 0) + 1;
      });
      setDenialReasons(
        Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 5)
          .map(([reason, count]) => ({ reason, count })),
      );
      setHasClaims(claimsArr.length > 0);
    };
    load();
  }, [period]);

  const fmt = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const COLORS = ["hsl(var(--primary))", "hsl(var(--destructive))", "#f59e0b", "#10b981", "#8b5cf6"];

  if (!kpis) return <div className="flex-1 flex items-center justify-center text-muted-foreground">Loading revenue data…</div>;

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      {!hasClaims && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <DollarSign className="w-4 h-4 mt-0.5 flex-shrink-0 text-muted-foreground" />
          <span>
            No claims in this period, so every figure below is zero. Nothing is being withheld —
            this dashboard reports only what has actually been billed.
          </span>
        </div>
      )}
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><DollarSign className="w-6 h-6 text-primary" /> Revenue Dashboard</h1>
          <p className="text-muted-foreground text-sm">Practice-wide financial KPIs, A/R aging, collections trends, and denial analytics.</p>
        </div>
        <Select value={period} onValueChange={(v: any) => setPeriod(v)}>
          <SelectTrigger className="w-full md:w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
            <SelectItem value="180">Last 180 days</SelectItem>
            <SelectItem value="365">Last 365 days</SelectItem>
          </SelectContent>
        </Select>
      </div>


      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KpiCard label="Total A/R" value={fmt(kpis.totalAR)} icon={<DollarSign className="w-4 h-4" />} />
        <KpiCard label="Days in A/R" value={kpis.daysInAR.toString()} icon={<Clock className="w-4 h-4" />} good={kpis.daysInAR < 40} />
        <KpiCard label="Denial Rate" value={`${kpis.denialRate}%`} icon={<AlertTriangle className="w-4 h-4" />} good={kpis.denialRate < 10} />
        <KpiCard label="Net Collection" value={`${kpis.netCollectionRate}%`} icon={<Target className="w-4 h-4" />} good={kpis.netCollectionRate > 90} />
        <KpiCard label="Clean Claim Rate" value={`${kpis.cleanClaimRate}%`} good={kpis.cleanClaimRate > 90} />
        <KpiCard label="Avg Reimbursement" value={fmt(kpis.avgReimbursement)} />
        <KpiCard label="Total Charges" value={fmt(kpis.totalCharges)} />
        <KpiCard label="Outstanding Claims" value={kpis.outstandingClaims.toString()} />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader><CardTitle className="text-base">A/R Aging</CardTitle></CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={arAging}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="bucket" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`} />
                <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))" }} formatter={(v: number) => fmt(v)} />
                <Bar dataKey="amount" fill="hsl(var(--primary))" />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Charges vs Payments</CardTitle></CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={trends}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="month" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`} />
                <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))" }} formatter={(v: number) => fmt(v)} />
                <Legend />
                <Line type="monotone" dataKey="charges" stroke="hsl(var(--primary))" strokeWidth={2} />
                <Line type="monotone" dataKey="payments" stroke="#10b981" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-base">Top Denial Reasons</CardTitle></CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie data={denialReasons} dataKey="count" nameKey="reason" outerRadius={90} label>
                  {denialReasons.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))" }} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function KpiCard({ label, value, icon, good }: { label: string; value: string; icon?: React.ReactNode; good?: boolean }) {
  return (
    <Card>
      <CardContent className="pt-4">
        <div className="flex items-center justify-between mb-1">
          <p className="text-xs text-muted-foreground uppercase tracking-wide">{label}</p>
          {good !== undefined && (good
            ? <Badge variant="outline" className="text-success border-success/30"><TrendingUp className="w-3 h-3 mr-1" />good</Badge>
            : <Badge variant="outline" className="text-warning border-warning/30"><TrendingDown className="w-3 h-3 mr-1" />watch</Badge>)}
        </div>
        <p className="text-2xl font-bold">{value}</p>
      </CardContent>
    </Card>
  );
}
