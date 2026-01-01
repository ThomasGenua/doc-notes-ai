import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Calculator, Heart, Activity, Brain, Droplets, Scale } from "lucide-react";

interface CalculatorResult {
  value: string | number;
  interpretation: string;
  color: string;
}

export function CalculatorsView() {
  const [activeCalculator, setActiveCalculator] = useState('bmi');

  // BMI Calculator
  const [bmiInputs, setBmiInputs] = useState({ weight: '', height: '', unit: 'metric' });
  const [bmiResult, setBmiResult] = useState<CalculatorResult | null>(null);

  const calculateBMI = () => {
    const weight = parseFloat(bmiInputs.weight);
    const height = parseFloat(bmiInputs.height);
    if (!weight || !height) return;

    let bmi: number;
    if (bmiInputs.unit === 'metric') {
      bmi = weight / ((height / 100) ** 2);
    } else {
      bmi = (weight / (height ** 2)) * 703;
    }

    let interpretation: string;
    let color: string;
    if (bmi < 18.5) {
      interpretation = 'Underweight';
      color = 'text-blue-600';
    } else if (bmi < 25) {
      interpretation = 'Normal weight';
      color = 'text-green-600';
    } else if (bmi < 30) {
      interpretation = 'Overweight';
      color = 'text-amber-600';
    } else {
      interpretation = 'Obese';
      color = 'text-red-600';
    }

    setBmiResult({ value: bmi.toFixed(1), interpretation, color });
  };

  // eGFR Calculator (CKD-EPI)
  const [egfrInputs, setEgfrInputs] = useState({ creatinine: '', age: '', sex: 'male' });
  const [egfrResult, setEgfrResult] = useState<CalculatorResult | null>(null);

  const calculateEGFR = () => {
    const cr = parseFloat(egfrInputs.creatinine);
    const age = parseInt(egfrInputs.age);
    if (!cr || !age) return;

    const isFemale = egfrInputs.sex === 'female';
    const kappa = isFemale ? 0.7 : 0.9;
    const alpha = isFemale ? -0.329 : -0.411;
    const sexMultiplier = isFemale ? 1.018 : 1;

    const minCrK = Math.min(cr / kappa, 1);
    const maxCrK = Math.max(cr / kappa, 1);
    
    const egfr = 141 * Math.pow(minCrK, alpha) * Math.pow(maxCrK, -1.209) * Math.pow(0.993, age) * sexMultiplier;

    let interpretation: string;
    let color: string;
    if (egfr >= 90) {
      interpretation = 'G1: Normal or high';
      color = 'text-green-600';
    } else if (egfr >= 60) {
      interpretation = 'G2: Mildly decreased';
      color = 'text-yellow-600';
    } else if (egfr >= 45) {
      interpretation = 'G3a: Mild-moderate decrease';
      color = 'text-orange-600';
    } else if (egfr >= 30) {
      interpretation = 'G3b: Moderate-severe decrease';
      color = 'text-orange-700';
    } else if (egfr >= 15) {
      interpretation = 'G4: Severely decreased';
      color = 'text-red-600';
    } else {
      interpretation = 'G5: Kidney failure';
      color = 'text-red-700';
    }

    setEgfrResult({ value: Math.round(egfr), interpretation, color });
  };

  // CHA₂DS₂-VASc Score
  const [chadsInputs, setChadsInputs] = useState({
    chf: false, hypertension: false, age75: false, diabetes: false,
    stroke: false, vascular: false, age65: false, female: false
  });
  const [chadsResult, setChadsResult] = useState<CalculatorResult | null>(null);

  const calculateCHADS = () => {
    let score = 0;
    if (chadsInputs.chf) score += 1;
    if (chadsInputs.hypertension) score += 1;
    if (chadsInputs.age75) score += 2;
    if (chadsInputs.diabetes) score += 1;
    if (chadsInputs.stroke) score += 2;
    if (chadsInputs.vascular) score += 1;
    if (chadsInputs.age65 && !chadsInputs.age75) score += 1;
    if (chadsInputs.female) score += 1;

    let interpretation: string;
    let color: string;
    if (score === 0) {
      interpretation = 'Low risk - anticoagulation optional';
      color = 'text-green-600';
    } else if (score === 1) {
      interpretation = 'Moderate risk - consider anticoagulation';
      color = 'text-amber-600';
    } else {
      interpretation = 'High risk - anticoagulation recommended';
      color = 'text-red-600';
    }

    setChadsResult({ value: score, interpretation, color });
  };

  // Wells Score for DVT
  const [wellsInputs, setWellsInputs] = useState({
    cancer: false, paralysis: false, bedridden: false, tenderness: false,
    swelling: false, calf: false, edema: false, collateral: false, alternative: false
  });
  const [wellsResult, setWellsResult] = useState<CalculatorResult | null>(null);

  const calculateWells = () => {
    let score = 0;
    if (wellsInputs.cancer) score += 1;
    if (wellsInputs.paralysis) score += 1;
    if (wellsInputs.bedridden) score += 1;
    if (wellsInputs.tenderness) score += 1;
    if (wellsInputs.swelling) score += 1;
    if (wellsInputs.calf) score += 1;
    if (wellsInputs.edema) score += 1;
    if (wellsInputs.collateral) score += 1;
    if (wellsInputs.alternative) score -= 2;

    let interpretation: string;
    let color: string;
    if (score <= 0) {
      interpretation = 'Low probability (~5%)';
      color = 'text-green-600';
    } else if (score <= 2) {
      interpretation = 'Moderate probability (~17%)';
      color = 'text-amber-600';
    } else {
      interpretation = 'High probability (~53%)';
      color = 'text-red-600';
    }

    setWellsResult({ value: score, interpretation, color });
  };

  // Corrected QTc
  const [qtcInputs, setQtcInputs] = useState({ qt: '', hr: '', formula: 'bazett' });
  const [qtcResult, setQtcResult] = useState<CalculatorResult | null>(null);

  const calculateQTc = () => {
    const qt = parseFloat(qtcInputs.qt);
    const hr = parseFloat(qtcInputs.hr);
    if (!qt || !hr) return;

    const rr = 60 / hr;
    let qtc: number;

    if (qtcInputs.formula === 'bazett') {
      qtc = qt / Math.sqrt(rr);
    } else {
      qtc = qt / Math.pow(rr, 1/3);
    }

    let interpretation: string;
    let color: string;
    if (qtc < 450) {
      interpretation = 'Normal';
      color = 'text-green-600';
    } else if (qtc < 470) {
      interpretation = 'Borderline';
      color = 'text-amber-600';
    } else {
      interpretation = 'Prolonged - risk of torsades';
      color = 'text-red-600';
    }

    setQtcResult({ value: Math.round(qtc), interpretation, color });
  };

  const calculators = [
    { id: 'bmi', name: 'BMI', icon: Scale, description: 'Body Mass Index' },
    { id: 'egfr', name: 'eGFR', icon: Droplets, description: 'CKD-EPI equation' },
    { id: 'chads', name: 'CHA₂DS₂-VASc', icon: Heart, description: 'Stroke risk in AFib' },
    { id: 'wells', name: 'Wells Score', icon: Activity, description: 'DVT probability' },
    { id: 'qtc', name: 'QTc', icon: Brain, description: 'Corrected QT interval' },
  ];

  const CheckboxItem = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) => (
    <label className="flex items-center gap-3 p-3 rounded-lg border border-border cursor-pointer hover:bg-muted/50 transition-colors">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-4 h-4 rounded border-border text-primary focus:ring-primary"
      />
      <span className="text-sm">{label}</span>
    </label>
  );

  return (
    <div className="flex-1 overflow-auto p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-foreground">Clinical Calculators</h1>
        <p className="text-muted-foreground">Evidence-based clinical decision tools</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Calculator Selection */}
        <div className="space-y-2">
          {calculators.map((calc) => (
            <button
              key={calc.id}
              onClick={() => setActiveCalculator(calc.id)}
              className={`w-full flex items-center gap-3 p-4 rounded-lg text-left transition-all ${
                activeCalculator === calc.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-card border border-border hover:bg-muted'
              }`}
            >
              <calc.icon className="w-5 h-5" />
              <div>
                <p className="font-medium">{calc.name}</p>
                <p className={`text-xs ${activeCalculator === calc.id ? 'text-primary-foreground/70' : 'text-muted-foreground'}`}>
                  {calc.description}
                </p>
              </div>
            </button>
          ))}
        </div>

        {/* Calculator Panel */}
        <div className="lg:col-span-3">
          {activeCalculator === 'bmi' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Scale className="w-5 h-5" />
                  Body Mass Index (BMI)
                </CardTitle>
                <CardDescription>Calculate BMI from weight and height</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Unit System</Label>
                    <Select value={bmiInputs.unit} onValueChange={(v) => setBmiInputs({ ...bmiInputs, unit: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="metric">Metric (kg, cm)</SelectItem>
                        <SelectItem value="imperial">Imperial (lb, in)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Weight ({bmiInputs.unit === 'metric' ? 'kg' : 'lb'})</Label>
                    <Input
                      type="number"
                      value={bmiInputs.weight}
                      onChange={(e) => setBmiInputs({ ...bmiInputs, weight: e.target.value })}
                      placeholder={bmiInputs.unit === 'metric' ? '70' : '154'}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Height ({bmiInputs.unit === 'metric' ? 'cm' : 'in'})</Label>
                    <Input
                      type="number"
                      value={bmiInputs.height}
                      onChange={(e) => setBmiInputs({ ...bmiInputs, height: e.target.value })}
                      placeholder={bmiInputs.unit === 'metric' ? '175' : '69'}
                    />
                  </div>
                </div>
                <Button onClick={calculateBMI} className="w-full">
                  <Calculator className="w-4 h-4 mr-2" />
                  Calculate BMI
                </Button>
                {bmiResult && (
                  <div className="p-4 rounded-lg bg-muted">
                    <p className="text-sm text-muted-foreground">Result</p>
                    <p className={`text-3xl font-bold ${bmiResult.color}`}>{bmiResult.value}</p>
                    <p className={`font-medium ${bmiResult.color}`}>{bmiResult.interpretation}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {activeCalculator === 'egfr' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Droplets className="w-5 h-5" />
                  eGFR (CKD-EPI 2021)
                </CardTitle>
                <CardDescription>Estimated glomerular filtration rate</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label>Creatinine (mg/dL)</Label>
                    <Input
                      type="number"
                      step="0.1"
                      value={egfrInputs.creatinine}
                      onChange={(e) => setEgfrInputs({ ...egfrInputs, creatinine: e.target.value })}
                      placeholder="1.0"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Age</Label>
                    <Input
                      type="number"
                      value={egfrInputs.age}
                      onChange={(e) => setEgfrInputs({ ...egfrInputs, age: e.target.value })}
                      placeholder="65"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Sex</Label>
                    <Select value={egfrInputs.sex} onValueChange={(v) => setEgfrInputs({ ...egfrInputs, sex: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="male">Male</SelectItem>
                        <SelectItem value="female">Female</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <Button onClick={calculateEGFR} className="w-full">
                  <Calculator className="w-4 h-4 mr-2" />
                  Calculate eGFR
                </Button>
                {egfrResult && (
                  <div className="p-4 rounded-lg bg-muted">
                    <p className="text-sm text-muted-foreground">Result</p>
                    <p className={`text-3xl font-bold ${egfrResult.color}`}>{egfrResult.value} mL/min/1.73m²</p>
                    <p className={`font-medium ${egfrResult.color}`}>{egfrResult.interpretation}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {activeCalculator === 'chads' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Heart className="w-5 h-5" />
                  CHA₂DS₂-VASc Score
                </CardTitle>
                <CardDescription>Stroke risk in atrial fibrillation</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <CheckboxItem label="CHF / LV dysfunction (+1)" checked={chadsInputs.chf} onChange={(c) => setChadsInputs({ ...chadsInputs, chf: c })} />
                  <CheckboxItem label="Hypertension (+1)" checked={chadsInputs.hypertension} onChange={(c) => setChadsInputs({ ...chadsInputs, hypertension: c })} />
                  <CheckboxItem label="Age ≥75 years (+2)" checked={chadsInputs.age75} onChange={(c) => setChadsInputs({ ...chadsInputs, age75: c })} />
                  <CheckboxItem label="Diabetes mellitus (+1)" checked={chadsInputs.diabetes} onChange={(c) => setChadsInputs({ ...chadsInputs, diabetes: c })} />
                  <CheckboxItem label="Stroke/TIA/TE (+2)" checked={chadsInputs.stroke} onChange={(c) => setChadsInputs({ ...chadsInputs, stroke: c })} />
                  <CheckboxItem label="Vascular disease (+1)" checked={chadsInputs.vascular} onChange={(c) => setChadsInputs({ ...chadsInputs, vascular: c })} />
                  <CheckboxItem label="Age 65-74 years (+1)" checked={chadsInputs.age65} onChange={(c) => setChadsInputs({ ...chadsInputs, age65: c })} />
                  <CheckboxItem label="Female sex (+1)" checked={chadsInputs.female} onChange={(c) => setChadsInputs({ ...chadsInputs, female: c })} />
                </div>
                <Button onClick={calculateCHADS} className="w-full">
                  <Calculator className="w-4 h-4 mr-2" />
                  Calculate Score
                </Button>
                {chadsResult && (
                  <div className="p-4 rounded-lg bg-muted">
                    <p className="text-sm text-muted-foreground">Score</p>
                    <p className={`text-3xl font-bold ${chadsResult.color}`}>{chadsResult.value}</p>
                    <p className={`font-medium ${chadsResult.color}`}>{chadsResult.interpretation}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {activeCalculator === 'wells' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="w-5 h-5" />
                  Wells Score for DVT
                </CardTitle>
                <CardDescription>Deep vein thrombosis probability</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 gap-3">
                  <CheckboxItem label="Active cancer (treatment within 6 months) (+1)" checked={wellsInputs.cancer} onChange={(c) => setWellsInputs({ ...wellsInputs, cancer: c })} />
                  <CheckboxItem label="Paralysis, paresis, or recent cast (+1)" checked={wellsInputs.paralysis} onChange={(c) => setWellsInputs({ ...wellsInputs, paralysis: c })} />
                  <CheckboxItem label="Bedridden >3 days or major surgery within 12 weeks (+1)" checked={wellsInputs.bedridden} onChange={(c) => setWellsInputs({ ...wellsInputs, bedridden: c })} />
                  <CheckboxItem label="Localized tenderness along deep venous system (+1)" checked={wellsInputs.tenderness} onChange={(c) => setWellsInputs({ ...wellsInputs, tenderness: c })} />
                  <CheckboxItem label="Entire leg swollen (+1)" checked={wellsInputs.swelling} onChange={(c) => setWellsInputs({ ...wellsInputs, swelling: c })} />
                  <CheckboxItem label="Calf swelling >3 cm compared to other leg (+1)" checked={wellsInputs.calf} onChange={(c) => setWellsInputs({ ...wellsInputs, calf: c })} />
                  <CheckboxItem label="Pitting edema confined to symptomatic leg (+1)" checked={wellsInputs.edema} onChange={(c) => setWellsInputs({ ...wellsInputs, edema: c })} />
                  <CheckboxItem label="Collateral superficial veins (+1)" checked={wellsInputs.collateral} onChange={(c) => setWellsInputs({ ...wellsInputs, collateral: c })} />
                  <CheckboxItem label="Alternative diagnosis as likely or more likely (-2)" checked={wellsInputs.alternative} onChange={(c) => setWellsInputs({ ...wellsInputs, alternative: c })} />
                </div>
                <Button onClick={calculateWells} className="w-full">
                  <Calculator className="w-4 h-4 mr-2" />
                  Calculate Score
                </Button>
                {wellsResult && (
                  <div className="p-4 rounded-lg bg-muted">
                    <p className="text-sm text-muted-foreground">Score</p>
                    <p className={`text-3xl font-bold ${wellsResult.color}`}>{wellsResult.value}</p>
                    <p className={`font-medium ${wellsResult.color}`}>{wellsResult.interpretation}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {activeCalculator === 'qtc' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Brain className="w-5 h-5" />
                  Corrected QT Interval (QTc)
                </CardTitle>
                <CardDescription>Heart rate corrected QT interval</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label>QT Interval (ms)</Label>
                    <Input
                      type="number"
                      value={qtcInputs.qt}
                      onChange={(e) => setQtcInputs({ ...qtcInputs, qt: e.target.value })}
                      placeholder="400"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Heart Rate (bpm)</Label>
                    <Input
                      type="number"
                      value={qtcInputs.hr}
                      onChange={(e) => setQtcInputs({ ...qtcInputs, hr: e.target.value })}
                      placeholder="70"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Formula</Label>
                    <Select value={qtcInputs.formula} onValueChange={(v) => setQtcInputs({ ...qtcInputs, formula: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="bazett">Bazett</SelectItem>
                        <SelectItem value="fridericia">Fridericia</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <Button onClick={calculateQTc} className="w-full">
                  <Calculator className="w-4 h-4 mr-2" />
                  Calculate QTc
                </Button>
                {qtcResult && (
                  <div className="p-4 rounded-lg bg-muted">
                    <p className="text-sm text-muted-foreground">QTc</p>
                    <p className={`text-3xl font-bold ${qtcResult.color}`}>{qtcResult.value} ms</p>
                    <p className={`font-medium ${qtcResult.color}`}>{qtcResult.interpretation}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
