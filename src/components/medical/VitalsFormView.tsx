import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft, Save, Activity, Mic, MicOff } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import { Patient } from "@/types/medical";
import { toast } from "sonner";

interface VitalsFormViewProps {
  patients: Patient[];
  onBack: () => void;
}

export function VitalsFormView({ patients, onBack }: VitalsFormViewProps) {
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const [formData, setFormData] = useState({
    patientId: "",
    patientName: "",
    bloodPressureSystolic: "",
    bloodPressureDiastolic: "",
    heartRate: "",
    temperature: "",
    weight: "",
    height: "",
    oxygenSaturation: "",
    respiratoryRate: "",
    notes: "",
  });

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

  const handleSave = async () => {
    if (!user) return;
    if (!formData.patientName) {
      toast.error("Please enter or select a patient name");
      return;
    }

    const vitalsData = {
      physician_id: user.id,
      patient_id: formData.patientId || null,
      patient_name: formData.patientName,
      blood_pressure_systolic: formData.bloodPressureSystolic ? parseInt(formData.bloodPressureSystolic) : null,
      blood_pressure_diastolic: formData.bloodPressureDiastolic ? parseInt(formData.bloodPressureDiastolic) : null,
      heart_rate: formData.heartRate ? parseInt(formData.heartRate) : null,
      temperature: formData.temperature ? parseFloat(formData.temperature) : null,
      weight: formData.weight ? parseFloat(formData.weight) : null,
      height: formData.height ? parseFloat(formData.height) : null,
      oxygen_saturation: formData.oxygenSaturation ? parseInt(formData.oxygenSaturation) : null,
      respiratory_rate: formData.respiratoryRate ? parseInt(formData.respiratoryRate) : null,
      notes: formData.notes || null,
    };

    const { data, error } = await supabase.from('vitals').insert(vitalsData).select().single();

    if (error) {
      toast.error("Failed to save vitals");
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
      toast.success("Vitals recorded successfully");
      onBack();
    }
  };

  const bmi = calculateBMI();

  return (
    <div className="flex-1 flex flex-col p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack}>
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold text-foreground">Record Vitals</h1>
            <p className="text-muted-foreground">Enter patient vital signs</p>
          </div>
        </div>
        <Button variant="medical" onClick={handleSave}>
          <Save className="w-4 h-4 mr-2" />
          Save Vitals
        </Button>
      </div>

      <div className="max-w-3xl space-y-6">
        {/* Patient Selection */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Patient Information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="vitals-patient">Select Existing Patient</Label>
                <Select onValueChange={handlePatientSelect}>
                  <SelectTrigger id="vitals-patient">
                    <SelectValue placeholder="Choose a patient..." />
                  </SelectTrigger>
                  <SelectContent>
                    {patients.map((patient) => (
                      <SelectItem key={patient.id} value={patient.id}>
                        {patient.firstName} {patient.lastName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Or Enter Name</Label>
                <Input
                  placeholder="Patient name"
                  value={formData.patientName}
                  onChange={(e) => setFormData(prev => ({ ...prev, patientName: e.target.value }))}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Vital Signs */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Activity className="w-5 h-5 text-primary" />
              Vital Signs
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="bloodPressureSystolic">Blood Pressure (Systolic)</Label>
                <div className="relative">
                  <Input
                    id="bloodPressureSystolic"
                    type="number"
                    placeholder="120"
                    value={formData.bloodPressureSystolic}
                    onChange={(e) => setFormData(prev => ({ ...prev, bloodPressureSystolic: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">mmHg</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="bloodPressureDiastolic">Blood Pressure (Diastolic)</Label>
                <div className="relative">
                  <Input
                    id="bloodPressureDiastolic"
                    type="number"
                    placeholder="80"
                    value={formData.bloodPressureDiastolic}
                    onChange={(e) => setFormData(prev => ({ ...prev, bloodPressureDiastolic: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">mmHg</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="heartRate">Heart Rate</Label>
                <div className="relative">
                  <Input
                    id="heartRate"
                    type="number"
                    placeholder="72"
                    value={formData.heartRate}
                    onChange={(e) => setFormData(prev => ({ ...prev, heartRate: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">bpm</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Temperature</Label>
                <div className="relative">
                  <Input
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
                <Label>Oxygen Saturation</Label>
                <div className="relative">
                  <Input
                    type="number"
                    placeholder="98"
                    value={formData.oxygenSaturation}
                    onChange={(e) => setFormData(prev => ({ ...prev, oxygenSaturation: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Respiratory Rate</Label>
                <div className="relative">
                  <Input
                    type="number"
                    placeholder="16"
                    value={formData.respiratoryRate}
                    onChange={(e) => setFormData(prev => ({ ...prev, respiratoryRate: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">/min</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Body Measurements */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Body Measurements</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label>Weight</Label>
                <div className="relative">
                  <Input
                    type="number"
                    step="0.1"
                    placeholder="70"
                    value={formData.weight}
                    onChange={(e) => setFormData(prev => ({ ...prev, weight: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">kg</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Height</Label>
                <div className="relative">
                  <Input
                    type="number"
                    step="0.1"
                    placeholder="170"
                    value={formData.height}
                    onChange={(e) => setFormData(prev => ({ ...prev, height: e.target.value }))}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">cm</span>
                </div>
              </div>
              <div className="space-y-2">
                <Label>BMI (Calculated)</Label>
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
              <CardTitle className="text-lg">Notes</CardTitle>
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
                      Stop
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" />
                      Dictate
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
                  Listening... {interimTranscript && <span className="text-muted-foreground">"{interimTranscript}"</span>}
                </span>
              </div>
            )}
            <Textarea
              placeholder="Additional observations or notes..."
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
