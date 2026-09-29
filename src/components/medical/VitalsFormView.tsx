import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ArrowLeft, Save, Activity, Mic, MicOff } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import { Patient, Vitals } from "@/types/medical";
import { toast } from "sonner";
import { validateVitals, type VitalValues } from "@/lib/vitalsValidation";
import type { VitalConcern } from "@/lib/vitalThresholds";
import { format } from "date-fns";
import { useUiTranslation } from '@/hooks/useUiTranslation';

interface VitalsFormViewProps {
  patients: Patient[];
  onBack: () => void;
  correcting?: Vitals | null;
}

function localDateTimeValue(date = new Date()): string {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function VitalsFormView({ patients, onBack, correcting = null }: VitalsFormViewProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [formData, setFormData] = useState({
    patientId: correcting?.patientId ?? "",
    patientName: correcting?.patientName ?? "",
    bloodPressureSystolic: "",
    bloodPressureDiastolic: "",
    heartRate: "",
    temperature: "",
    weight: "",
    height: "",
    oxygenSaturation: "",
    respiratoryRate: "",
    notes: "",
    recordedAt: correcting ? localDateTimeValue(correcting.recordedAt) : localDateTimeValue(),
    measurementSource: correcting?.measurementSource ?? "manual",
    correctionReason: "",
  });
  const [warningAcknowledged, setWarningAcknowledged] = useState(false);
  const [attemptedSave, setAttemptedSave] = useState(false);

  useEffect(() => {
    if (!correcting) return;
    setFormData((prev) => ({
      ...prev,
      patientId: correcting.patientId ?? "",
      patientName: correcting.patientName,
      bloodPressureSystolic: correcting.bloodPressureSystolic?.toString() ?? "",
      bloodPressureDiastolic: correcting.bloodPressureDiastolic?.toString() ?? "",
      heartRate: correcting.heartRate?.toString() ?? "",
      temperature: correcting.temperature?.toString() ?? "",
      weight: correcting.weight?.toString() ?? "",
      height: correcting.height?.toString() ?? "",
      oxygenSaturation: correcting.oxygenSaturation?.toString() ?? "",
      respiratoryRate: correcting.respiratoryRate?.toString() ?? "",
      notes: correcting.notes ?? "",
      recordedAt: localDateTimeValue(correcting.recordedAt),
      measurementSource: correcting.measurementSource ?? "manual",
    }));
  }, [correcting]);

  const {
    isListening,
    transcript,
    interimTranscript,
    isSupported,
    toggleListening,
    clearTranscript,
    // Short dictation into form fields the clinician checks on screen before
    // saving, so browser recognition is enough and waiting for a server round
    // trip per field would be worse. The ambient scribe and the note editor
    // take the default and use the server transcript.
  } = useVoiceDictation({ authoritative: 'browser' });

  // Append transcript to notes when it changes
  useEffect(() => {
    if (transcript) {
      setFormData(prev => ({
        ...prev,
        notes: prev.notes + (prev.notes && !prev.notes.endsWith(' ') ? ' ' : '') + transcript,
      }));
      clearTranscript();
    }
  }, [transcript, clearTranscript]);

  const handlePatientSelect = (patientId: string) => {
    const patient = patients.find(p => p.id === patientId);
    if (patient) {
      setFormData(prev => ({
        ...prev,
        patientId,
        patientName: `${patient.firstName} ${patient.lastName}`,
      }));
    }
  };

  const calculateBMI = () => {
    const weight = parseFloat(formData.weight);
    const height = parseFloat(formData.height) / 100; // convert cm to m
    if (weight && height) {
      return (weight / (height * height)).toFixed(1);
    }
    return null;
  };

  const numberOrNull = (value: string): number | null =>
    value.trim() === "" ? null : Number(value);

  const vitalValues: VitalValues = {
    bloodPressureSystolic: numberOrNull(formData.bloodPressureSystolic),
    bloodPressureDiastolic: numberOrNull(formData.bloodPressureDiastolic),
    heartRate: numberOrNull(formData.heartRate),
    temperature: numberOrNull(formData.temperature),
    weight: numberOrNull(formData.weight),
    height: numberOrNull(formData.height),
    oxygenSaturation: numberOrNull(formData.oxygenSaturation),
    respiratoryRate: numberOrNull(formData.respiratoryRate),
  };
  const validation = validateVitals(vitalValues);
  const measurementFingerprint = JSON.stringify(vitalValues);

  useEffect(() => {
    setWarningAcknowledged(false);
  }, [measurementFingerprint]);

  const handleSave = async () => {
    if (!user) return;
    setAttemptedSave(true);
    if (!formData.patientId || !formData.patientName) {
      toast.error(ui("Select a patient"));
      return;
    }
    if (correcting && !formData.correctionReason.trim()) {
      toast.error(ui("Enter why this reading is being corrected"));
      return;
    }
    if (!formData.recordedAt || Number.isNaN(new Date(formData.recordedAt).getTime())) {
      toast.error(ui("Enter when the measurements were taken"));
      return;
    }
    if (validation.errors.length > 0) {
      toast.error(validation.errors[0]);
      return;
    }
    if (validation.warnings.length > 0 && !warningAcknowledged) {
      toast.error(ui("Review and acknowledge the critical-range warning"));
      return;
    }

    const vitalsData = {
      physician_id: user.id,
      patient_id: formData.patientId,
      patient_name: formData.patientName,
      blood_pressure_systolic: vitalValues.bloodPressureSystolic,
      blood_pressure_diastolic: vitalValues.bloodPressureDiastolic,
      heart_rate: vitalValues.heartRate,
      temperature: vitalValues.temperature,
      weight: vitalValues.weight,
      height: vitalValues.height,
      oxygen_saturation: vitalValues.oxygenSaturation,
      respiratory_rate: vitalValues.respiratoryRate,
      notes: formData.notes || null,
      recorded_at: new Date(formData.recordedAt).toISOString(),
      measurement_source: formData.measurementSource,
      critical_warning_acknowledged:
        validation.warnings.length > 0 && warningAcknowledged,
      supersedes_id: correcting?.id ?? null,
      correction_reason: correcting ? formData.correctionReason.trim() : null,
    };

    const { data, error } = await supabase.from('vitals').insert(vitalsData).select().single();

    if (error) {
      toast.error(ui("Failed to save vitals"));
      console.error(error);
    } else {
      await logAction({
        action: 'create',
        tableName: 'vitals',
        recordId: data?.id,
        patientId: formData.patientId || undefined,
        patientName: formData.patientName,
        newValues: vitalsData,
      });
      toast.success(ui("Vitals recorded successfully"));
      onBack();
    }
  };

  const bmi = calculateBMI();

  // Names the value, in the current language: a clinician acknowledging a
  // critical range should see the number they are acknowledging.
  const criticalLine = (concern: VitalConcern) => {
    switch (concern.key) {
      case 'systolic': return ui('Systolic blood pressure {value} mmHg is in a critical range.', { value: concern.value });
      case 'diastolic': return ui('Diastolic blood pressure {value} mmHg is in a critical range.', { value: concern.value });
      case 'heartRate': return ui('Heart rate {value} bpm is in a critical range.', { value: concern.value });
      case 'temperature': return ui('Temperature {value} °C is in a critical range.', { value: concern.value });
      case 'oxygenSaturation': return ui('Oxygen saturation {value}% is in a critical range.', { value: concern.value });
      case 'respiratoryRate': return ui('Respiratory rate {value}/min is in a critical range.', { value: concern.value });
    }
  };

  // Two patients can share a name; a date of birth tells them apart.
  const patientOption = (patient: Patient) => {
    const name = `${patient.firstName} ${patient.lastName}`;
    return patient.dateOfBirth
      ? ui('{name} (DOB {date})', { name, date: format(patient.dateOfBirth, 'MMM d, yyyy') })
      : ui('{name} (no date of birth)', { name });
  };

  return (
    <div className="flex-1 flex flex-col p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6">
        <div className="flex items-center gap-3 min-w-0">
          <Button variant="ghost" size="icon" onClick={onBack} aria-label={ui("Back")} className="touch-target shrink-0">
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold text-foreground">{ui("Record Vitals")}</h1>
            <p className="text-muted-foreground">
              {ui(correcting ? "File a correction; the earlier reading is kept" : "Enter patient vital signs")}
            </p>
          </div>
        </div>
        <Button variant="medical" onClick={handleSave} className="min-h-11">
          <Save className="w-4 h-4 mr-2" />
          {ui("Save Vitals")}
        </Button>
      </div>

      <div className="max-w-3xl space-y-6">
        {attemptedSave && validation.errors.length > 0 && (
          <Alert variant="destructive">
            <AlertTitle>{ui("Correct these measurements")}</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-5">
                {validation.errors.map((error) => <li key={error}>{error}</li>)}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {validation.warnings.length > 0 && (
          <Alert variant="destructive">
            <AlertTitle>{ui("Critical-range measurement")}</AlertTitle>
            <AlertDescription className="space-y-3">
              <ul className="list-disc pl-5">
                {validation.critical.map((concern) => <li key={concern.key}>{criticalLine(concern)}</li>)}
              </ul>
              <div className="flex items-start gap-2">
                <Checkbox
                  id="acknowledge-vitals-warning"
                  checked={warningAcknowledged}
                  onCheckedChange={(value) => setWarningAcknowledged(value === true)}
                />
                <Label htmlFor="acknowledge-vitals-warning" className="font-normal">
                  {ui("I verified these values and will follow the clinic\u2019s escalation protocol.")}
                </Label>
              </div>
            </AlertDescription>
          </Alert>
        )}

        {/* Patient Selection */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{ui("Patient Information")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="vitals-patient">{ui("Patient")}</Label>
              <Select value={formData.patientId || undefined} onValueChange={handlePatientSelect} disabled={Boolean(correcting)}>
                <SelectTrigger id="vitals-patient">
                  <SelectValue placeholder={ui("Choose a patient...")} />
                </SelectTrigger>
                <SelectContent>
                  {patients.map((patient) => (
                    <SelectItem key={patient.id} value={patient.id}>
                      {patientOption(patient)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {correcting && (
              <div className="space-y-2">
                <Label htmlFor="vitals-correction-reason">{ui("Correction reason")}</Label>
                <Textarea
                  id="vitals-correction-reason"
                  placeholder={ui("Why the earlier reading was wrong")}
                  value={formData.correctionReason}
                  onChange={(e) => setFormData((prev) => ({ ...prev, correctionReason: e.target.value }))}
                  rows={2}
                />
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{ui("Measurement Details")}</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="vitals-recorded-at">{ui("Measured at")}</Label>
              <Input
                id="vitals-recorded-at"
                type="datetime-local"
                value={formData.recordedAt}
                onChange={(e) => setFormData((prev) => ({ ...prev, recordedAt: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="vitals-source">{ui("Source")}</Label>
              <Select
                value={formData.measurementSource}
                onValueChange={(value) =>
                  setFormData((prev) => ({
                    ...prev,
                    measurementSource: value as typeof prev.measurementSource,
                  }))
                }
              >
                <SelectTrigger id="vitals-source">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="manual">{ui("Entered manually")}</SelectItem>
                  <SelectItem value="device">{ui("Connected device")}</SelectItem>
                  <SelectItem value="imported">{ui("Imported record")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Vital Signs */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Activity className="w-5 h-5 text-primary" />
              {ui("Vital Signs")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="bloodPressureSystolic">{ui("Blood Pressure (Systolic)")}</Label>
                <div className="relative">
                  <Input
                    id="bloodPressureSystolic"
                    type="number"
                    placeholder="120"
                    value={formData.bloodPressureSystolic}
                    onChange={(e) => setFormData(prev => ({ ...prev, bloodPressureSystolic: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{ui("mmHg")}</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="bloodPressureDiastolic">{ui("Blood Pressure (Diastolic)")}</Label>
                <div className="relative">
                  <Input
                    id="bloodPressureDiastolic"
                    type="number"
                    placeholder="80"
                    value={formData.bloodPressureDiastolic}
                    onChange={(e) => setFormData(prev => ({ ...prev, bloodPressureDiastolic: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{ui("mmHg")}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="heartRate">{ui("Heart Rate")}</Label>
                <div className="relative">
                  <Input
                    id="heartRate"
                    type="number"
                    placeholder="72"
                    value={formData.heartRate}
                    onChange={(e) => setFormData(prev => ({ ...prev, heartRate: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{ui("bpm")}</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="temperature">{ui("Temperature")}</Label>
                <div className="relative">
                  <Input
                    id="temperature"
                    type="number"
                    step="0.1"
                    placeholder="36.5"
                    value={formData.temperature}
                    onChange={(e) => setFormData(prev => ({ ...prev, temperature: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">°C</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="oxygenSaturation">{ui("Oxygen Saturation")}</Label>
                <div className="relative">
                  <Input
                    id="oxygenSaturation"
                    type="number"
                    placeholder="98"
                    value={formData.oxygenSaturation}
                    onChange={(e) => setFormData(prev => ({ ...prev, oxygenSaturation: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="respiratoryRate">{ui("Respiratory Rate")}</Label>
                <div className="relative">
                  <Input
                    id="respiratoryRate"
                    type="number"
                    placeholder="16"
                    value={formData.respiratoryRate}
                    onChange={(e) => setFormData(prev => ({ ...prev, respiratoryRate: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{ui("/min")}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Body Measurements */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{ui("Body Measurements")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="weight">{ui("Weight")}</Label>
                <div className="relative">
                  <Input
                    id="weight"
                    type="number"
                    step="0.1"
                    placeholder="70"
                    value={formData.weight}
                    onChange={(e) => setFormData(prev => ({ ...prev, weight: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{ui("kg")}</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="height">{ui("Height")}</Label>
                <div className="relative">
                  <Input
                    id="height"
                    type="number"
                    step="0.1"
                    placeholder="170"
                    value={formData.height}
                    onChange={(e) => setFormData(prev => ({ ...prev, height: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{ui("cm")}</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label>{ui("BMI (Calculated)")}</Label>
                <div className="h-10 px-3 flex items-center rounded-md border border-input bg-muted/50">
                  <span className="text-foreground">{bmi || '—'}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Notes */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg">{ui("Notes")}</CardTitle>
              {isSupported && (
                <Button
                  variant={isListening ? "destructive" : "outline"}
                  size="sm"
                  onClick={toggleListening}
                  className="gap-2"
                >
                  {isListening ? (
                    <>
                      <MicOff className="w-4 h-4" />
                      {ui("Stop")}
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" />
                      {ui("Dictate")}
                    </>
                  )}
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent>
            {isListening && (
              <div className="bg-destructive/10 border border-destructive/20 rounded-lg p-3 flex items-center gap-3 mb-3">
                <div className="w-3 h-3 bg-destructive rounded-full animate-pulse" />
                <span className="text-sm text-destructive">
                  {ui("Listening...")} {interimTranscript && <span className="text-muted-foreground">"{interimTranscript}"</span>}
                </span>
              </div>
            )}
            <Textarea
              placeholder={ui("Additional observations or notes...")}
              value={formData.notes}
              onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
              rows={4}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
