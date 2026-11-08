import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "@/components/TableSkeleton";
import {
  BarChart3,
  Users,
  Calendar,
  FileText,
  Pill,
  TrendingUp,
  TrendingDown,
  Activity,
  Clock,
  Timer,
  Download,
  FileDown,
  Stethoscope,
} from "lucide-react";
import { api } from "@/lib/api/client";
import { countSignoffs, type SignoffCounts } from "@/lib/noteSignoff";
import { useAuth } from "@/hooks/useAuth";
import { format, subDays, startOfDay, endOfDay, startOfWeek, differenceInMinutes, eachDayOfInterval, eachWeekOfInterval, isSameDay, isSameWeek } from "date-fns";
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
  Legend,
} from "recharts";
import { exportAnalyticsSnapshotCsv, exportAnalyticsSnapshotPdf, AnalyticsSnapshotRow } from "@/utils/summaryExports";

interface DailyCount { date: string; count: number }
interface ScreeningWeek { week: string; phq9: number; gad7: number; sdoh: number }
interface GapWeek { week: string; open: number; closed: number }
interface ClaimsFunnel { submitted: number; paid: number; denied: number; pending: number }

interface AnalyticsData {
  totalPatients: number;
  totalAppointments: number;
  totalNotes: number;
  totalPrescriptions: number;
  appointmentsByType: { name: string; value: number }[];
  patientsByMonth: { month: string; count: number }[];
  diagnosisCounts: { name: string; value: number }[];
  appointmentStatus: { name: string; value: number }[];
  noShowRate: number;
  completionRate: number;
  avgAppointmentsPerDay: number;
  revenueEstimate: number;
  notesThisWeek: number;
  notesLastWeek: number;
  timeSavedHours: number;
  avgTurnaroundMin: number;
  activePatients: number;
  notesPerDay: DailyCount[];
  screeningWeekly: ScreeningWeek[];
  gapBurndown: GapWeek[];
  claimsFunnel: ClaimsFunnel;
  denialRate: number;
  signoff: SignoffCounts;
}

const COLORS = ['hsl(var(--primary))', 'hsl(var(--chart-2))', 'hsl(var(--chart-3))', 'hsl(var(--chart-4))', 'hsl(var(--chart-5))'];
const MIN_SAVED_PER_APPROVED_NOTE = 8; // heuristic: minutes saved vs. manual documentation


