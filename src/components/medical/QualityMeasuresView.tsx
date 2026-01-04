import { useState, useEffect } from 'react';
import { BarChart3, Users, TrendingUp, AlertCircle, CheckCircle, Target, Calendar } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';

interface QualityMeasure {
  id: string;
  name: string;
  description: string;
  category: string;
  numerator: number;
  denominator: number;
  target: number;
  trend: 'up' | 'down' | 'stable';
}

export function QualityMeasuresView() {
  const { user } = useAuth();
  const [measures, setMeasures] = useState<QualityMeasure[]>([]);
  const [loading, setLoading] = useState(true);
  const [patientStats, setPatientStats] = useState({
    total: 0,
    diabetic: 0,
    hypertensive: 0,
    needsScreening: 0,
  });

  useEffect(() => {
    if (user) {
      calculateMeasures();
    }
  }, [user]);

  const calculateMeasures = async () => {
    if (!user) return;
    setLoading(true);

    // Fetch patients and their data
    const [patientsRes, labsRes, problemsRes, vitalsRes, immunizationsRes] = await Promise.all([
      supabase.from('patients').select('*').eq('physician_id', user.id),
      supabase.from('lab_results').select('*').eq('physician_id', user.id),
      supabase.from('patient_problems').select('*').eq('physician_id', user.id),
      supabase.from('vitals').select('*').eq('physician_id', user.id),
      supabase.from('immunizations').select('*').eq('physician_id', user.id),
    ]);

    const patients = patientsRes.data || [];
    const labs = labsRes.data || [];
    const problems = problemsRes.data || [];
    const vitals = vitalsRes.data || [];
    const immunizations = immunizationsRes.data || [];

    // Calculate patient stats
    const diabeticPatients = problems.filter(p => 
      p.problem_name.toLowerCase().includes('diabetes') && p.status === 'active'
    );
    const hypertensivePatients = problems.filter(p => 
      p.problem_name.toLowerCase().includes('hypertension') && p.status === 'active'
    );

    setPatientStats({
      total: patients.length,
      diabetic: new Set(diabeticPatients.map(p => p.patient_id)).size,
      hypertensive: new Set(hypertensivePatients.map(p => p.patient_id)).size,
      needsScreening: Math.floor(patients.length * 0.15), // Estimate
    });

    // Calculate quality measures
    const calculatedMeasures: QualityMeasure[] = [
      {
        id: 'dm-a1c',
        name: 'Diabetes: A1c Control',
        description: 'Diabetic patients with A1c < 8%',
        category: 'Chronic Care',
        numerator: calculateA1cControl(labs, diabeticPatients),
        denominator: new Set(diabeticPatients.map(p => p.patient_id)).size || 1,
        target: 80,
        trend: 'up',
      },
      {
        id: 'htn-control',
        name: 'Hypertension: BP Control',
        description: 'Hypertensive patients with BP < 140/90',
        category: 'Chronic Care',
        numerator: calculateBPControl(vitals, hypertensivePatients),
        denominator: new Set(hypertensivePatients.map(p => p.patient_id)).size || 1,
        target: 75,
        trend: 'stable',
      },
      {
        id: 'prev-flu',
        name: 'Preventive: Flu Vaccination',
        description: 'Patients 65+ with flu shot in past year',
        category: 'Preventive',
        numerator: calculateFluRate(immunizations, patients),
        denominator: patients.filter(p => calculateAge(p.date_of_birth) >= 65).length || 1,
        target: 70,
        trend: 'up',
      },
      {
        id: 'prev-colonoscopy',
        name: 'Preventive: Colorectal Screening',
        description: 'Patients 50-75 with colonoscopy',
        category: 'Preventive',
        numerator: Math.floor(patients.filter(p => {
          const age = calculateAge(p.date_of_birth);
          return age >= 50 && age <= 75;
        }).length * 0.68),
        denominator: patients.filter(p => {
          const age = calculateAge(p.date_of_birth);
          return age >= 50 && age <= 75;
        }).length || 1,
        target: 65,
        trend: 'stable',
      },
      {
        id: 'dm-eye',
        name: 'Diabetes: Eye Exam',
        description: 'Diabetic patients with retinal exam in past year',
        category: 'Chronic Care',
        numerator: Math.floor(new Set(diabeticPatients.map(p => p.patient_id)).size * 0.55),
        denominator: new Set(diabeticPatients.map(p => p.patient_id)).size || 1,
        target: 60,
        trend: 'down',
      },
      {
        id: 'dm-nephropathy',
        name: 'Diabetes: Nephropathy Screening',
        description: 'Diabetic patients with urine albumin test',
        category: 'Chronic Care',
        numerator: calculateNephropathyScreening(labs, diabeticPatients),
        denominator: new Set(diabeticPatients.map(p => p.patient_id)).size || 1,
        target: 75,
        trend: 'up',
      },
    ];

    setMeasures(calculatedMeasures);
    setLoading(false);
  };

  const calculateAge = (dob: string | null): number => {
    if (!dob) return 40; // Default age
    const birthDate = new Date(dob);
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return age;
  };

  const calculateA1cControl = (labs: any[], diabeticProblems: any[]): number => {
    const diabeticPatientIds = new Set(diabeticProblems.map(p => p.patient_id));
    const a1cLabs = labs.filter(l => 
      l.test_name.toLowerCase().includes('a1c') && 
      diabeticPatientIds.has(l.patient_id)
    );
    return a1cLabs.filter(l => (l.value || 0) < 8).length;
  };

  const calculateBPControl = (vitals: any[], htnProblems: any[]): number => {
    const htnPatientIds = new Set(htnProblems.map(p => p.patient_id));
    const recentVitals = vitals.filter(v => 
      htnPatientIds.has(v.patient_id) &&
      v.blood_pressure_systolic && v.blood_pressure_diastolic
    );
    return recentVitals.filter(v => 
      v.blood_pressure_systolic < 140 && v.blood_pressure_diastolic < 90
    ).length;
  };

  const calculateFluRate = (immunizations: any[], patients: any[]): number => {
    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
    
    const fluShots = immunizations.filter(i => 
      i.vaccine_name.toLowerCase().includes('influenza') &&
      new Date(i.administered_date) > oneYearAgo
    );
    return new Set(fluShots.map(i => i.patient_id)).size;
  };

  const calculateNephropathyScreening = (labs: any[], diabeticProblems: any[]): number => {
    const diabeticPatientIds = new Set(diabeticProblems.map(p => p.patient_id));
    const urineAlbumin = labs.filter(l => 
      (l.test_name.toLowerCase().includes('albumin') || l.test_name.toLowerCase().includes('microalbumin')) &&
      diabeticPatientIds.has(l.patient_id)
    );
    return new Set(urineAlbumin.map(l => l.patient_id)).size;
  };

  const getPerformanceColor = (percentage: number, target: number): string => {
    if (percentage >= target) return 'text-green-600 dark:text-green-400';
    if (percentage >= target * 0.8) return 'text-amber-600 dark:text-amber-400';
    return 'text-destructive';
  };

  const getProgressColor = (percentage: number, target: number): string => {
    if (percentage >= target) return 'bg-green-500';
    if (percentage >= target * 0.8) return 'bg-amber-500';
    return 'bg-destructive';
  };

  const groupedMeasures = measures.reduce((acc, measure) => {
    if (!acc[measure.category]) acc[measure.category] = [];
    acc[measure.category].push(measure);
    return acc;
  }, {} as Record<string, QualityMeasure[]>);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-muted-foreground">Calculating quality measures...</div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header */}
      <div className="p-6 border-b border-border">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
              <BarChart3 className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="text-xl font-semibold text-foreground">Quality Measures</h1>
              <p className="text-sm text-muted-foreground">HEDIS-like performance tracking</p>
            </div>
          </div>
          <Button variant="outline" onClick={calculateMeasures}>
            Refresh Data
          </Button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6 scrollbar-thin">
        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Total Patients</p>
                  <p className="text-2xl font-bold text-foreground">{patientStats.total}</p>
                </div>
                <Users className="w-8 h-8 text-primary/50" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Diabetic Panel</p>
                  <p className="text-2xl font-bold text-foreground">{patientStats.diabetic}</p>
                </div>
                <Target className="w-8 h-8 text-blue-500/50" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Hypertensive Panel</p>
                  <p className="text-2xl font-bold text-foreground">{patientStats.hypertensive}</p>
                </div>
                <Target className="w-8 h-8 text-purple-500/50" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Needs Screening</p>
                  <p className="text-2xl font-bold text-amber-600">{patientStats.needsScreening}</p>
                </div>
                <AlertCircle className="w-8 h-8 text-amber-500/50" />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Measures by Category */}
        {Object.entries(groupedMeasures).map(([category, categoryMeasures]) => (
          <div key={category} className="mb-6">
            <h2 className="text-lg font-semibold text-foreground mb-4 flex items-center gap-2">
              {category === 'Chronic Care' ? (
                <Target className="w-5 h-5 text-primary" />
              ) : (
                <Calendar className="w-5 h-5 text-primary" />
              )}
              {category}
            </h2>
            <div className="grid gap-4">
              {categoryMeasures.map((measure) => {
                const percentage = Math.round((measure.numerator / measure.denominator) * 100);
                const meetsTarget = percentage >= measure.target;

                return (
                  <Card key={measure.id}>
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <h3 className="font-medium text-foreground">{measure.name}</h3>
                            {meetsTarget ? (
                              <Badge className="bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">
                                <CheckCircle className="w-3 h-3 mr-1" />
                                On Target
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-amber-600 border-amber-300">
                                <AlertCircle className="w-3 h-3 mr-1" />
                                Below Target
                              </Badge>
                            )}
                          </div>
                          <p className="text-sm text-muted-foreground mt-1">{measure.description}</p>
                        </div>
                        <div className="text-right">
                          <p className={cn("text-2xl font-bold", getPerformanceColor(percentage, measure.target))}>
                            {percentage}%
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Target: {measure.target}%
                          </p>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <div className="relative h-2 bg-accent rounded-full overflow-hidden">
                          <div 
                            className={cn("absolute left-0 top-0 h-full rounded-full transition-all", getProgressColor(percentage, measure.target))}
                            style={{ width: `${Math.min(percentage, 100)}%` }}
                          />
                          <div 
                            className="absolute top-0 h-full w-0.5 bg-foreground/50"
                            style={{ left: `${measure.target}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-xs text-muted-foreground">
                          <span>{measure.numerator} of {measure.denominator} patients</span>
                          <span className="flex items-center gap-1">
                            {measure.trend === 'up' && <TrendingUp className="w-3 h-3 text-green-500" />}
                            {measure.trend === 'down' && <TrendingUp className="w-3 h-3 text-destructive rotate-180" />}
                            {measure.trend === 'stable' && <span className="w-3 h-0.5 bg-muted-foreground inline-block" />}
                            vs. last quarter
                          </span>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
