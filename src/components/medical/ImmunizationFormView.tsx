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
import { clinicTodayDate } from "@/lib/followUpDates";
import { checkImmunizationDates } from "@/lib/immunizationDates";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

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
  const { logAction } = useAuditLog();
  const [formData, setFormData] = useState({
    patientId: "",
    patientName: "",
    vaccineName: "",
    vaccineCode: "",
    doseNumber: "1",
    administeredDate: clinicTodayDate(),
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
        vaccineCode: vaccine.code,
      }));
    }
  };

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dateCheck = checkImmunizationDates({
    administered: formData.administeredDate,
    nextDoseDue: formData.nextDoseDue,
    lotExpiration: formData.expirationDate,
  }, clinicTodayDate());

  const handleSave = async () => {
    if (!user || saving) return;
    if (!formData.patientName.trim() || !formData.vaccineName.trim() || !formData.administeredDate) {
      toast.error("Please fill in required fields");
      return;
    }
    if (dateCheck.errors.length > 0) {
      toast.error(dateCheck.errors[0]);
      return;
    }

    const immunizationData = {
      physician_id: user.id,
      patient_id: formData.patientId || null,
      patient_name: formData.patientName.trim(),
      vaccine_name: formData.vaccineName.trim(),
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

    setSaving(true);
    try {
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
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!immunization || saving) return;
    setSaving(true);
    const { error } = await api.from('immunizations').delete().eq('id', immunization.id);
    setSaving(false);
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
    <div className="flex-1 flex flex-col p-4 sm:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back">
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
            <Button variant="ghost" size="icon" onClick={() => setConfirmDelete(true)} disabled={saving} aria-label="Delete immunization" className="text-destructive hover:text-destructive">
              <Trash2 className="w-5 h-5" />
            </Button>
          )}
          <Button variant="medical" onClick={handleSave} disabled={saving}>
            <Save className="w-4 h-4 mr-2" />
            {isNew ? "Save" : "Update"}
          </Button>
        </div>
      </div>

      <div className="max-w-3xl space-y-6">
        {(dateCheck.errors.length > 0 || dateCheck.warnings.length > 0) && (
          <div role="alert" className="rounded-lg border border-warning bg-warning/10 p-3 text-sm space-y-1">
            {[...dateCheck.errors, ...dateCheck.warnings].map((message) => <p key={message}>{message}</p>)}
          </div>
        )}
        {/* Patient Info */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Patient Information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Select Patient</Label>
                <Select value={formData.patientId} onValueChange={handlePatientSelect}>
                  <SelectTrigger aria-label="Select Patient">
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
                <Label htmlFor="imm-patient-name">Or Enter Name *</Label>
                <Input
                  id="imm-patient-name"
                  placeholder="Patient name"
                  value={formData.patientName}
                  // Typing a different name unlinks the chart, so a record can
                  // never carry one patient's name and another patient's id.
                  onChange={(e) => setFormData(prev => ({ ...prev, patientId: "", patientName: e.target.value }))}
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Quick Select Vaccine</Label>
                <Select onValueChange={handleVaccineSelect}>
                  <SelectTrigger aria-label="Quick Select Vaccine">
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
                <Label htmlFor="imm-vaccine-name">Vaccine Name *</Label>
                <Input
                  id="imm-vaccine-name"
                  placeholder="Enter vaccine name"
                  value={formData.vaccineName}
                  onChange={(e) => setFormData(prev => ({ ...prev, vaccineName: e.target.value }))}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="imm-code">CPT Code</Label>
                <Input
                  id="imm-code"
                  placeholder="e.g., 90686"
                  value={formData.vaccineCode}
                  onChange={(e) => setFormData(prev => ({ ...prev, vaccineCode: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="imm-dose">Dose Number</Label>
                <Input
                  id="imm-dose"
                  type="number"
                  min="1"
                  value={formData.doseNumber}
                  onChange={(e) => setFormData(prev => ({ ...prev, doseNumber: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="imm-administered">Administered Date *</Label>
                <Input
                  id="imm-administered"
                  max={clinicTodayDate()}
                  type="date"
                  value={formData.administeredDate}
                  onChange={(e) => setFormData(prev => ({ ...prev, administeredDate: e.target.value }))}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label htmlFor="imm-lot">Lot Number</Label>
                <Input
                  id="imm-lot"
                  placeholder="Lot #"
                  value={formData.lotNumber}
                  onChange={(e) => setFormData(prev => ({ ...prev, lotNumber: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="imm-manufacturer">Manufacturer</Label>
                <Input
                  id="imm-manufacturer"
                  placeholder="e.g., Pfizer"
                  value={formData.manufacturer}
                  onChange={(e) => setFormData(prev => ({ ...prev, manufacturer: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="imm-expiration">Expiration Date</Label>
                <Input
                  id="imm-expiration"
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
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label>Injection Site</Label>
                <Select
                  value={formData.site}
                  onValueChange={(v: Immunization['site']) => setFormData(prev => ({ ...prev, site: v }))}
                >
                  <SelectTrigger aria-label="Injection Site">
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
                  <SelectTrigger aria-label="Route">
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
                <Label htmlFor="imm-provider">Administering Provider</Label>
                <Input
                  id="imm-provider"
                  placeholder="Provider name"
                  value={formData.administeringProvider}
                  onChange={(e) => setFormData(prev => ({ ...prev, administeringProvider: e.target.value }))}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="imm-next-dose">Next Dose Due (if series)</Label>
              <Input
                id="imm-next-dose"
                min={formData.administeredDate || undefined}
                type="date"
                value={formData.nextDoseDue}
                onChange={(e) => setFormData(prev => ({ ...prev, nextDoseDue: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="imm-notes">Notes</Label>
              <Textarea
                id="imm-notes"
                placeholder="Additional notes or reactions..."
                value={formData.notes}
                onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
                rows={3}
              />
            </div>
          </CardContent>
        </Card>
      </div>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this immunization record?</AlertDialogTitle>
            <AlertDialogDescription>
              {formData.vaccineName} given to {formData.patientName} on {formData.administeredDate} will be removed from the record. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDelete()} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
