import { useCallback, useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Plus, Search, Activity, Heart, Thermometer, Weight, Wind, Droplets, Download, Pencil } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Vitals } from "@/types/medical";
import { format } from "date-fns";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { exportVitalsToCSV } from "@/utils/exportUtils";
import { toast } from "sonner";
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { assessVitals, readingFromVitals, type VitalConcern } from '@/lib/vitalThresholds';

interface VitalsViewProps {
  onNewVitals: () => void;
  onCorrectVitals?: (vital: Vitals) => void;
}

export function VitalsView({ onNewVitals, onCorrectVitals }: VitalsViewProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const [vitals, setVitals] = useState<Vitals[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  // Keyed by the patient's id. Two patients can share a name; grouping trends
  // by name drew one line through both. A legacy reading with no patient falls
  // back to its name.
  const [selectedPatient, setSelectedPatient] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchVitals = useCallback(async () => {
    if (!user) return;
    const { data, error } = await supabase
      .from('vitals')
      .select('*')
      .eq('physician_id', user.id)
      .order('recorded_at', { ascending: false });

    if (error) {
      setLoadError(error.message || "Couldn't load vitals");
      setVitals([]);
      return;
    }
    setLoadError(null);
    if (data) {
      setVitals(data.map(v => ({
        id: v.id,
        patientId: v.patient_id || undefined,
        patientName: v.patient_name,
        bloodPressureSystolic: v.blood_pressure_systolic || undefined,
        bloodPressureDiastolic: v.blood_pressure_diastolic || undefined,
        heartRate: v.heart_rate || undefined,
        temperature: v.temperature ? Number(v.temperature) : undefined,
        weight: v.weight ? Number(v.weight) : undefined,
        height: v.height ? Number(v.height) : undefined,
        oxygenSaturation: v.oxygen_saturation || undefined,
        respiratoryRate: v.respiratory_rate || undefined,
        recordedAt: new Date(v.recorded_at),
        measurementSource: (v.measurement_source || 'manual') as Vitals['measurementSource'],
        criticalWarningAcknowledged: v.critical_warning_acknowledged,
        notes: v.notes || undefined,
        supersedesId: v.supersedes_id || undefined,
        correctionReason: v.correction_reason || undefined,
        createdAt: new Date(v.created_at),
        updatedAt: new Date(v.updated_at),
      })));
    }
  }, [user]);

  useEffect(() => {
    if (user) void fetchVitals();
  }, [fetchVitals, user]);

  const filteredVitals = vitals.filter(v =>
    v.patientName.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const patientKey = (v: Vitals) => v.patientId ?? `name:${v.patientName}`;

  // A reading that a later one corrects is kept, and shown as corrected, but it
  // is no longer a measurement to flag, chart or alert on.
  const correctedIds = new Set(vitals.map(v => v.supersedesId).filter((id): id is string => Boolean(id)));

  const patientVitals = selectedPatient
    ? vitals.filter(v => patientKey(v) === selectedPatient && !correctedIds.has(v.id)).reverse()
    : [];
  const selectedName = selectedPatient
    ? vitals.find(v => patientKey(v) === selectedPatient)?.patientName ?? ''
    : '';

  const chartData = patientVitals.map(v => ({
    date: format(v.recordedAt, 'MM/dd'),
    systolic: v.bloodPressureSystolic,
    diastolic: v.bloodPressureDiastolic,
    heartRate: v.heartRate,
    weight: v.weight,
    temp: v.temperature,
  }));

  // The same ranges the entry form and the dashboard alerts use.
  const getVitalConcerns = (vital: Vitals): VitalConcern[] =>
    correctedIds.has(vital.id) ? [] : assessVitals(readingFromVitals(vital)).concerns;

  const concernLabel = (c: VitalConcern) => {
    switch (`${c.key}:${c.direction}`) {
      case 'systolic:high': return ui('High systolic');
      case 'systolic:low': return ui('Low systolic');
      case 'diastolic:high': return ui('High diastolic');
      case 'diastolic:low': return ui('Low diastolic');
      case 'heartRate:high': return ui('High heart rate');
      case 'heartRate:low': return ui('Low heart rate');
      case 'temperature:high': return ui('Fever');
      case 'temperature:low': return ui('Low temperature');
      case 'oxygenSaturation:low': return ui('Low O2');
      case 'respiratoryRate:high': return ui('High respiratory rate');
      case 'respiratoryRate:low': return ui('Low respiratory rate');
      default: return c.key;
    }
  };

  return (
    <div className="flex-1 flex flex-col p-4 md:p-6 overflow-hidden min-h-0">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{ui("Vital Signs")}</h1>
          <p className="text-muted-foreground">{ui("Track and monitor patient vitals over time")}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" className="min-h-11" onClick={() => {
            if (vitals.length === 0) {
              toast.error(ui("No vitals to export"));
              return;
            }
            exportVitalsToCSV(vitals);
            toast.success(ui("Vitals exported to CSV"));
          }}>
            <Download className="w-4 h-4 mr-2" />
            {ui("Export")}
          </Button>
          <Button variant="medical" className="min-h-11" onClick={onNewVitals}>
            <Plus className="w-4 h-4 mr-2" />
            {ui("Record Vitals")}
          </Button>
        </div>
      </div>

      <div className="flex flex-col md:flex-row gap-6 flex-1 overflow-hidden min-h-0">
        {/* Left Panel - Vitals List */}
        <div className="w-full md:w-1/2 flex flex-col min-h-0">
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder={ui("Search by patient name...")}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10"
            />
          </div>

          <div className="flex-1 overflow-y-auto space-y-3">
            {filteredVitals.map((vital) => {
              const concerns = getVitalConcerns(vital);
              const issues = concerns.map(concernLabel);
              const critical = concerns.some(c => c.severity === 'critical');
              const corrected = correctedIds.has(vital.id);
              return (
                <Card 
                  key={vital.id}
                  className={`cursor-pointer transition-all hover:shadow-md ${
                    selectedPatient === patientKey(vital) ? 'ring-2 ring-primary' : ''
                  } ${corrected ? 'opacity-60' : ''}`}
                  onClick={() => setSelectedPatient(patientKey(vital))}
                >
                  <CardContent className="p-4">
                    <div className="flex justify-between items-start mb-3">
                      <div>
                        <h3 className="font-semibold text-foreground">{vital.patientName}</h3>
                        <p className="text-sm text-muted-foreground">
                          {vital.supersedesId
                            ? ui('{time} · {source} · correction', {
                                time: format(vital.recordedAt, 'MMM dd, yyyy h:mm a'),
                                source: vital.measurementSource ?? '',
                              })
                            : `${format(vital.recordedAt, 'MMM dd, yyyy h:mm a')} · ${vital.measurementSource ?? ''}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {corrected && (
                          <span className="px-2 py-1 text-xs font-medium rounded-full bg-muted text-muted-foreground">
                            {ui('Corrected by a later reading')}
                          </span>
                        )}
                        {issues.length > 0 && (
                          <span className={`px-2 py-1 text-xs font-medium rounded-full ${critical ? 'bg-destructive/10 text-destructive' : 'bg-warning/10 text-warning'}`}>
                            {vital.criticalWarningAcknowledged
                              ? ui('{issues} · verified', { issues: issues.join(', ') })
                              : issues.join(', ')}
                          </span>
                        )}
                        {onCorrectVitals && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={(event) => {
                              event.stopPropagation();
                              onCorrectVitals(vital);
                            }}
                          >
                            <Pencil className="w-3 h-3 mr-1" />
                            {ui("Correct")}
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-3 text-sm">
                      {vital.bloodPressureSystolic && (
                        <div className="flex items-center gap-2">
                          <Activity className="w-4 h-4 text-destructive" />
                          <span>{vital.bloodPressureSystolic}/{vital.bloodPressureDiastolic}</span>
                        </div>
                      )}
                      {vital.heartRate && (
                        <div className="flex items-center gap-2">
                          <Heart className="w-4 h-4 text-info" />
                          <span>{vital.heartRate} {ui("bpm")}</span>
                        </div>
                      )}
                      {vital.temperature && (
                        <div className="flex items-center gap-2">
                          <Thermometer className="w-4 h-4 text-warning" />
                          <span>{vital.temperature}°C</span>
                        </div>
                      )}
                      {vital.weight && (
                        <div className="flex items-center gap-2">
                          <Weight className="w-4 h-4 text-info" />
                          <span>{vital.weight} {ui("kg")}</span>
                        </div>
                      )}
                      {vital.oxygenSaturation && (
                        <div className="flex items-center gap-2">
                          <Droplets className="w-4 h-4 text-info" />
                          <span>{vital.oxygenSaturation}%</span>
                        </div>
                      )}
                      {vital.respiratoryRate && (
                        <div className="flex items-center gap-2">
                          <Wind className="w-4 h-4 text-success" />
                          <span>{vital.respiratoryRate}{ui("/min")}</span>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
            {loadError ? (
              <div className="text-center py-12 text-destructive">
                <Activity className="w-12 h-12 mx-auto mb-4 opacity-50" />
                <p>{ui("Couldn't load vitals")}</p>
                <p className="text-sm text-muted-foreground mt-1">{loadError}</p>
              </div>
            ) : filteredVitals.length === 0 && (
              <div className="text-center py-12 text-muted-foreground">
                <Activity className="w-12 h-12 mx-auto mb-4 opacity-50" />
                <p>{ui("No vitals recorded yet")}</p>
              </div>
            )}
          </div>
        </div>

        {/* Right Panel - Charts */}
        <div className="w-full md:w-1/2 flex flex-col min-h-0">
          {selectedPatient ? (
            <>
              <Card className="mb-4">
                <CardHeader className="pb-2">
                  <CardTitle className="text-lg">{ui("{patient} — Trends", { patient: selectedName })}</CardTitle>
                </CardHeader>
                <CardContent>
                  {chartData.length > 1 ? (
                    <div className="h-64">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={chartData}>
                          <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                          <XAxis dataKey="date" className="text-xs" />
                          <YAxis className="text-xs" />
                          <Tooltip 
                            contentStyle={{ 
                              backgroundColor: 'hsl(var(--card))', 
                              border: '1px solid hsl(var(--border))',
                              borderRadius: '8px'
                            }} 
                          />
                          <Legend />
                          <Line type="monotone" dataKey="systolic" stroke="hsl(var(--destructive))" name="Systolic" strokeWidth={2} />
                          <Line type="monotone" dataKey="diastolic" stroke="hsl(var(--primary))" name="Diastolic" strokeWidth={2} />
                          <Line type="monotone" dataKey="heartRate" stroke="#ec4899" name="Heart Rate" strokeWidth={2} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground text-center py-8">
                      {ui("Need more data points to show trends")}
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card className="flex-1">
                <CardHeader className="pb-2">
                  <CardTitle className="text-lg">{ui("Weight Trend")}</CardTitle>
                </CardHeader>
                <CardContent>
                  {chartData.some(d => d.weight) && chartData.length > 1 ? (
                    <div className="h-48">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={chartData}>
                          <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                          <XAxis dataKey="date" className="text-xs" />
                          <YAxis className="text-xs" domain={['dataMin - 2', 'dataMax + 2']} />
                          <Tooltip 
                            contentStyle={{ 
                              backgroundColor: 'hsl(var(--card))', 
                              border: '1px solid hsl(var(--border))',
                              borderRadius: '8px'
                            }} 
                          />
                          <Line type="monotone" dataKey="weight" stroke="hsl(var(--primary))" name="Weight (kg)" strokeWidth={2} dot={{ fill: 'hsl(var(--primary))' }} />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground text-center py-8">
                      {ui("No weight data available")}
                    </p>
                  )}
                </CardContent>
              </Card>
            </>
          ) : (
            <Card className="flex-1 flex items-center justify-center">
              <div className="text-center text-muted-foreground">
                <Activity className="w-16 h-16 mx-auto mb-4 opacity-30" />
                <p className="text-lg font-medium">{ui("Select a patient")}</p>
                <p className="text-sm">{ui("Click on a vital record to view trends")}</p>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
