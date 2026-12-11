import { usePracticeJurisdiction } from "@/hooks/usePracticeJurisdiction";
import { OhipCodeInput } from "./OhipCodeInput";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowLeft, Save, Trash2, Syringe } from "lucide-react";
import { api } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useAuditLog } from "@/hooks/useAuditLog";
import { Immunization, Patient } from "@/types/medical";
import { toast } from "sonner";
import { format } from "date-fns";

interface ImmunizationFormViewProps {
  immunization: Immunization | null;
  patients: Patient[];
  onBack: () => void;
  isNew?: boolean;
}

const COMMON_VACCINES = [
  { name: 'Influenza (Flu)', code: '90686' },
  { name: 'COVID-19 (Pfizer)', code: '91300' },
  { name: 'COVID-19 (Moderna)', code: '91301' },
  { name: 'Tdap', code: '90715' },
  { name: 'Td', code: '90714' },
  { name: 'MMR', code: '90707' },
  { name: 'Hepatitis B', code: '90746' },
  { name: 'Hepatitis A', code: '90632' },
  { name: 'Pneumococcal (PPSV23)', code: '90732' },
  { name: 'Shingles (Shingrix)', code: '90750' },
  { name: 'HPV', code: '90651' },
  { name: 'Meningococcal', code: '90734' },
  { name: 'Varicella', code: '90716' },
  { name: 'Polio (IPV)', code: '90713' },
];