export function AnalyticsView() {
  const { user } = useAuth();
  const [dateRange, setDateRange] = useState('30');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<AnalyticsData>({
    totalPatients: 0,
    totalAppointments: 0,
    totalNotes: 0,
    totalPrescriptions: 0,
    appointmentsByType: [],
    patientsByMonth: [],
    diagnosisCounts: [],
    appointmentStatus: [],
    noShowRate: 0,
    completionRate: 0,
    avgAppointmentsPerDay: 0,
    revenueEstimate: 0,
    notesThisWeek: 0,
    notesLastWeek: 0,
    timeSavedHours: 0,
    avgTurnaroundMin: 0,
    activePatients: 0,
    notesPerDay: [],
    screeningWeekly: [],
    gapBurndown: [],
    claimsFunnel: { submitted: 0, paid: 0, denied: 0, pending: 0 },
    denialRate: 0,
    signoff: { signedThisWeek: 0, signedLastWeek: 0, waitingToSign: 0 },
  });

  useEffect(() => {
    if (user) {
      fetchAnalytics();
    }
  }, [user, dateRange]);

  const fetchAnalytics = async () => {
    if (!user) return;
    setLoading(true);

    const days = parseInt(dateRange);
    const now = new Date();
    const startDate = startOfDay(subDays(now, days)).toISOString();
    const endDate = endOfDay(now).toISOString();
    const thisWeekStart = startOfWeek(now, { weekStartsOn: 1 });
    const lastWeekStart = subDays(thisWeekStart, 7);
    const eightWeeksAgo = subDays(startOfWeek(now, { weekStartsOn: 1 }), 7 * 7);
    const thirtyDaysAgo = subDays(now, 30);

    // Fetch totals
    const [patientsRes, appointmentsRes, notesRes, prescriptionsRes] = await Promise.all([
      api.from('patients').select('*', { count: 'exact', head: true }).eq('physician_id', user.id),
      api.from('appointments').select('*', { count: 'exact', head: true }).eq('physician_id', user.id).gte('scheduled_at', startDate).lte('scheduled_at', endDate),
      api.from('patient_notes').select('*', { count: 'exact', head: true }).eq('physician_id', user.id).gte('created_at', startDate).lte('created_at', endDate),
      api.from('prescriptions').select('*', { count: 'exact', head: true }).eq('physician_id', user.id).gte('created_at', startDate).lte('created_at', endDate),
    ]);

    // Appointments (types + status + active patients)
    const { data: appointments } = await api
      .from('appointments')
      .select('appointment_type, status, patient_id, scheduled_at')
      .eq('physician_id', user.id)
      .gte('scheduled_at', startDate)
      .lte('scheduled_at', endDate);

    const typeCounts: Record<string, number> = {};
    const statusCounts: Record<string, number> = {};
    appointments?.forEach(appt => {
      const type = appt.appointment_type.replace(/-/g, ' ');
      typeCounts[type] = (typeCounts[type] || 0) + 1;
      statusCounts[appt.status] = (statusCounts[appt.status] || 0) + 1;
    });

    // Notes: diagnoses + per-day + week counts + turnaround + time saved
    const { data: noteRows } = await api
      .from('patient_notes')
      .select('diagnosis, created_at, updated_at, status, patient_id')
      .eq('physician_id', user.id)
      .gte('created_at', subDays(now, 30).toISOString());

    const diagnosisCounts: Record<string, number> = {};
    const dailyMap: Record<string, number> = {};
    let notesThisWeek = 0;
    let notesLastWeek = 0;
    let approvedCount = 0;
    let turnaroundSum = 0;
    let turnaroundN = 0;
    const activePatientSet = new Set<string>();

    noteRows?.forEach(n => {
      const created = new Date(n.created_at);
      if (n.diagnosis) diagnosisCounts[n.diagnosis] = (diagnosisCounts[n.diagnosis] || 0) + 1;
      const key = format(created, 'MMM d');
      dailyMap[key] = (dailyMap[key] || 0) + 1;
      if (isSameWeek(created, now, { weekStartsOn: 1 })) notesThisWeek++;
      else if (isSameWeek(created, lastWeekStart, { weekStartsOn: 1 })) notesLastWeek++;
      if (n.status === 'approved') {
        approvedCount++;
        const mins = differenceInMinutes(new Date(n.updated_at), created);
        if (mins >= 0 && mins < 60 * 24 * 30) { turnaroundSum += mins; turnaroundN++; }
      }
      if (n.patient_id && created >= thirtyDaysAgo) activePatientSet.add(n.patient_id);
    });

    appointments?.forEach(a => {
      if (a.patient_id && new Date(a.scheduled_at) >= thirtyDaysAgo) activePatientSet.add(a.patient_id);
    });

    const notesPerDay: DailyCount[] = eachDayOfInterval({ start: subDays(now, 29), end: now }).map(d => ({
      date: format(d, 'MMM d'),
      count: dailyMap[format(d, 'MMM d')] || 0,
    }));

    const timeSavedHours = (approvedCount * MIN_SAVED_PER_APPROVED_NOTE) / 60;
    const avgTurnaroundMin = turnaroundN > 0 ? turnaroundSum / turnaroundN : 0;

    // Patients by month
    const { data: patients } = await api
      .from('patients')
      .select('created_at')
      .eq('physician_id', user.id)
      .gte('created_at', subDays(now, 180).toISOString())
      .order('created_at', { ascending: true });

    const monthCounts: Record<string, number> = {};
    patients?.forEach(patient => {
      const month = format(new Date(patient.created_at), 'MMM yyyy');
      monthCounts[month] = (monthCounts[month] || 0) + 1;
    });

    // Screenings: last 8 weeks stacked
    const [{ data: bhRows }, { data: sdohRows }] = await Promise.all([
      api.from('behavioral_screenings').select('screening_type, completed_at').eq('physician_id', user.id).gte('completed_at', eightWeeksAgo.toISOString()),
      api.from('sdoh_screenings').select('completed_at').eq('physician_id', user.id).gte('completed_at', eightWeeksAgo.toISOString()),
    ]);
    const weeks = eachWeekOfInterval({ start: eightWeeksAgo, end: now }, { weekStartsOn: 1 });
    const screeningWeekly: ScreeningWeek[] = weeks.map(w => ({
      week: format(w, 'MMM d'),
      phq9: bhRows?.filter(r => r.screening_type === 'phq9' && isSameWeek(new Date(r.completed_at), w, { weekStartsOn: 1 })).length || 0,
      gad7: bhRows?.filter(r => r.screening_type === 'gad7' && isSameWeek(new Date(r.completed_at), w, { weekStartsOn: 1 })).length || 0,
      sdoh: sdohRows?.filter(r => isSameWeek(new Date(r.completed_at), w, { weekStartsOn: 1 })).length || 0,
    }));

    // Care gap burndown (last 8 weeks)
    const { data: gapRows } = await api
      .from('care_gaps')
      .select('status, created_at, updated_at')
      .eq('physician_id', user.id)
      .gte('created_at', eightWeeksAgo.toISOString());
    const gapBurndown: GapWeek[] = weeks.map(w => ({
      week: format(w, 'MMM d'),
      open: gapRows?.filter(g => g.status === 'open' && isSameWeek(new Date(g.created_at), w, { weekStartsOn: 1 })).length || 0,
      closed: gapRows?.filter(g => g.status !== 'open' && isSameWeek(new Date(g.updated_at), w, { weekStartsOn: 1 })).length || 0,
    }));

    // Claims funnel (last 90d)
    const claimsStart = subDays(now, 90).toISOString();
    const { data: claimRows } = await api
      .from('claims')
      .select('status')
      .eq('physician_id', user.id)
      .gte('created_at', claimsStart);
    const claimsFunnel: ClaimsFunnel = { submitted: 0, paid: 0, denied: 0, pending: 0 };
    claimRows?.forEach(c => {
      const s = (c.status || '').toLowerCase();
      claimsFunnel.submitted++;
      if (s === 'paid') claimsFunnel.paid++;
      else if (s === 'denied' || s === 'rejected') claimsFunnel.denied++;
      else claimsFunnel.pending++;
    });
    const denialRate = claimsFunnel.submitted > 0 ? (claimsFunnel.denied / claimsFunnel.submitted) * 100 : 0;

    // Calculate additional metrics
    const noShowCount = statusCounts['no-show'] || 0;
    const completedCount = statusCounts['completed'] || 0;
    const totalAppts = appointments?.length || 0;
    const noShowRate = totalAppts > 0 ? (noShowCount / totalAppts) * 100 : 0;
    const completionRate = totalAppts > 0 ? (completedCount / totalAppts) * 100 : 0;
    const avgAppointmentsPerDay = days > 0 ? totalAppts / days : 0;
    const revenueEstimate = completedCount * 150;

    setData({
      totalPatients: patientsRes.count || 0,
      totalAppointments: appointmentsRes.count || 0,
      totalNotes: notesRes.count || 0,
      totalPrescriptions: prescriptionsRes.count || 0,
      appointmentsByType: Object.entries(typeCounts).map(([name, value]) => ({ name, value })),
      patientsByMonth: Object.entries(monthCounts).map(([month, count]) => ({ month, count })),
      diagnosisCounts: Object.entries(diagnosisCounts).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 5),
      appointmentStatus: Object.entries(statusCounts).map(([name, value]) => ({ name, value })),
      noShowRate,
      completionRate,
      avgAppointmentsPerDay,
      revenueEstimate,
      notesThisWeek,
      notesLastWeek,
      timeSavedHours,
      avgTurnaroundMin,
      activePatients: activePatientSet.size,
      notesPerDay,
      screeningWeekly,
      gapBurndown,
      claimsFunnel,
      denialRate,
      signoff: countSignoffs(noteRows ?? [], now),
    });

    setLoading(false);
  };

  const statCards = [
    { title: "Total Patients", value: data.totalPatients, icon: Users, color: "text-primary", format: "number" },
    { title: `Appointments (${dateRange}d)`, value: data.totalAppointments, icon: Calendar, color: "text-info", format: "number" },
    { title: `Notes (${dateRange}d)`, value: data.totalNotes, icon: FileText, color: "text-warning", format: "number" },
    { title: `Prescriptions (${dateRange}d)`, value: data.totalPrescriptions, icon: Pill, color: "text-info", format: "number" },
  ];

  const performanceCards = [
    { title: "Completion Rate", value: data.completionRate, icon: TrendingUp, color: "text-success", format: "percent" },
    { title: "No-Show Rate", value: data.noShowRate, icon: Activity, color: data.noShowRate > 10 ? "text-destructive" : "text-warning", format: "percent" },
    { title: "Avg/Day", value: data.avgAppointmentsPerDay, icon: Calendar, color: "text-info", format: "decimal" },
    { title: "Est. Revenue", value: data.revenueEstimate, icon: TrendingUp, color: "text-success", format: "currency" },
  ];

  const formatValue = (value: number, format: string) => {
    switch (format) {
      case "percent":
        return `${value.toFixed(1)}%`;
      case "decimal":
        return value.toFixed(1);
      case "currency":
        return `$${value.toLocaleString()}`;
      default:
        return value.toString();
    }
  };

  const wowDelta = data.notesLastWeek > 0
    ? ((data.notesThisWeek - data.notesLastWeek) / data.notesLastWeek) * 100
    : (data.notesThisWeek > 0 ? 100 : 0);

  const buildSnapshot = (): AnalyticsSnapshotRow[] => [
    { group: "Sign-off", label: "Notes signed this week", value: data.signoff.signedThisWeek },
    { group: "Sign-off", label: "Notes signed last week", value: data.signoff.signedLastWeek },
    { group: "Sign-off", label: "Waiting to sign (30d)", value: data.signoff.waitingToSign },
    { group: "Productivity", label: "Notes this week", value: data.notesThisWeek },
    { group: "Productivity", label: "Notes last week", value: data.notesLastWeek },
    { group: "Productivity", label: "WoW change", value: `${wowDelta >= 0 ? "+" : ""}${wowDelta.toFixed(1)}%` },
    { group: "Productivity", label: "Est. time saved (hrs)", value: data.timeSavedHours.toFixed(1) },
    { group: "Productivity", label: "Avg note turnaround (min)", value: data.avgTurnaroundMin.toFixed(0) },
    { group: "Productivity", label: "Active patients (30d)", value: data.activePatients },
    { group: "Volume", label: "Total patients", value: data.totalPatients },
    { group: "Volume", label: `Appointments (${dateRange}d)`, value: data.totalAppointments },
    { group: "Volume", label: `Notes (${dateRange}d)`, value: data.totalNotes },
    { group: "Volume", label: `Prescriptions (${dateRange}d)`, value: data.totalPrescriptions },
    { group: "Quality", label: "Completion rate", value: `${data.completionRate.toFixed(1)}%` },
    { group: "Quality", label: "No-show rate", value: `${data.noShowRate.toFixed(1)}%` },
    { group: "Claims (90d)", label: "Submitted", value: data.claimsFunnel.submitted },
    { group: "Claims (90d)", label: "Paid", value: data.claimsFunnel.paid },
    { group: "Claims (90d)", label: "Denied", value: data.claimsFunnel.denied },
    { group: "Claims (90d)", label: "Pending", value: data.claimsFunnel.pending },
    { group: "Claims (90d)", label: "Denial rate", value: `${data.denialRate.toFixed(1)}%` },
  ];

  const rangeLabel = `${dateRange}d`;


  if (loading) {
    return (
      <div className="flex-1 overflow-auto p-6">
        <div className="flex items-center justify-center h-64">
          <TableSkeleton rows={4} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto p-6 space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground flex items-center gap-2">
            <BarChart3 className="w-6 h-6" />
            Practice Analytics
          </h1>
          <p className="text-muted-foreground">Insights into your practice performance</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select value={dateRange} onValueChange={setDateRange}>
            <SelectTrigger className="w-[160px]">
              <SelectValue placeholder="Date range" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7">Last 7 days</SelectItem>
              <SelectItem value="30">Last 30 days</SelectItem>
              <SelectItem value="90">Last 90 days</SelectItem>
              <SelectItem value="365">Last year</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={() => exportAnalyticsSnapshotCsv(buildSnapshot(), rangeLabel)}>
            <Download className="w-4 h-4 mr-2" />CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => exportAnalyticsSnapshotPdf(buildSnapshot(), rangeLabel)}>
            <FileDown className="w-4 h-4 mr-2" />PDF
          </Button>
        </div>
      </div>

      {/* North star: notes signed per week */}
      <Card className="border-primary/40">
        <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Notes signed this week</p>
            <p className="text-3xl font-bold text-primary mt-1">{data.signoff.signedThisWeek}</p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Signed last week</p>
            <p className="text-3xl font-bold text-foreground mt-1">{data.signoff.signedLastWeek}</p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Waiting for your signature</p>
            <p className={`text-3xl font-bold mt-1 ${data.signoff.waitingToSign > 0 ? "text-warning" : "text-foreground"}`}>{data.signoff.waitingToSign}</p>
            <p className="text-xs text-muted-foreground mt-1">drafts from the last 30 days</p>
          </div>
        </CardContent>
      </Card>

      {/* Productivity KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Notes this week</p>
                <p className="text-2xl font-bold text-foreground mt-1">{data.notesThisWeek}</p>
                <p className={`text-xs mt-1 flex items-center gap-1 ${wowDelta >= 0 ? "text-success" : "text-destructive"}`}>
                  {wowDelta >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                  {wowDelta >= 0 ? "+" : ""}{wowDelta.toFixed(0)}% WoW
                </p>
              </div>
              <FileText className="w-6 h-6 text-primary shrink-0" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Est. time saved</p>
                <p className="text-2xl font-bold text-foreground mt-1">{data.timeSavedHours.toFixed(1)}h</p>
                <p className="text-xs text-muted-foreground mt-1">vs. manual docs</p>
              </div>
              <Timer className="w-6 h-6 text-success shrink-0" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Avg turnaround</p>
                <p className="text-2xl font-bold text-foreground mt-1">{data.avgTurnaroundMin.toFixed(0)}<span className="text-sm font-normal text-muted-foreground ml-1">min</span></p>
                <p className="text-xs text-muted-foreground mt-1">draft → approved</p>
              </div>
              <Clock className="w-6 h-6 text-info shrink-0" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Active patients (30d)</p>
                <p className="text-2xl font-bold text-foreground mt-1">{data.activePatients}</p>
                <p className="text-xs text-muted-foreground mt-1">seen or documented</p>
              </div>
              <Stethoscope className="w-6 h-6 text-warning shrink-0" />
            </div>
          </CardContent>
        </Card>
      </div>


      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((stat) => (
          <Card key={stat.title}>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">{stat.title}</p>
                  <p className="text-3xl font-bold text-foreground mt-1">{formatValue(stat.value, stat.format)}</p>
                </div>
                <stat.icon className={`w-8 h-8 ${stat.color}`} />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Performance Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {performanceCards.map((stat) => (
          <Card key={stat.title}>
            <CardContent className="p-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">{stat.title}</p>
                  <p className="text-2xl font-bold text-foreground mt-1">{formatValue(stat.value, stat.format)}</p>
                </div>
                <stat.icon className={`w-6 h-6 ${stat.color}`} />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Patient Growth */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5" />
              Patient Growth
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.patientsByMonth.length === 0 ? (
              <div className="flex items-center justify-center h-64 text-muted-foreground">
                No data available
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={250}>
                <LineChart data={data.patientsByMonth}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="month" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                  <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} />
                  <Tooltip 
                    contentStyle={{ 
                      backgroundColor: 'hsl(var(--card))', 
                      border: '1px solid hsl(var(--border))',
                      borderRadius: '8px',
                    }} 
                  />
                  <Line 
                    type="monotone" 
                    dataKey="count" 
                    stroke="hsl(var(--primary))" 
                    strokeWidth={2}
                    dot={{ fill: 'hsl(var(--primary))' }}
                    name="New Patients"
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        {/* Appointments by Type */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="w-5 h-5" />
              Appointments by Type
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.appointmentsByType.length === 0 ? (
              <div className="flex items-center justify-center h-64 text-muted-foreground">
                No data available
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={data.appointmentsByType}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="name" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                  <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} />
                  <Tooltip 
                    contentStyle={{ 
                      backgroundColor: 'hsl(var(--card))', 
                      border: '1px solid hsl(var(--border))',
                      borderRadius: '8px',
                    }} 
                  />
                  <Bar dataKey="value" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} name="Count" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        {/* Top Diagnoses */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="w-5 h-5" />
              Top Diagnoses
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.diagnosisCounts.length === 0 ? (
              <div className="flex items-center justify-center h-64 text-muted-foreground">
                No diagnoses recorded
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={250}>
                <PieChart>
                  <Pie
                    data={data.diagnosisCounts}
                    cx="50%"
                    cy="50%"
                    labelLine={false}
                    label={({ name, percent }) => `${name.slice(0, 15)}... (${(percent * 100).toFixed(0)}%)`}
                    outerRadius={80}
                    dataKey="value"
                  >
                    {data.diagnosisCounts.map((_, index) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip 
                    contentStyle={{ 
                      backgroundColor: 'hsl(var(--card))', 
                      border: '1px solid hsl(var(--border))',
                      borderRadius: '8px',
                    }} 
                  />
                </PieChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        {/* Appointment Status */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="w-5 h-5" />
              Appointment Status
            </CardTitle>
          </CardHeader>
          <CardContent>
            {data.appointmentStatus.length === 0 ? (
              <div className="flex items-center justify-center h-64 text-muted-foreground">
                No data available
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={250}>
                <PieChart>
                  <Pie
                    data={data.appointmentStatus}
                    cx="50%"
                    cy="50%"
                    labelLine={false}
                    label={({ name, percent }) => `${name} (${(percent * 100).toFixed(0)}%)`}
                    outerRadius={80}
                    dataKey="value"
                  >
                    {data.appointmentStatus.map((_, index) => (
                      <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip 
                    contentStyle={{ 
                      backgroundColor: 'hsl(var(--card))', 
                      border: '1px solid hsl(var(--border))',
                      borderRadius: '8px',
                    }} 
                  />
                </PieChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Notes per day (30d) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><FileText className="w-5 h-5" />Notes per day (last 30 days)</CardTitle>
        </CardHeader>
        <CardContent>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={data.notesPerDay}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
              <XAxis dataKey="date" stroke="hsl(var(--muted-foreground))" fontSize={10} interval={3} />
              <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
              <Tooltip contentStyle={{ backgroundColor: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '8px' }} />
              <Bar dataKey="count" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} name="Notes" />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Screening completion */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Activity className="w-5 h-5" />Screening completion (8 weeks)</CardTitle>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={data.screeningWeekly}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="week" stroke="hsl(var(--muted-foreground))" fontSize={11} />
                <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
                <Tooltip contentStyle={{ backgroundColor: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '8px' }} />
                <Legend />
                <Bar dataKey="phq9" stackId="a" fill="hsl(var(--primary))" name="PHQ-9" />
                <Bar dataKey="gad7" stackId="a" fill="hsl(var(--info))" name="GAD-7" />
                <Bar dataKey="sdoh" stackId="a" fill="hsl(var(--warning))" name="SDOH" />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Care gap burndown */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><TrendingDown className="w-5 h-5" />Care gap burndown (8 weeks)</CardTitle>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={data.gapBurndown}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="week" stroke="hsl(var(--muted-foreground))" fontSize={11} />
                <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
                <Tooltip contentStyle={{ backgroundColor: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '8px' }} />
                <Legend />
                <Bar dataKey="open" fill="hsl(var(--warning))" name="Opened" />
                <Bar dataKey="closed" fill="hsl(var(--success))" name="Closed" />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      {/* Claims funnel */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5" />
            Claims funnel (last 90 days)
            <span className={`ml-auto text-sm font-normal ${data.denialRate > 10 ? "text-destructive" : "text-muted-foreground"}`}>
              Denial rate: {data.denialRate.toFixed(1)}%
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.claimsFunnel.submitted === 0 ? (
            <div className="flex items-center justify-center h-40 text-muted-foreground">No claims in the last 90 days</div>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart
                layout="vertical"
                data={[
                  { name: "Submitted", value: data.claimsFunnel.submitted, fill: "hsl(var(--primary))" },
                  { name: "Paid", value: data.claimsFunnel.paid, fill: "hsl(var(--success))" },
                  { name: "Pending", value: data.claimsFunnel.pending, fill: "hsl(var(--warning))" },
                  { name: "Denied", value: data.claimsFunnel.denied, fill: "hsl(var(--destructive))" },
                ]}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis type="number" stroke="hsl(var(--muted-foreground))" fontSize={12} allowDecimals={false} />
                <YAxis type="category" dataKey="name" stroke="hsl(var(--muted-foreground))" fontSize={12} width={90} />
                <Tooltip contentStyle={{ backgroundColor: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '8px' }} />
                <Bar dataKey="value" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

