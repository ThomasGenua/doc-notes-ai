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
import { supabase } from "@/integrations/supabase/client";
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
    const startDate = startOfDay(subDays(new Date(), days)).toISOString();
    const endDate = endOfDay(new Date()).toISOString();

    // Fetch totals
    const [patientsRes, appointmentsRes, notesRes, prescriptionsRes] = await Promise.all([
      supabase.from('patients').select('*', { count: 'exact', head: true }).eq('physician_id', user.id),
      supabase.from('appointments').select('*', { count: 'exact', head: true }).eq('physician_id', user.id).gte('scheduled_at', startDate).lte('scheduled_at', endDate),
      supabase.from('patient_notes').select('*', { count: 'exact', head: true }).eq('physician_id', user.id).gte('created_at', startDate).lte('created_at', endDate),
      supabase.from('prescriptions').select('*', { count: 'exact', head: true }).eq('physician_id', user.id).gte('created_at', startDate).lte('created_at', endDate),
    ]);

    // Fetch appointments by type
    const { data: appointments } = await supabase
      .from('appointments')
      .select('appointment_type, status')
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

    // Fetch diagnoses
    const { data: notes } = await supabase
      .from('patient_notes')
      .select('diagnosis')
      .eq('physician_id', user.id)
      .gte('created_at', startDate)
      .lte('created_at', endDate)
      .not('diagnosis', 'is', null);

    const diagnosisCounts: Record<string, number> = {};
    notes?.forEach(note => {
      if (note.diagnosis) {
        diagnosisCounts[note.diagnosis] = (diagnosisCounts[note.diagnosis] || 0) + 1;
      }
    });

    // Fetch patients by month (last 6 months)
    const { data: patients } = await supabase
      .from('patients')
      .select('created_at')
      .eq('physician_id', user.id)
      .gte('created_at', subDays(new Date(), 180).toISOString())
      .order('created_at', { ascending: true });

    const monthCounts: Record<string, number> = {};
    patients?.forEach(patient => {
      const month = format(new Date(patient.created_at), 'MMM yyyy');
      monthCounts[month] = (monthCounts[month] || 0) + 1;
    });

    // Calculate additional metrics
    const noShowCount = statusCounts['no-show'] || 0;
    const completedCount = statusCounts['completed'] || 0;
    const totalAppts = appointments?.length || 0;
    const noShowRate = totalAppts > 0 ? (noShowCount / totalAppts) * 100 : 0;
    const completionRate = totalAppts > 0 ? (completedCount / totalAppts) * 100 : 0;
    const avgAppointmentsPerDay = days > 0 ? totalAppts / days : 0;
    
    // Estimate revenue (assuming $150 avg per appointment)
    const avgRevenuePerAppt = 150;
    const revenueEstimate = completedCount * avgRevenuePerAppt;

    setData({
      totalPatients: patientsRes.count || 0,
      totalAppointments: appointmentsRes.count || 0,
      totalNotes: notesRes.count || 0,
      totalPrescriptions: prescriptionsRes.count || 0,
      appointmentsByType: Object.entries(typeCounts).map(([name, value]) => ({ name, value })),
      patientsByMonth: Object.entries(monthCounts).map(([month, count]) => ({ month, count })),
      diagnosisCounts: Object.entries(diagnosisCounts)
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 5),
      appointmentStatus: Object.entries(statusCounts).map(([name, value]) => ({ name, value })),
      noShowRate,
      completionRate,
      avgAppointmentsPerDay,
      revenueEstimate,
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
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground flex items-center gap-2">
            <BarChart3 className="w-6 h-6" />
            Practice Analytics
          </h1>
          <p className="text-muted-foreground">Insights into your practice performance</p>
        </div>
        <Select value={dateRange} onValueChange={setDateRange}>
          <SelectTrigger className="w-[180px]">
            <SelectValue placeholder="Date range" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
            <SelectItem value="365">Last year</SelectItem>
          </SelectContent>
        </Select>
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
    </div>
  );
}