export function ImmunizationFormView({ immunization, patients, onBack, isNew = false }: ImmunizationFormViewProps) {
  const { user } = useAuth();
  const { code: jurisdiction } = usePracticeJurisdiction();
  const { logAction } = useAuditLog();
  const [formData, setFormData] = useState({
    patientId: "",
    patientName: "",
    vaccineName: "",
    vaccineCode: "",
    doseNumber: "1",
    administeredDate: format(new Date(), 'yyyy-MM-dd'),
    expirationDate: "",
    lotNumber: "",
    manufacturer: "",
    site: "" as Immunization['site'] | "",
    route: "" as Immunization['route'] | "",
    administeringProvider: "",
    notes: "",
    nextDoseDue: "",
  });

  useEffect(() => {
    if (immunization) {
      setFormData({
        patientId: immunization.patientId || "",
        patientName: immunization.patientName,
        vaccineName: immunization.vaccineName,
        vaccineCode: immunization.vaccineCode || "",
        doseNumber: String(immunization.doseNumber),
        administeredDate: format(immunization.administeredDate, 'yyyy-MM-dd'),
        expirationDate: immunization.expirationDate ? format(immunization.expirationDate, 'yyyy-MM-dd') : "",
        lotNumber: immunization.lotNumber || "",
        manufacturer: immunization.manufacturer || "",
        site: immunization.site || "",
        route: immunization.route || "",
        administeringProvider: immunization.administeringProvider || "",
        notes: immunization.notes || "",
        nextDoseDue: immunization.nextDoseDue ? format(immunization.nextDoseDue, 'yyyy-MM-dd') : "",
      });
    }
  }, [immunization]);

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

  const handleVaccineSelect = (vaccineName: string) => {
    const vaccine = COMMON_VACCINES.find(v => v.name === vaccineName);
    if (vaccine) {
      setFormData(prev => ({
        ...prev,
        vaccineName: vaccine.name,
        vaccineCode: jurisdiction === 'US' ? vaccine.code : '',
      }));
    }
  };

  const handleSave = async () => {
    if (!user) return;
    if (!formData.patientName || !formData.vaccineName || !formData.administeredDate) {
      toast.error("Please fill in required fields");
      return;
    }

    const immunizationData = {
      physician_id: user.id,
      patient_id: formData.patientId || null,
      patient_name: formData.patientName,
      vaccine_name: formData.vaccineName,
      vaccine_code: formData.vaccineCode || null,
      dose_number: parseInt(formData.doseNumber) || 1,
      administered_date: formData.administeredDate,
      expiration_date: formData.expirationDate || null,
      lot_number: formData.lotNumber || null,
      manufacturer: formData.manufacturer || null,
      site: formData.site || null,
      route: formData.route || null,
      administering_provider: formData.administeringProvider || null,
      notes: formData.notes || null,
      next_dose_due: formData.nextDoseDue || null,
    };

    if (isNew) {
      const { data, error } = await api.from('immunizations').insert(immunizationData).select().single();
      if (error) {
        toast.error("Failed to add immunization");
        console.error(error);
      } else {
        await logAction({
          action: 'create',
          tableName: 'immunizations',
          recordId: data?.id,
          patientId: formData.patientId || undefined,
          patientName: formData.patientName,
          newValues: immunizationData,
        });
        toast.success("Immunization recorded");
        onBack();
      }
    } else if (immunization) {
      const { error } = await api.from('immunizations').update(immunizationData).eq('id', immunization.id);
      if (error) {
        toast.error("Failed to update immunization");
        console.error(error);
      } else {
        await logAction({
          action: 'update',
          tableName: 'immunizations',
          recordId: immunization.id,
          patientId: formData.patientId || undefined,
          patientName: formData.patientName,
          newValues: immunizationData,
        });
        toast.success("Immunization updated");
        onBack();
      }
    }
  };

  const handleDelete = async () => {
    if (!immunization) return;
    const { error } = await api.from('immunizations').delete().eq('id', immunization.id);
    if (error) {
      toast.error("Failed to delete immunization");
    } else {
      await logAction({
        action: 'delete',
        tableName: 'immunizations',
        recordId: immunization.id,
        patientId: immunization.patientId,
        patientName: immunization.patientName,
      });
      toast.success("Immunization deleted");
      onBack();
    }
  };

  return (
    <div className="flex-1 flex flex-col p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack}>
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold text-foreground">
              {isNew ? "Add Immunization" : "Edit Immunization"}
            </h1>
            <p className="text-muted-foreground">
              {isNew ? "Record a new vaccine administration" : "Update immunization details"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!isNew && (
            <Button variant="ghost" size="icon" onClick={handleDelete} className="text-destructive hover:text-destructive">
              <Trash2 className="w-5 h-5" />
            </Button>
          )}
          <Button variant="medical" onClick={handleSave}>
            <Save className="w-4 h-4 mr-2" />
            {isNew ? "Save" : "Update"}
          </Button>
        </div>
      </div>

      <div className="max-w-3xl space-y-6">
        {/* Patient Info */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Patient Information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Select Patient</Label>
                <Select value={formData.patientId} onValueChange={handlePatientSelect}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose patient..." />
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
                <Label>Or Enter Name *</Label>
                <Input
                  placeholder="Patient name"
                  value={formData.patientName}
                  onChange={(e) => setFormData(prev => ({ ...prev, patientName: e.target.value }))}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Vaccine Details */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Syringe className="w-5 h-5 text-primary" />
              Vaccine Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Quick Select Vaccine</Label>
                <Select onValueChange={handleVaccineSelect}>
                  <SelectTrigger>
                    <SelectValue placeholder="Common vaccines..." />
                  </SelectTrigger>
                  <SelectContent>
                    {COMMON_VACCINES.map((vaccine) => (
                      <SelectItem key={vaccine.code} value={vaccine.name}>
                        {vaccine.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Vaccine Name *</Label>
                <Input
                  placeholder="Enter vaccine name"
                  value={formData.vaccineName}
                  onChange={(e) => setFormData(prev => ({ ...prev, vaccineName: e.target.value }))}
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label>{jurisdiction === 'CA' ? (/^\d{5}$/.test(formData.vaccineCode) ? 'Saved CPT code' : 'OHIP physician fee code') : 'Procedure code'}</Label>
                {jurisdiction === 'CA'
                  ? <OhipCodeInput kind="fee" value={formData.vaccineCode} onChange={vaccineCode => setFormData(prev => ({ ...prev, vaccineCode }))} />
                  : <Input value={formData.vaccineCode} onChange={e => setFormData(prev => ({ ...prev, vaccineCode: e.target.value }))} />}
              </div>
              <div className="space-y-2">
                <Label>Dose Number</Label>
                <Input
                  type="number"
                  min="1"
                  value={formData.doseNumber}
                  onChange={(e) => setFormData(prev => ({ ...prev, doseNumber: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label>Administered Date *</Label>
                <Input
                  type="date"
                  value={formData.administeredDate}
                  onChange={(e) => setFormData(prev => ({ ...prev, administeredDate: e.target.value }))}
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label>Lot Number</Label>
                <Input
                  placeholder="Lot #"
                  value={formData.lotNumber}
                  onChange={(e) => setFormData(prev => ({ ...prev, lotNumber: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label>Manufacturer</Label>
                <Input
                  placeholder="e.g., Pfizer"
                  value={formData.manufacturer}
                  onChange={(e) => setFormData(prev => ({ ...prev, manufacturer: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label>Expiration Date</Label>
                <Input
                  type="date"
                  value={formData.expirationDate}
                  onChange={(e) => setFormData(prev => ({ ...prev, expirationDate: e.target.value }))}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Administration Details */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Administration Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label>Injection Site</Label>
                <Select
                  value={formData.site}
                  onValueChange={(v: Immunization['site']) => setFormData(prev => ({ ...prev, site: v }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select site" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="left-arm">Left Arm</SelectItem>
                    <SelectItem value="right-arm">Right Arm</SelectItem>
                    <SelectItem value="left-thigh">Left Thigh</SelectItem>
                    <SelectItem value="right-thigh">Right Thigh</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Route</Label>
                <Select
                  value={formData.route}
                  onValueChange={(v: Immunization['route']) => setFormData(prev => ({ ...prev, route: v }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select route" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="intramuscular">Intramuscular (IM)</SelectItem>
                    <SelectItem value="subcutaneous">Subcutaneous (SC)</SelectItem>
                    <SelectItem value="intradermal">Intradermal (ID)</SelectItem>
                    <SelectItem value="oral">Oral</SelectItem>
                    <SelectItem value="intranasal">Intranasal</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Administering Provider</Label>
                <Input
                  placeholder="Provider name"
                  value={formData.administeringProvider}
                  onChange={(e) => setFormData(prev => ({ ...prev, administeringProvider: e.target.value }))}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Next Dose Due (if series)</Label>
              <Input
                type="date"
                value={formData.nextDoseDue}
                onChange={(e) => setFormData(prev => ({ ...prev, nextDoseDue: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea
                placeholder="Additional notes or reactions..."
                value={formData.notes}
                onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
                rows={3}
              />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
