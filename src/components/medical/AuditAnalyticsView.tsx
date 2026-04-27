import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { BarChart3, Activity, FileText, Clock, Download, CheckCircle2, AlertCircle } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, AreaChart, Area } from "recharts";
import { differenceInHours, format, isAfter, subDays, getHours } from "date-fns";
import { getAuditExportDetails } from "@/utils/auditExportUtils";
import { useAuditReviews } from "@/hooks/useAuditReviews";

const PIE_COLORS = ["hsl(var(--primary))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];

export function AuditAnalyticsView() {
  const { user } = useAuth();
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const { reviewsByLogId } = useAuditReviews(logs.map(log => log.id));

  useEffect(() => {
    if (!user) return;
    const fetch = async () => {
      const { data } = await supabase.from("audit_logs").select("*")
        .eq("physician_id", user.id).order("created_at", { ascending: false }).limit(1000);
      setLogs(data || []);
      setLoading(false);
    };
    fetch();
  }, [user]);

  const normalizedLogs = logs.map(log => ({
    id: log.id,
    action: log.action,
    tableName: log.table_name,
    recordId: log.record_id || undefined,
    patientId: log.patient_id || undefined,
    patientName: log.patient_name || undefined,
    physicianId: log.physician_id || undefined,
    newValues: log.new_values as Record<string, unknown> | undefined,
    createdAt: new Date(log.created_at),
  }));

  const exportLogs = normalizedLogs.filter(log => log.action === "export");
  const reviewRecords = Object.values(reviewsByLogId);
  const reviewedCount = reviewRecords.filter(review => review.status === "reviewed").length;
  const flaggedCount = reviewRecords.filter(review => review.status === "flagged" || review.status === "needs_follow_up").length;
  const reviewedThisWeek = reviewRecords.filter(review => isAfter(review.reviewedAt, subDays(new Date(), 7))).length;
  const exportReviewedCount = exportLogs.filter(log => Boolean(reviewsByLogId[log.id])).length;
  const exportNeedsReview = Math.max(exportLogs.length - exportReviewedCount, 0);
  const averageReviewHours = reviewRecords.length
    ? Math.round(reviewRecords.reduce((sum, review) => {
      const log = normalizedLogs.find(item => item.id === review.auditLogId);
      return sum + (log ? Math.max(differenceInHours(review.reviewedAt, log.createdAt), 0) : 0);
    }, 0) / reviewRecords.length)
    : 0;

  const actionCounts = logs.reduce((a, l) => { a[l.action] = (a[l.action] || 0) + 1; return a; }, {} as Record<string, number>);
  const actionData = Object.entries(actionCounts).map(([name, value]) => ({ name, value }));

  const tableCounts = logs.reduce((a, l) => { a[l.table_name] = (a[l.table_name] || 0) + 1; return a; }, {} as Record<string, number>);
  const tableData = Object.entries(tableCounts).sort((a, b) => (b[1] as number) - (a[1] as number)).slice(0, 10).map(([name, value]) => ({ name, value: value as number }));

  const hourCounts = new Array(24).fill(0);
  logs.forEach(l => { hourCounts[getHours(new Date(l.created_at))]++; });
  const hourData = hourCounts.map((count, hour) => ({ hour: `${hour}:00`, count }));

  const dailyCounts: Record<string, number> = {};
  const dailyExportCounts: Record<string, number> = {};
  for (let i = 29; i >= 0; i--) {
    const day = format(subDays(new Date(), i), "MMM d");
    dailyCounts[day] = 0;
    dailyExportCounts[day] = 0;
  }
  normalizedLogs.forEach(l => {
    const day = format(l.createdAt, "MMM d");
    if (dailyCounts[day] !== undefined) dailyCounts[day]++;
    if (l.action === "export" && dailyExportCounts[day] !== undefined) dailyExportCounts[day]++;
  });
  const dailyData = Object.entries(dailyCounts).map(([date, count]) => ({ date, count, exports: dailyExportCounts[date] || 0 }));

  const recordCounts = logs.filter(l => l.record_id).reduce((a, l) => {
    const key = `${l.table_name}/${l.record_id?.substring(0, 8)}`;
    a[key] = (a[key] || 0) + 1;
    return a;
  }, {} as Record<string, number>);
  const topRecords = Object.entries(recordCounts).sort((a, b) => (b[1] as number) - (a[1] as number)).slice(0, 5);

  const templateCounts = exportLogs.reduce((a, log) => {
    const template = getAuditExportDetails(log)?.templateLabel || "Unknown template";
    a[template] = (a[template] || 0) + 1;
    return a;
  }, {} as Record<string, number>);
  const templateData = Object.entries(templateCounts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, value]) => ({ name, value }));

  const sourceCounts = exportLogs.reduce((a, log) => {
    const source = getAuditExportDetails(log)?.source || "unknown";
    a[source] = (a[source] || 0) + 1;
    return a;
  }, {} as Record<string, number>);
  const sourceData = Object.entries(sourceCounts).map(([name, value]) => ({ name, value }));

  const reviewStatusData = [
    { name: "Reviewed", value: reviewedCount },
    { name: "Flagged", value: flaggedCount },
    { name: "Pending", value: Math.max(normalizedLogs.length - reviewRecords.length, 0) },
  ].filter(item => item.value > 0);

  const userCounts = exportLogs.reduce((a, log) => {
    const key = log.physicianId?.substring(0, 8) || "Unknown";
    a[key] = (a[key] || 0) + 1;
    return a;
  }, {} as Record<string, number>);
  const topExportUsers = Object.entries(userCounts).sort((a, b) => b[1] - a[1]).slice(0, 5);

  if (loading) return <div className="flex-1 flex items-center justify-center text-muted-foreground">Loading analytics...</div>;

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground flex items-center gap-2"><BarChart3 className="w-6 h-6 text-primary" />Audit Analytics</h1>
        <p className="text-muted-foreground">Activity insights from {logs.length} audit log entries</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-foreground">{logs.length}</p><p className="text-xs text-muted-foreground">Total Events</p></CardContent></Card>
        <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-foreground">{exportLogs.length}</p><p className="text-xs text-muted-foreground">PDF Exports</p></CardContent></Card>
        <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-foreground">{exportNeedsReview}</p><p className="text-xs text-muted-foreground">Pending Export Reviews</p></CardContent></Card>
        <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-foreground">{flaggedCount}</p><p className="text-xs text-muted-foreground">Flagged Reviews</p></CardContent></Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-sm flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />Review Status</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-4">
          <div className="rounded-lg border border-border p-4"><p className="text-sm text-muted-foreground">Persistent reviewed events</p><p className="mt-1 text-2xl font-semibold text-foreground">{reviewedCount}</p></div>
          <div className="rounded-lg border border-border p-4"><p className="text-sm text-muted-foreground">Export events needing review</p><p className="mt-1 text-2xl font-semibold text-foreground">{exportNeedsReview}</p></div>
          <div className="rounded-lg border border-border p-4"><p className="text-sm text-muted-foreground">Reviewed this week</p><p className="mt-1 text-2xl font-semibold text-foreground">{reviewedThisWeek}</p><p className="mt-1 text-xs text-muted-foreground">Avg. {averageReviewHours}h to review</p></div>
          <div className="rounded-lg border border-border p-4">
            <p className="text-sm text-muted-foreground">Most active export users</p>
            <div className="mt-2 space-y-1">
              {topExportUsers.length === 0 ? <span className="text-sm text-muted-foreground">No export activity</span> : topExportUsers.map(([userId, count]) => <Badge key={userId} variant="outline" className="mr-1">{userId}: {count}</Badge>)}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card>
          <CardHeader><CardTitle className="text-sm flex items-center gap-2"><Activity className="w-4 h-4" />Daily Activity & Exports</CardTitle></CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={dailyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} interval={6} />
                <YAxis tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }} />
                <Tooltip />
                <Area type="monotone" dataKey="count" fill="hsl(var(--primary))" fillOpacity={0.18} stroke="hsl(var(--primary))" />
                <Area type="monotone" dataKey="exports" fill="hsl(var(--chart-2))" fillOpacity={0.24} stroke="hsl(var(--chart-2))" />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm flex items-center gap-2"><Download className="w-4 h-4" />Top PDF Templates</CardTitle></CardHeader>
          <CardContent>
            {templateData.length > 0 ? (
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={templateData} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis type="number" tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }} />
                  <YAxis dataKey="name" type="category" width={130} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                  <Tooltip />
                  <Bar dataKey="value" fill="hsl(var(--chart-2))" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : <p className="text-center text-muted-foreground py-8">No export data</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm flex items-center gap-2"><FileText className="w-4 h-4" />Action Distribution</CardTitle></CardHeader>
          <CardContent>
            {actionData.length > 0 ? (
              <ResponsiveContainer width="100%" height={220}>
                <PieChart>
                  <Pie data={actionData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={70} label={({ name, value }) => `${name} (${value})`}>
                    {actionData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            ) : <p className="text-center text-muted-foreground py-8">No data</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm flex items-center gap-2"><AlertCircle className="w-4 h-4" />Review Status</CardTitle></CardHeader>
          <CardContent>
            {reviewStatusData.length > 0 ? (
              <ResponsiveContainer width="100%" height={220}>
                <PieChart>
                  <Pie data={reviewStatusData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={70} label={({ name, value }) => `${name} (${value})`}>
                    {reviewStatusData.map((_, i) => <Cell key={i} fill={PIE_COLORS[(i + 1) % PIE_COLORS.length]} />)}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            ) : <p className="text-center text-muted-foreground py-8">No review data</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm flex items-center gap-2"><Clock className="w-4 h-4" />Activity by Hour</CardTitle></CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={hourData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="hour" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} interval={3} />
                <YAxis tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }} />
                <Tooltip />
                <Bar dataKey="count" fill="hsl(var(--chart-2))" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm flex items-center gap-2"><BarChart3 className="w-4 h-4" />Top Tables</CardTitle></CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={tableData} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis type="number" tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }} />
                <YAxis dataKey="name" type="category" width={120} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                <Tooltip />
                <Bar dataKey="value" fill="hsl(var(--chart-3))" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      {topRecords.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Most Modified Records</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {topRecords.map(([key, count], i) => (
                <div key={i} className="flex items-center justify-between p-2 bg-muted/50 rounded text-sm">
                  <span className="text-foreground font-mono">{key}</span>
                  <span className="text-muted-foreground">{count as number} changes</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
