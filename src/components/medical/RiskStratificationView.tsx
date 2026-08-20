import { useState, useEffect } from "react";
import { Activity, AlertTriangle, TrendingUp, Heart, Droplets, User as PersonStanding, RefreshCw, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Loader2 } from "lucide-react";

interface RiskScore {
  id: string;
  patientId?: string;
  patientName: string;
  scoreType: string;
  scoreValue: number;
  riskLevel: string;
  factors: string[];
  calculatedAt: Date;
}

interface Patient {
  id: string;
  firstName: string;
  lastName: string;
}

const riskTypeConfig: Record<string, { label: string; icon: typeof Heart; description: string }> = {
  ascvd: { label: 'ASCVD Risk', icon: Heart, description: '10-year cardiovascular risk' },
  ckd: { label: 'CKD Progression', icon: Droplets, description: 'Chronic kidney disease progression risk' },
  fall: { label: 'Fall Risk', icon: PersonStanding, description: 'Risk of falls in elderly patients' },
};

const riskLevelColors: Record<string, string> = {
  low: 'bg-success',
  borderline: 'bg-warning',
  moderate: 'bg-warning',
  intermediate: 'bg-warning',
  high: 'bg-destructive',
};

export function RiskStratificationView() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [riskScores, setRiskScores] = useState<RiskScore[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [calculating, setCalculating] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      fetchRiskScores();
      fetchPatients();
    }
  }, [user]);

  const fetchRiskScores = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('patient_risk_scores')
        .select('*')
        .eq('physician_id', user.id)
        .order('calculated_at', { ascending: false });

      if (error) throw error;

      setRiskScores(data?.map(r => ({
        id: r.id,
        patientId: r.patient_id || undefined,
        patientName: r.patient_name,
        scoreType: r.score_type,
        scoreValue: Number(r.score_value) || 0,
        riskLevel: r.risk_level,
        factors: (r.factors as string[]) || [],
        calculatedAt: new Date(r.calculated_at),
      })) || []);
    } catch (error) {
      console.error('Error fetching risk scores:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchPatients = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('patients')
      .select('id, first_name, last_name')
      .eq('physician_id', user.id);
    
    if (data) {
      setPatients(data.map(p => ({
        id: p.id,
        firstName: p.first_name,
        lastName: p.last_name,
      })));
    }
  };

  const calculateRiskForPatient = async (patientId: string, riskType: string) => {
    if (!user) return;
    
    const patient = patients.find(p => p.id === patientId);
    if (!patient) return;

    setCalculating(`${patientId}-${riskType}`);

    try {
      // Fetch patient data for calculation
      const { data: patientData } = await supabase
        .from('patients')
        .select('*')
        .eq('id', patientId)
        .single();

      const { data: vitalsData } = await supabase
        .from('vitals')
        .select('*')
        .eq('patient_id', patientId)
        .order('recorded_at', { ascending: false })
        .limit(1);

      const { data: labsData } = await supabase
        .from('lab_results')
        .select('*')
        .eq('patient_id', patientId)
        .order('test_date', { ascending: false })
        .limit(10);

      // Build params based on risk type
      let params: Record<string, any> = {};
      const vitals = vitalsData?.[0];
      const age = patientData?.date_of_birth 
        ? Math.floor((Date.now() - new Date(patientData.date_of_birth).getTime()) / (365.25 * 24 * 60 * 60 * 1000))
        : 50;

      if (riskType === 'ascvd') {
        const totalChol = labsData?.find(l => l.test_name.toLowerCase().includes('cholesterol'))?.value || 200;
        const hdl = labsData?.find(l => l.test_name.toLowerCase().includes('hdl'))?.value || 50;
        
        params = {
          age,
          gender: patientData?.gender || 'unknown',
          race: 'other',
          totalCholesterol: Number(totalChol),
          hdl: Number(hdl),
          systolicBP: vitals?.blood_pressure_systolic || 120,
          onBPMeds: patientData?.current_medications?.some((m: string) => 
            m.toLowerCase().includes('lisinopril') || 
            m.toLowerCase().includes('amlodipine') ||
            m.toLowerCase().includes('metoprolol')
          ) || false,
          diabetic: patientData?.medical_history?.some((h: string) => 
            h.toLowerCase().includes('diabetes')
          ) || false,
          smoker: patientData?.medical_history?.some((h: string) => 
            h.toLowerCase().includes('smoker') || h.toLowerCase().includes('smoking')
          ) || false,
        };
      } else if (riskType === 'ckd') {
        const egfr = labsData?.find(l => l.test_name.toLowerCase().includes('gfr'))?.value || 90;
        const proteinuria = labsData?.find(l => 
          l.test_name.toLowerCase().includes('albumin') || 
          l.test_name.toLowerCase().includes('protein')
        )?.value || 0;
        
        params = {
          eGFR: Number(egfr),
          proteinuria: Number(proteinuria),
          age,
          diabetic: patientData?.medical_history?.some((h: string) => 
            h.toLowerCase().includes('diabetes')
          ) || false,
          hypertensive: patientData?.medical_history?.some((h: string) => 
            h.toLowerCase().includes('hypertension')
          ) || false,
        };
      } else if (riskType === 'fall') {
        params = {
          age,
          previousFalls: 0,
          mobilityIssues: patientData?.medical_history?.some((h: string) => 
            h.toLowerCase().includes('mobility') || h.toLowerCase().includes('arthritis')
          ) || false,
          medications: patientData?.current_medications?.length || 0,
          cognitiveImpairment: patientData?.medical_history?.some((h: string) => 
            h.toLowerCase().includes('dementia') || h.toLowerCase().includes('cognitive')
          ) || false,
          visionProblems: patientData?.medical_history?.some((h: string) => 
            h.toLowerCase().includes('vision') || h.toLowerCase().includes('macular')
          ) || false,
        };
      }

      // Call edge function
      const { data: result, error } = await supabase.functions.invoke('risk-calculator', {
        body: { riskType, params },
      });

      if (error) throw error;

      // Save to database
      const { error: insertError } = await supabase
        .from('patient_risk_scores')
        .insert({
          patient_id: patientId,
          patient_name: `${patient.firstName} ${patient.lastName}`,
          physician_id: user.id,
          score_type: riskType,
          score_value: result.score,
          risk_level: result.riskLevel,
          factors: result.factors || [],
        });

      if (insertError) throw insertError;

      toast({
        title: 'Risk Calculated',
        description: `${riskTypeConfig[riskType]?.label} score: ${result.score}% (${result.riskLevel})`,
      });

      fetchRiskScores();
    } catch (error) {
      console.error('Error calculating risk:', error);
      toast({
        title: 'Calculation Failed',
        description: 'Could not calculate risk score.',
        variant: 'destructive',
      });
    } finally {
      setCalculating(null);
    }
  };

  const deleteRiskScore = async (id: string) => {
    // The try/catch here caught nothing: the client returns { error } rather
    // than throwing, so a refused delete fell straight through to removing the
    // row from the screen and reporting success.
    const { error } = await supabase.from('patient_risk_scores').delete().eq('id', id);
    if (error) {
      toast({ title: 'Could not delete this risk score', description: error.message, variant: 'destructive' });
      return;
    }
    setRiskScores(prev => prev.filter(r => r.id !== id));
    toast({ title: 'Risk score deleted' });
  };

  // Group scores by patient
  const scoresByPatient = riskScores.reduce((acc, score) => {
    const key = score.patientName;
    if (!acc[key]) acc[key] = [];
    acc[key].push(score);
    return acc;
  }, {} as Record<string, RiskScore[]>);

  // High-risk patients
  const highRiskPatients = riskScores.filter(s => s.riskLevel === 'high');

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <div className="p-6 border-b border-border">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
              <Activity className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="text-xl font-semibold">Risk Stratification</h1>
              <p className="text-sm text-muted-foreground">
                Track and monitor patient risk scores
              </p>
            </div>
          </div>
          <Button variant="outline" onClick={fetchRiskScores}>
            <RefreshCw className="w-4 h-4 mr-2" />
            Refresh
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* High Risk Alert */}
        {highRiskPatients.length > 0 && (
          <Card className="border-destructive bg-destructive dark:bg-destructive/10 dark:border-destructive">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-destructive">
                <AlertTriangle className="w-5 h-5" />
                High-Risk Patients ({highRiskPatients.length})
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-2">
                {highRiskPatients.map(score => (
                  <div key={score.id} className="flex items-center justify-between p-3 bg-card dark:bg-background rounded-lg">
                    <div>
                      <span className="font-medium">{score.patientName}</span>
                      <span className="text-sm text-muted-foreground ml-2">
                        {riskTypeConfig[score.scoreType]?.label}: {score.scoreValue}%
                      </span>
                    </div>
                    <Badge variant="destructive">{score.riskLevel}</Badge>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Risk Calculator Quick Actions */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5" />
              Calculate Risk Scores
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {patients.slice(0, 6).map(patient => (
                <div key={patient.id} className="p-4 border border-border rounded-lg">
                  <p className="font-medium mb-3">{patient.firstName} {patient.lastName}</p>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(riskTypeConfig).map(([type, config]) => {
                      const Icon = config.icon;
                      const isCalculating = calculating === `${patient.id}-${type}`;
                      return (
                        <Button
                          key={type}
                          variant="outline"
                          size="sm"
                          onClick={() => calculateRiskForPatient(patient.id, type)}
                          disabled={!!calculating}
                        >
                          {isCalculating ? (
                            <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                          ) : (
                            <Icon className="w-3 h-3 mr-1" />
                          )}
                          {config.label}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* All Risk Scores by Patient */}
        <div className="space-y-4">
          <h2 className="text-lg font-medium">Risk Score History</h2>
          
          {Object.keys(scoresByPatient).length === 0 ? (
            <Card className="p-8 text-center text-muted-foreground">
              <Activity className="w-12 h-12 mx-auto mb-4 opacity-50" />
              <p>No risk scores calculated yet.</p>
              <p className="text-sm">Select a patient above to calculate risk scores.</p>
            </Card>
          ) : (
            Object.entries(scoresByPatient).map(([patientName, scores]) => (
              <Card key={patientName}>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{patientName}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {scores.map(score => {
                      const config = riskTypeConfig[score.scoreType];
                      const Icon = config?.icon || Activity;
                      return (
                        <div key={score.id} className="flex items-start gap-4 p-4 bg-muted/50 rounded-lg">
                          <div className="w-10 h-10 rounded-lg bg-background flex items-center justify-center">
                            <Icon className="w-5 h-5" />
                          </div>
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-2">
                              <span className="font-medium">{config?.label || score.scoreType}</span>
                              <Badge className={`${riskLevelColors[score.riskLevel]} text-primary-foreground`}>
                                {score.riskLevel}
                              </Badge>
                            </div>
                            <div className="flex items-center gap-3 mb-2">
                              <Progress 
                                value={score.scoreValue} 
                                className="flex-1 h-2"
                              />
                              <span className="text-sm font-medium w-12">{score.scoreValue}%</span>
                            </div>
                            {score.factors.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-2">
                                {score.factors.map((factor, i) => (
                                  <Badge key={i} variant="outline" className="text-xs">
                                    {factor}
                                  </Badge>
                                ))}
                              </div>
                            )}
                            <p className="text-xs text-muted-foreground mt-2">
                              Calculated: {score.calculatedAt.toLocaleString()}
                            </p>
                          </div>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => deleteRiskScore(score.id)}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
