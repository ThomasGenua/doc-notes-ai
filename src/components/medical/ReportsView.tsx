import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TableSkeleton } from "@/components/TableSkeleton";
import { 
  BarChart3, 
  FileText, 
  Users, 
  Calendar,
  TrendingUp,
  DollarSign,
  Activity,
  Printer
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { supabase } from "@/integrations/supabase/client";
import { printContent } from '@/utils/printUtils';
import { escapeHtml } from '@/lib/htmlEscape';
import { format, subMonths, startOfMonth, endOfMonth } from "date-fns";
import { toast } from "sonner";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, LineChart, Line } from "recharts";

interface ReportData {
  patientCount: number;
  appointmentCount: number;
  prescriptionCount: number;
  labCount: number;
  monthlyAppointments: { month: string; count: number }[];
  appointmentsByType: { name: string; value: number }[];
  topDiagnoses: { name: string; count: number }[];
}

export function ReportsView() {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [reportPeriod, setReportPeriod] = useState('3');
  const [reportData, setReportData] = useState<ReportData>({
    patientCount: 0,
    appointmentCount: 0,
    prescriptionCount: 0,
    labCount: 0,
    monthlyAppointments: [],
    appointmentsByType: [],
    topDiagnoses: [],
  });

  useEffect(() => {
    if (user) {
      fetchReportData();
    }
  }, [user, reportPeriod]);

  const fetchReportData = async () => {
    if (!user) return;
    setLoading(true);

    try {
      const months = parseInt(reportPeriod);
      const startDate = startOfMonth(subMonths(new Date(), months - 1));
      
      // Fetch patient count
      const { count: patientCount } = await supabase
        .from('patients')
        .select('*', { count: 'exact', head: true })
        .eq('physician_id', user.id);

      // Fetch appointment count
      const { data: appointments } = await supabase
        .from('appointments')
        .select('appointment_type, scheduled_at, status')
        .eq('physician_id', user.id)
        .gte('scheduled_at', startDate.toISOString());

      // Fetch prescription count
      const { count: prescriptionCount } = await supabase
        .from('prescriptions')
        .select('*', { count: 'exact', head: true })
        .eq('physician_id', user.id)
        .gte('created_at', startDate.toISOString());

      // Fetch lab count
      const { count: labCount } = await supabase
        .from('lab_results')
        .select('*', { count: 'exact', head: true })
        .eq('physician_id', user.id)
        .gte('test_date', startDate.toISOString());

      // Fetch diagnoses from notes
      const { data: notes } = await supabase
        .from('patient_notes')
        .select('diagnosis')
        .eq('physician_id', user.id)
        .not('diagnosis', 'is', null)
        .gte('created_at', startDate.toISOString());

      // Process monthly appointments
      const monthlyData: { [key: string]: number } = {};
      const typeData: { [key: string]: number } = {};
      
      appointments?.forEach(apt => {
        const month = format(new Date(apt.scheduled_at), 'MMM yyyy');
        monthlyData[month] = (monthlyData[month] || 0) + 1;
        
        const type = apt.appointment_type || 'other';
        typeData[type] = (typeData[type] || 0) + 1;
      });

      // Process diagnoses
      const diagnosisCounts: { [key: string]: number } = {};
      notes?.forEach(note => {
        if (note.diagnosis) {
          const diagnosis = note.diagnosis.substring(0, 50);
          diagnosisCounts[diagnosis] = (diagnosisCounts[diagnosis] || 0) + 1;
        }
      });

      setReportData({
        patientCount: patientCount || 0,
        appointmentCount: appointments?.length || 0,
        prescriptionCount: prescriptionCount || 0,
        labCount: labCount || 0,
        monthlyAppointments: Object.entries(monthlyData).map(([month, count]) => ({ month, count })),
        appointmentsByType: Object.entries(typeData).map(([name, value]) => ({ name, value })),
        topDiagnoses: Object.entries(diagnosisCounts)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
          .map(([name, count]) => ({ name, count })),
      });
    } catch (error) {
      console.error('Error fetching report data:', error);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Renders the report through the browser's print dialog, which is also how
   * it becomes a PDF.
   *
   * This used to raise "Report generated! Download starting..." and do
   * nothing, so a clinician waiting on a file waited indefinitely. The same
   * print utility already backs the note and lab exports; there was no reason
   * for this one to be a promise instead of an export.
   */
  const generatePDF = () => {
    const months = reportData.monthlyAppointments;
    const rows = (pairs: Array<[string, string | number]>) =>
      pairs.map(([label, value]) => `<tr><td>${label}</td><td>${value}</td></tr>`).join('');

    const body = `
      <p><strong>Period:</strong> Last ${reportPeriod} month(s)</p>
      <p><strong>Generated:</strong> ${new Date().toLocaleString()}</p>

      <h3>Totals</h3>
      <table><tbody>${rows([
        ['Patients', reportData.patientCount],
        ['Appointments', reportData.appointmentCount],
        ['Prescriptions', reportData.prescriptionCount],
        ['Lab orders', reportData.labCount],
      ])}</tbody></table>

      <h3>Appointments by month</h3>
      ${months.length
        ? `<table><thead><tr><th>Month</th><th>Count</th></tr></thead><tbody>${
            months.map(m => `<tr><td>${m.month}</td><td>${m.count}</td></tr>`).join('')
          }</tbody></table>`
        : '<p>No appointments in this period.</p>'}

      <h3>Appointments by type</h3>
      ${reportData.appointmentsByType.length
        ? `<table><thead><tr><th>Type</th><th>Count</th></tr></thead><tbody>${
            reportData.appointmentsByType.map(t => `<tr><td>${escapeHtml(t.name)}</td><td>${t.value}</td></tr>`).join('')
          }</tbody></table>`
        : '<p>No appointment types recorded in this period.</p>'}

      <h3>Top diagnoses</h3>
      ${reportData.topDiagnoses.length
        ? `<table><thead><tr><th>Diagnosis</th><th>Count</th></tr></thead><tbody>${
            reportData.topDiagnoses.map(d => `<tr><td>${escapeHtml(d.name)}</td><td>${d.count}</td></tr>`).join('')
          }</tbody></table>`
        : '<p>No diagnoses recorded in this period.</p>'}
    `;

    printContent('Practice Report', body);
  };

  const COLORS = ['hsl(var(--primary))', 'hsl(var(--secondary))', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6'];

  return (
    <div className="flex-1 p-4 sm:p-6 space-y-6 overflow-auto">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-primary" />
            {ui('Reports')}
          </h1>
          <p className="text-muted-foreground mt-1">
            {ui('Practice analytics and performance reports')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={reportPeriod} onValueChange={setReportPeriod}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1">{ui('Last Month')}</SelectItem>
              <SelectItem value="3">{ui('Last 3 Months')}</SelectItem>
              <SelectItem value="6">{ui('Last 6 Months')}</SelectItem>
              <SelectItem value="12">{ui('Last Year')}</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={generatePDF}>
            <Printer className="w-4 h-4 mr-2" />
            {ui('Print / Save as PDF')}
          </Button>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <Users className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-2xl font-bold">{reportData.patientCount}</p>
                <p className="text-sm text-muted-foreground">{ui('Total Patients')}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-info/10 flex items-center justify-center">
                <Calendar className="w-5 h-5 text-info" />
              </div>
              <div>
                <p className="text-2xl font-bold">{reportData.appointmentCount}</p>
                <p className="text-sm text-muted-foreground">{ui('Appointments')}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-success/10 flex items-center justify-center">
                <FileText className="w-5 h-5 text-success" />
              </div>
              <div>
                <p className="text-2xl font-bold">{reportData.prescriptionCount}</p>
                <p className="text-sm text-muted-foreground">{ui('Prescriptions')}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-info/10 flex items-center justify-center">
                <Activity className="w-5 h-5 text-info" />
              </div>
              <div>
                <p className="text-2xl font-bold">{reportData.labCount}</p>
                <p className="text-sm text-muted-foreground">{ui('Lab Results')}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Monthly Appointments */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5" />
              {ui('Monthly Appointments')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <TableSkeleton rows={4} />
            ) : reportData.monthlyAppointments.length === 0 ? (
              <p className="text-center py-8 text-muted-foreground">{ui('No data available')}</p>
            ) : (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={reportData.monthlyAppointments}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="month" />
                  <YAxis />
                  <Tooltip />
                  <Bar dataKey="count" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        {/* Appointments by Type */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="w-5 h-5" />
              {ui('Appointments by Type')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <TableSkeleton rows={4} />
            ) : reportData.appointmentsByType.length === 0 ? (
              <p className="text-center py-8 text-muted-foreground">{ui('No data available')}</p>
            ) : (
              <div className="flex items-center">
                <ResponsiveContainer width="60%" height={300}>
                  <PieChart>
                    <Pie
                      data={reportData.appointmentsByType}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={100}
                      dataKey="value"
                      label
                    >
                      {reportData.appointmentsByType.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <div className="flex-1 space-y-2">
                  {reportData.appointmentsByType.map((type, index) => (
                    <div key={type.name} className="flex items-center gap-2">
                      <div 
                        className="w-3 h-3 rounded-full" 
                        style={{ backgroundColor: COLORS[index % COLORS.length] }}
                      />
                      <span className="text-sm capitalize">{type.name.replace('-', ' ')}</span>
                      <Badge variant="secondary">{type.value}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top Diagnoses */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="w-5 h-5" />
            {ui('Top Diagnoses')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <TableSkeleton rows={4} />
          ) : reportData.topDiagnoses.length === 0 ? (
            <p className="text-center py-8 text-muted-foreground">{ui('No diagnosis data available')}</p>
          ) : (
            <div className="space-y-3">
              {reportData.topDiagnoses.map((diagnosis, index) => (
                <div key={diagnosis.name} className="flex items-center gap-4">
                  <span className="text-muted-foreground w-6">{index + 1}.</span>
                  <div className="flex-1">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-medium truncate">{diagnosis.name}</span>
                      <Badge variant="secondary">{diagnosis.count}</Badge>
                    </div>
                    <div className="h-2 bg-muted rounded-full overflow-hidden">
                      <div 
                        className="h-full bg-primary rounded-full transition-all"
                        style={{ 
                          width: `${(diagnosis.count / reportData.topDiagnoses[0].count) * 100}%` 
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Quick Reports */}
      <Card>
        <CardHeader>
          <CardTitle>{ui('Quick Reports')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Button variant="outline" className="h-20 flex-col gap-2" onClick={generatePDF}>
              <Users className="w-6 h-6" />
              <span>{ui('Patient Panel Report')}</span>
            </Button>
            <Button variant="outline" className="h-20 flex-col gap-2" onClick={generatePDF}>
              <DollarSign className="w-6 h-6" />
              <span>{ui('Financial Summary')}</span>
            </Button>
            <Button variant="outline" className="h-20 flex-col gap-2" onClick={generatePDF}>
              <Activity className="w-6 h-6" />
              <span>{ui('Quality Measures')}</span>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
