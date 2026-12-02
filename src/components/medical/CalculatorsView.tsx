import { WorkspaceTitle } from "./WorkspaceTitle";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Calculator, Heart, Activity, Brain, Droplets, Scale, Stethoscope, Wind, Baby, AlertTriangle } from "lucide-react";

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
      color = 'text-info';
    } else if (bmi < 25) {
      interpretation = 'Normal weight';
      color = 'text-success';
    } else if (bmi < 30) {
      interpretation = 'Overweight';
      color = 'text-warning';
    } else {
      interpretation = 'Obese';
      color = 'text-destructive';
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
      color = 'text-success';
    } else if (egfr >= 60) {
      interpretation = 'G2: Mildly decreased';
      color = 'text-warning';
    } else if (egfr >= 45) {
      interpretation = 'G3a: Mild-moderate decrease';
      color = 'text-warning';
    } else if (egfr >= 30) {
      interpretation = 'G3b: Moderate-severe decrease';
      color = 'text-warning';
    } else if (egfr >= 15) {
      interpretation = 'G4: Severely decreased';
      color = 'text-destructive';
    } else {
      interpretation = 'G5: Kidney failure';
      color = 'text-destructive';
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
      color = 'text-success';
    } else if (score === 1) {
      interpretation = 'Moderate risk - consider anticoagulation';
      color = 'text-warning';
    } else {
      interpretation = 'High risk - anticoagulation recommended';
      color = 'text-destructive';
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
      color = 'text-success';
    } else if (score <= 2) {
      interpretation = 'Moderate probability (~17%)';
      color = 'text-warning';
    } else {
      interpretation = 'High probability (~53%)';
      color = 'text-destructive';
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
      color = 'text-success';
    } else if (qtc < 470) {
      interpretation = 'Borderline';
      color = 'text-warning';
    } else {
      interpretation = 'Prolonged - risk of torsades';
      color = 'text-destructive';
    }

    setQtcResult({ value: Math.round(qtc), interpretation, color });
  };

  // MELD Score
  const [meldInputs, setMeldInputs] = useState({ bilirubin: '', inr: '', creatinine: '', sodium: '', dialysis: false });
  const [meldResult, setMeldResult] = useState<CalculatorResult | null>(null);

  const calculateMELD = () => {
    let bili = parseFloat(meldInputs.bilirubin);
    let inr = parseFloat(meldInputs.inr);
    let cr = parseFloat(meldInputs.creatinine);
    const na = parseFloat(meldInputs.sodium);
    if (!bili || !inr || !cr) return;

    bili = Math.max(bili, 1);
    inr = Math.max(inr, 1);
    cr = Math.max(cr, 1);
    if (meldInputs.dialysis || cr > 4) cr = 4;

    const meld = 10 * (0.957 * Math.log(cr) + 0.378 * Math.log(bili) + 1.12 * Math.log(inr) + 0.643);
    let meldNa = meld;
    if (na && meld >= 12) {
      const boundedNa = Math.max(Math.min(na, 140), 125);
      meldNa = meld + 1.32 * (137 - boundedNa) - 0.033 * meld * (137 - boundedNa);
    }

    let interpretation: string;
    let color: string;
    if (meldNa < 10) {
      interpretation = '3-month mortality: 1.9%';
      color = 'text-success';
    } else if (meldNa < 20) {
      interpretation = '3-month mortality: 6%';
      color = 'text-warning';
    } else if (meldNa < 30) {
      interpretation = '3-month mortality: 19.6%';
      color = 'text-warning';
    } else if (meldNa < 40) {
      interpretation = '3-month mortality: 52.6%';
      color = 'text-destructive';
    } else {
      interpretation = '3-month mortality: 71.3%';
      color = 'text-destructive';
    }

    setMeldResult({ value: Math.round(meldNa), interpretation, color });
  };

  // PERC Rule
  const [percInputs, setPercInputs] = useState({
    age50: false, hr100: false, o2sat95: false, hemoptysis: false,
    estrogen: false, legSwelling: false, surgery: false, priorDvtPe: false
  });
  const [percResult, setPercResult] = useState<CalculatorResult | null>(null);

  const calculatePERC = () => {
    const positive = Object.values(percInputs).some(v => v);
    setPercResult({
      value: positive ? 'PERC Positive' : 'PERC Negative',
      interpretation: positive 
        ? 'Cannot rule out PE - further workup recommended'
        : 'PE can be ruled out if low clinical suspicion',
      color: positive ? 'text-destructive' : 'text-success'
    });
  };

  // CURB-65
  const [curbInputs, setCurbInputs] = useState({
    confusion: false, urea: false, rr30: false, bp: false, age65: false
  });
  const [curbResult, setCurbResult] = useState<CalculatorResult | null>(null);

  const calculateCURB65 = () => {
    let score = 0;
    if (curbInputs.confusion) score++;
    if (curbInputs.urea) score++;
    if (curbInputs.rr30) score++;
    if (curbInputs.bp) score++;
    if (curbInputs.age65) score++;

    let interpretation: string;
    let color: string;
    if (score <= 1) {
      interpretation = 'Low risk - consider outpatient treatment';
      color = 'text-success';
    } else if (score === 2) {
      interpretation = 'Moderate risk - consider hospital admission';
      color = 'text-warning';
    } else {
      interpretation = 'High risk - urgent hospital/ICU admission';
      color = 'text-destructive';
    }

    setCurbResult({ value: score, interpretation, color });
  };

  // HEART Score
  const [heartInputs, setHeartInputs] = useState({ history: '0', ecg: '0', age: '0', risk: '0', troponin: '0' });
  const [heartResult, setHeartResult] = useState<CalculatorResult | null>(null);

  const calculateHEART = () => {
    const score = parseInt(heartInputs.history) + parseInt(heartInputs.ecg) + 
                  parseInt(heartInputs.age) + parseInt(heartInputs.risk) + parseInt(heartInputs.troponin);

    let interpretation: string;
    let color: string;
    if (score <= 3) {
      interpretation = 'Low risk (1.7% MACE) - consider discharge';
      color = 'text-success';
    } else if (score <= 6) {
      interpretation = 'Moderate risk (16.6% MACE) - admit for observation';
      color = 'text-warning';
    } else {
      interpretation = 'High risk (50.1% MACE) - admit for intervention';
      color = 'text-destructive';
    }

    setHeartResult({ value: score, interpretation, color });
  };

  // Pediatric Dosing
  const [pedInputs, setPedInputs] = useState({ weight: '', medication: 'amoxicillin', indication: 'standard' });
  const [pedResult, setPedResult] = useState<CalculatorResult | null>(null);

  const pedDosingData: Record<string, { dose: number; unit: string; frequency: string; max: number }> = {
    amoxicillin: { dose: 25, unit: 'mg', frequency: 'twice daily', max: 500 },
    ibuprofen: { dose: 10, unit: 'mg', frequency: 'every 6-8 hours', max: 400 },
    acetaminophen: { dose: 15, unit: 'mg', frequency: 'every 4-6 hours', max: 1000 },
    azithromycin: { dose: 10, unit: 'mg', frequency: 'once daily (day 1), then 5mg/kg', max: 500 },
    amoxicillinClavulanate: { dose: 25, unit: 'mg', frequency: 'twice daily', max: 875 },
  };

  const calculatePedDose = () => {
    const weight = parseFloat(pedInputs.weight);
    if (!weight) return;

    const med = pedDosingData[pedInputs.medication];
    if (!med) return;

    const calculatedDose = weight * med.dose;
    const finalDose = Math.min(calculatedDose, med.max);

    setPedResult({
      value: `${Math.round(finalDose)} ${med.unit}`,
      interpretation: `${med.frequency} (Max: ${med.max}${med.unit}/dose)`,
      color: calculatedDose > med.max ? 'text-warning' : 'text-success'
    });
  };

  const calculators = [
    { id: 'bmi', name: 'BMI', icon: Scale, description: 'Body Mass Index' },
    { id: 'egfr', name: 'eGFR', icon: Droplets, description: 'CKD-EPI equation' },
    { id: 'chads', name: 'CHA₂DS₂-VASc', icon: Heart, description: 'Stroke risk in AFib' },
    { id: 'wells', name: 'Wells Score', icon: Activity, description: 'DVT probability' },
    { id: 'qtc', name: 'QTc', icon: Brain, description: 'Corrected QT interval' },
    { id: 'meld', name: 'MELD-Na', icon: Stethoscope, description: 'Liver disease severity' },
    { id: 'perc', name: 'PERC Rule', icon: Wind, description: 'PE exclusion criteria' },
    { id: 'curb65', name: 'CURB-65', icon: AlertTriangle, description: 'Pneumonia severity' },
    { id: 'heart', name: 'HEART Score', icon: Heart, description: 'Chest pain risk' },
    { id: 'pediatric', name: 'Pediatric Dosing', icon: Baby, description: 'Weight-based dosing' },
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
        <WorkspaceTitle icon={Calculator} tone="tone-violet" title="Clinical Calculators" description="Evidence-based clinical decision tools" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Calculator Selection */}
        <div className="space-y-2 lg:max-h-[calc(100vh-200px)] overflow-y-auto scrollbar-thin">
          {calculators.map((calc) => (
            <button
              key={calc.id}
              onClick={() => setActiveCalculator(calc.id)}
              aria-pressed={activeCalculator === calc.id}
              className={`flex w-full items-center gap-3 rounded-2xl p-3.5 text-left transition-colors ${
                activeCalculator === calc.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-card border border-border hover:bg-muted'
              }`}
            >
              <span className={activeCalculator === calc.id ? 'grid size-10 shrink-0 place-items-center rounded-xl bg-primary-foreground/10' : 'icon-chip tone-violet size-10'}><calc.icon className="size-5" aria-hidden="true" /></span>
              <div>
                <p className="font-medium">{calc.name}</p>
                <p className={`text-xs ${activeCalculator === calc.id ? 'text-primary-foreground' : 'text-muted-foreground'}`}>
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
                    <Input type="number" value={bmiInputs.weight} onChange={(e) => setBmiInputs({ ...bmiInputs, weight: e.target.value })} placeholder={bmiInputs.unit === 'metric' ? '70' : '154'} />
                  </div>
                  <div className="space-y-2">
                    <Label>Height ({bmiInputs.unit === 'metric' ? 'cm' : 'in'})</Label>
                    <Input type="number" value={bmiInputs.height} onChange={(e) => setBmiInputs({ ...bmiInputs, height: e.target.value })} placeholder={bmiInputs.unit === 'metric' ? '175' : '69'} />
                  </div>
                </div>
                <Button onClick={calculateBMI} className="w-full"><Calculator className="w-4 h-4 mr-2" />Calculate BMI</Button>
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
                <CardTitle className="flex items-center gap-2"><Droplets className="w-5 h-5" />eGFR (CKD-EPI 2021)</CardTitle>
                <CardDescription>Estimated glomerular filtration rate</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label>Creatinine (mg/dL)</Label>
                    <Input type="number" step="0.1" value={egfrInputs.creatinine} onChange={(e) => setEgfrInputs({ ...egfrInputs, creatinine: e.target.value })} placeholder="1.0" />
                  </div>
                  <div className="space-y-2">
                    <Label>Age</Label>
                    <Input type="number" value={egfrInputs.age} onChange={(e) => setEgfrInputs({ ...egfrInputs, age: e.target.value })} placeholder="65" />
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
                <Button onClick={calculateEGFR} className="w-full"><Calculator className="w-4 h-4 mr-2" />Calculate eGFR</Button>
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
                <CardTitle className="flex items-center gap-2"><Heart className="w-5 h-5" />CHA₂DS₂-VASc Score</CardTitle>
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
                <Button onClick={calculateCHADS} className="w-full"><Calculator className="w-4 h-4 mr-2" />Calculate Score</Button>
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
                <CardTitle className="flex items-center gap-2"><Activity className="w-5 h-5" />Wells Score for DVT</CardTitle>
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
                <Button onClick={calculateWells} className="w-full"><Calculator className="w-4 h-4 mr-2" />Calculate Score</Button>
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
                <CardTitle className="flex items-center gap-2"><Brain className="w-5 h-5" />Corrected QT Interval (QTc)</CardTitle>
                <CardDescription>Heart rate corrected QT interval</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label>QT Interval (ms)</Label>
                    <Input type="number" value={qtcInputs.qt} onChange={(e) => setQtcInputs({ ...qtcInputs, qt: e.target.value })} placeholder="400" />
                  </div>
                  <div className="space-y-2">
                    <Label>Heart Rate (bpm)</Label>
                    <Input type="number" value={qtcInputs.hr} onChange={(e) => setQtcInputs({ ...qtcInputs, hr: e.target.value })} placeholder="70" />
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
                <Button onClick={calculateQTc} className="w-full"><Calculator className="w-4 h-4 mr-2" />Calculate QTc</Button>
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

          {activeCalculator === 'meld' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Stethoscope className="w-5 h-5" />MELD-Na Score</CardTitle>
                <CardDescription>Model for End-Stage Liver Disease with Sodium</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Bilirubin (mg/dL)</Label>
                    <Input type="number" step="0.1" value={meldInputs.bilirubin} onChange={(e) => setMeldInputs({ ...meldInputs, bilirubin: e.target.value })} placeholder="1.2" />
                  </div>
                  <div className="space-y-2">
                    <Label>INR</Label>
                    <Input type="number" step="0.1" value={meldInputs.inr} onChange={(e) => setMeldInputs({ ...meldInputs, inr: e.target.value })} placeholder="1.0" />
                  </div>
                  <div className="space-y-2">
                    <Label>Creatinine (mg/dL)</Label>
                    <Input type="number" step="0.1" value={meldInputs.creatinine} onChange={(e) => setMeldInputs({ ...meldInputs, creatinine: e.target.value })} placeholder="0.8" />
                  </div>
                  <div className="space-y-2">
                    <Label>Sodium (mEq/L)</Label>
                    <Input type="number" value={meldInputs.sodium} onChange={(e) => setMeldInputs({ ...meldInputs, sodium: e.target.value })} placeholder="140" />
                  </div>
                </div>
                <CheckboxItem label="On dialysis at least twice in the past week" checked={meldInputs.dialysis} onChange={(c) => setMeldInputs({ ...meldInputs, dialysis: c })} />
                <Button onClick={calculateMELD} className="w-full"><Calculator className="w-4 h-4 mr-2" />Calculate MELD-Na</Button>
                {meldResult && (
                  <div className="p-4 rounded-lg bg-muted">
                    <p className="text-sm text-muted-foreground">MELD-Na Score</p>
                    <p className={`text-3xl font-bold ${meldResult.color}`}>{meldResult.value}</p>
                    <p className={`font-medium ${meldResult.color}`}>{meldResult.interpretation}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {activeCalculator === 'perc' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Wind className="w-5 h-5" />PERC Rule</CardTitle>
                <CardDescription>Pulmonary Embolism Rule-out Criteria</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground">All criteria must be negative to rule out PE</p>
                <div className="grid grid-cols-1 gap-3">
                  <CheckboxItem label="Age ≥50" checked={percInputs.age50} onChange={(c) => setPercInputs({ ...percInputs, age50: c })} />
                  <CheckboxItem label="Heart rate ≥100 bpm" checked={percInputs.hr100} onChange={(c) => setPercInputs({ ...percInputs, hr100: c })} />
                  <CheckboxItem label="O2 sat <95% on room air" checked={percInputs.o2sat95} onChange={(c) => setPercInputs({ ...percInputs, o2sat95: c })} />
                  <CheckboxItem label="Hemoptysis" checked={percInputs.hemoptysis} onChange={(c) => setPercInputs({ ...percInputs, hemoptysis: c })} />
                  <CheckboxItem label="Estrogen use" checked={percInputs.estrogen} onChange={(c) => setPercInputs({ ...percInputs, estrogen: c })} />
                  <CheckboxItem label="Unilateral leg swelling" checked={percInputs.legSwelling} onChange={(c) => setPercInputs({ ...percInputs, legSwelling: c })} />
                  <CheckboxItem label="Prior DVT or PE" checked={percInputs.priorDvtPe} onChange={(c) => setPercInputs({ ...percInputs, priorDvtPe: c })} />
                  <CheckboxItem label="Surgery or trauma requiring hospitalization within 4 weeks" checked={percInputs.surgery} onChange={(c) => setPercInputs({ ...percInputs, surgery: c })} />
                </div>
                <Button onClick={calculatePERC} className="w-full"><Calculator className="w-4 h-4 mr-2" />Evaluate PERC</Button>
                {percResult && (
                  <div className="p-4 rounded-lg bg-muted">
                    <p className="text-sm text-muted-foreground">Result</p>
                    <p className={`text-3xl font-bold ${percResult.color}`}>{percResult.value}</p>
                    <p className={`font-medium ${percResult.color}`}>{percResult.interpretation}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {activeCalculator === 'curb65' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><AlertTriangle className="w-5 h-5" />CURB-65 Score</CardTitle>
                <CardDescription>Community-Acquired Pneumonia Severity</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 gap-3">
                  <CheckboxItem label="Confusion (new disorientation)" checked={curbInputs.confusion} onChange={(c) => setCurbInputs({ ...curbInputs, confusion: c })} />
                  <CheckboxItem label="Urea >7 mmol/L (BUN >19 mg/dL)" checked={curbInputs.urea} onChange={(c) => setCurbInputs({ ...curbInputs, urea: c })} />
                  <CheckboxItem label="Respiratory rate ≥30/min" checked={curbInputs.rr30} onChange={(c) => setCurbInputs({ ...curbInputs, rr30: c })} />
                  <CheckboxItem label="Blood pressure: SBP <90 or DBP ≤60 mmHg" checked={curbInputs.bp} onChange={(c) => setCurbInputs({ ...curbInputs, bp: c })} />
                  <CheckboxItem label="Age ≥65 years" checked={curbInputs.age65} onChange={(c) => setCurbInputs({ ...curbInputs, age65: c })} />
                </div>
                <Button onClick={calculateCURB65} className="w-full"><Calculator className="w-4 h-4 mr-2" />Calculate CURB-65</Button>
                {curbResult && (
                  <div className="p-4 rounded-lg bg-muted">
                    <p className="text-sm text-muted-foreground">Score</p>
                    <p className={`text-3xl font-bold ${curbResult.color}`}>{curbResult.value}</p>
                    <p className={`font-medium ${curbResult.color}`}>{curbResult.interpretation}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {activeCalculator === 'heart' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Heart className="w-5 h-5" />HEART Score</CardTitle>
                <CardDescription>Chest Pain Risk Stratification</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>History</Label>
                    <Select value={heartInputs.history} onValueChange={(v) => setHeartInputs({ ...heartInputs, history: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">Slightly suspicious (0)</SelectItem>
                        <SelectItem value="1">Moderately suspicious (1)</SelectItem>
                        <SelectItem value="2">Highly suspicious (2)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>ECG</Label>
                    <Select value={heartInputs.ecg} onValueChange={(v) => setHeartInputs({ ...heartInputs, ecg: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">Normal (0)</SelectItem>
                        <SelectItem value="1">Nonspecific repolarization (1)</SelectItem>
                        <SelectItem value="2">Significant ST deviation (2)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Age</Label>
                    <Select value={heartInputs.age} onValueChange={(v) => setHeartInputs({ ...heartInputs, age: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">&lt;45 (0)</SelectItem>
                        <SelectItem value="1">45-64 (1)</SelectItem>
                        <SelectItem value="2">≥65 (2)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Risk Factors</Label>
                    <Select value={heartInputs.risk} onValueChange={(v) => setHeartInputs({ ...heartInputs, risk: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">No known risk factors (0)</SelectItem>
                        <SelectItem value="1">1-2 risk factors (1)</SelectItem>
                        <SelectItem value="2">≥3 risk factors or history of CAD (2)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Troponin</Label>
                    <Select value={heartInputs.troponin} onValueChange={(v) => setHeartInputs({ ...heartInputs, troponin: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">≤Normal limit (0)</SelectItem>
                        <SelectItem value="1">1-3× Normal limit (1)</SelectItem>
                        <SelectItem value="2">&gt;3× Normal limit (2)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <Button onClick={calculateHEART} className="w-full"><Calculator className="w-4 h-4 mr-2" />Calculate HEART Score</Button>
                {heartResult && (
                  <div className="p-4 rounded-lg bg-muted">
                    <p className="text-sm text-muted-foreground">Score</p>
                    <p className={`text-3xl font-bold ${heartResult.color}`}>{heartResult.value}</p>
                    <p className={`font-medium ${heartResult.color}`}>{heartResult.interpretation}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {activeCalculator === 'pediatric' && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Baby className="w-5 h-5" />Pediatric Dosing Calculator</CardTitle>
                <CardDescription>Weight-based medication dosing</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Weight (kg)</Label>
                    <Input type="number" value={pedInputs.weight} onChange={(e) => setPedInputs({ ...pedInputs, weight: e.target.value })} placeholder="15" />
                  </div>
                  <div className="space-y-2">
                    <Label>Medication</Label>
                    <Select value={pedInputs.medication} onValueChange={(v) => setPedInputs({ ...pedInputs, medication: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="amoxicillin">Amoxicillin (25 mg/kg)</SelectItem>
                        <SelectItem value="amoxicillinClavulanate">Amox-Clav (25 mg/kg)</SelectItem>
                        <SelectItem value="azithromycin">Azithromycin (10 mg/kg)</SelectItem>
                        <SelectItem value="ibuprofen">Ibuprofen (10 mg/kg)</SelectItem>
                        <SelectItem value="acetaminophen">Acetaminophen (15 mg/kg)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <Button onClick={calculatePedDose} className="w-full"><Calculator className="w-4 h-4 mr-2" />Calculate Dose</Button>
                {pedResult && (
                  <div className="p-4 rounded-lg bg-muted">
                    <p className="text-sm text-muted-foreground">Recommended Dose</p>
                    <p className={`text-3xl font-bold ${pedResult.color}`}>{pedResult.value}</p>
                    <p className={`font-medium ${pedResult.color}`}>{pedResult.interpretation}</p>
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
