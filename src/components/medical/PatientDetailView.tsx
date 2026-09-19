import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Save, User, AlertTriangle, Pill, History, Clock, FileDown, Bell, Brain, MessageSquare, CreditCard, Sparkles, Archive, BookOpen, RotateCcw, Shield } from 'lucide-react';
import { buildPatientAccessBundle, downloadAccessBundle } from '@/utils/patientAccessExport';
import { PreChartBriefDialog } from './PreChartBriefDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Patient, PatientNote, LabResult, Prescription } from '@/types/medical';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useAuditLog } from '@/hooks/useAuditLog';
import { useClinicalAlerts } from '@/hooks/useClinicalAlerts';
import { PatientTimeline } from './PatientTimeline';
import { ClinicalAlertsWidget } from './ClinicalAlertsWidget';
import { AIInsightsPanel } from './AIInsightsPanel';
import { PatientPhotoUpload } from './PatientPhotoUpload';
import { PatientCommunicationLog } from './PatientCommunicationLog';
import { PatientInsuranceView } from './PatientInsuranceView';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { generatePatientSummaryPdf } from '@/utils/pdfGenerator';
import { PatientAiConsent } from './PatientAiConsent';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface PatientDetailViewProps {
  patient: Patient | null;
  onBack: () => void;
  isNew?: boolean;
  onOpenEvidence?: (patientId: string, patientLabel: string, question: string) => void;
  /** Opens a clinical note the pre-visit brief points at. */
  onOpenNote?: (noteId: string) => void;
}

export function PatientDetailView({ patient, onBack, isNew = false, onOpenEvidence, onOpenNote }: PatientDetailViewProps) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const { logAction } = useAuditLog();
  const { criticalCount, warningCount } = useClinicalAlerts(patient?.id);
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    dateOfBirth: '',
    gender: '',
    phone: '',
    email: '',
    address: '',
    allergies: '',
    medicalHistory: '',
    currentMedications: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    photoUrl: '',
  });
  const [showArchiveDialog, setShowArchiveDialog] = useState(false);
  const [archiveReason, setArchiveReason] = useState('Chart no longer active');
  const [retentionUntil, setRetentionUntil] = useState(
    patient?.retentionUntil ? patient.retentionUntil.toISOString().split('T')[0] : '',
  );

  useEffect(() => {
    setRetentionUntil(patient?.retentionUntil ? patient.retentionUntil.toISOString().split('T')[0] : '');
  }, [patient?.id, patient?.retentionUntil]);

  useEffect(() => {
    if (patient) {
      setFormData({
        firstName: patient.firstName,
        lastName: patient.lastName,
        dateOfBirth: patient.dateOfBirth ? patient.dateOfBirth.toISOString().split('T')[0] : '',
        gender: patient.gender || '',
        phone: patient.phone || '',
        email: patient.email || '',
        address: patient.address || '',
        allergies: patient.allergies.join(', '),
        medicalHistory: patient.medicalHistory.join('\n'),
        currentMedications: patient.currentMedications.join('\n'),
        emergencyContactName: patient.emergencyContactName || '',
        emergencyContactPhone: patient.emergencyContactPhone || '',
        photoUrl: (patient as any).photoUrl || '',
      });
    } else {
      setFormData({
        firstName: '',
        lastName: '',
        dateOfBirth: '',
        gender: '',
        phone: '',
        email: '',
        address: '',
        allergies: '',
        medicalHistory: '',
        currentMedications: '',
        emergencyContactName: '',
        emergencyContactPhone: '',
        photoUrl: '',
      });
    }
  }, [patient]);

  const handleSave = async () => {
    if (!user) return;
    if (!formData.firstName.trim() || !formData.lastName.trim()) {
      toast({
        title: ui("Missing Information"),
        description: ui("Please fill in first and last name."),
        variant: 'destructive',
      });
      return;
    }

    const patientData = {
      physician_id: user.id,
      first_name: formData.firstName.trim(),
      last_name: formData.lastName.trim(),
      date_of_birth: formData.dateOfBirth || null,
      gender: formData.gender || null,
      phone: formData.phone || null,
      email: formData.email || null,
      address: formData.address || null,
      allergies: formData.allergies.split(',').map(a => a.trim()).filter(Boolean),
      medical_history: formData.medicalHistory.split('\n').map(h => h.trim()).filter(Boolean),
      current_medications: formData.currentMedications.split('\n').map(m => m.trim()).filter(Boolean),
      emergency_contact_name: formData.emergencyContactName || null,
      emergency_contact_phone: formData.emergencyContactPhone || null,
      photo_url: formData.photoUrl || null,
    };

    if (isNew) {
      const { data, error } = await supabase.from('patients').insert(patientData).select().single();
      if (error) {
        toast({ title: ui("Error"), description: ui("Failed to create patient."), variant: 'destructive' });
        return;
      }
      await logAction({
        action: 'create',
        tableName: 'patients',
        recordId: data?.id,
        patientId: data?.id,
        patientName: `${formData.firstName} ${formData.lastName}`,
        newValues: patientData,
      });
      toast({ title: ui('Patient Created'), description: ui('{name} added.', { name: `${formData.firstName} ${formData.lastName}` }) });
    } else if (patient) {
      const { error } = await supabase.from('patients').update(patientData).eq('id', patient.id);
      if (error) {
        toast({ title: ui("Error"), description: ui("Failed to update patient."), variant: 'destructive' });
        return;
      }
      await logAction({
        action: 'update',
        tableName: 'patients',
        recordId: patient.id,
        patientId: patient.id,
        patientName: `${formData.firstName} ${formData.lastName}`,
        oldValues: { firstName: patient.firstName, lastName: patient.lastName },
        newValues: patientData,
      });
      toast({ title: ui("Patient Updated"), description: ui("Patient information saved.") });
    }
    onBack();
  };

  const handleArchive = async () => {
    if (!patient) return;
    if (patient.legalHold) {
      toast({ title: ui("Legal hold"), description: ui("Release the hold before archiving."), variant: 'destructive' });
      return;
    }
    if (archiveReason.trim().length < 3) {
      toast({ title: ui("Reason required"), description: ui("Give a reason of at least three characters."), variant: 'destructive' });
      return;
    }
    const { error } = await supabase.rpc('archive_patients', {
      p_ids: [patient.id],
      p_reason: archiveReason.trim(),
      p_idempotency_key: crypto.randomUUID(),
    });
    if (error) {
      toast({ title: ui("Could not archive this patient"), description: error.message, variant: 'destructive' });
      return;
    }
    await logAction({
      action: 'update',
      tableName: 'patients',
      recordId: patient.id,
      patientId: patient.id,
      patientName: `${patient.firstName} ${patient.lastName}`,
      newValues: { archived: true, reason: archiveReason.trim() },
    });
    toast({ title: ui("Patient archived"), description: ui("The chart is inactive. Clinical history is still here.") });
    setShowArchiveDialog(false);
    onBack();
  };

  const handleReactivate = async () => {
    if (!patient) return;
    const { error } = await supabase.rpc('reactivate_patient', { p_id: patient.id });
    if (error) {
      toast({ title: ui("Could not reactivate"), description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: ui("Patient reactivated") });
    onBack();
  };

  const handleLegalHold = async (held: boolean) => {
    if (!patient) return;
    const { error } = await supabase.rpc('set_patient_legal_hold', {
      p_id: patient.id,
      p_held: held,
      p_retention_until: retentionUntil || null,
    });
    if (error) {
      toast({ title: ui("Could not update legal hold"), description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: held ? ui("Legal hold on") : ui("Legal hold off") });
    onBack();
  };

  const handleExportPdf = async () => {
    if (!patient || !user) return;

    // Fetch related data for the patient
    const [notesRes, labsRes, rxRes, profileRes] = await Promise.all([
      supabase.from('patient_notes').select('*').eq('patient_id', patient.id).order('created_at', { ascending: false }),
      supabase.from('lab_results').select('*').eq('patient_id', patient.id).order('test_date', { ascending: false }),
      supabase.from('prescriptions').select('*').eq('patient_id', patient.id).order('created_at', { ascending: false }),
      supabase.from('profiles').select('full_name').eq('user_id', user.id).maybeSingle(),
    ]);

    const notes: PatientNote[] = (notesRes.data || []).map(n => ({
      id: n.id,
      patientId: n.patient_id,
      patientName: n.patient_name,
      chiefComplaint: n.chief_complaint,
      diagnosis: n.diagnosis,
      treatmentPlan: n.treatment_plan,
      notes: n.notes,
      followUpDate: n.follow_up_date ? new Date(n.follow_up_date) : undefined,
      createdAt: new Date(n.created_at),
      updatedAt: new Date(n.updated_at),
    }));

    const labResults: LabResult[] = (labsRes.data || []).map(l => ({
      id: l.id,
      patientId: l.patient_id,
      patientName: l.patient_name,
      testName: l.test_name,
      testCategory: l.test_category,
      value: l.value,
      unit: l.unit,
      referenceRange: l.reference_range,
      isAbnormal: l.is_abnormal,
      testDate: new Date(l.test_date),
      notes: l.notes,
      releasedToPatient: (l as { released_to_patient?: boolean }).released_to_patient ?? false,
      createdAt: new Date(l.created_at),

    }));

    const prescriptions: Prescription[] = (rxRes.data || []).map(p => ({
      id: p.id,
      patientId: p.patient_id,
      patientName: p.patient_name,
      medicationName: p.medication_name,
      dosage: p.dosage,
      frequency: p.frequency,
      duration: p.duration,
      quantity: p.quantity,
      refills: p.refills ?? 0,
      instructions: p.instructions,
      warnings: p.warnings,
      createdAt: new Date(p.created_at),
    }));

    generatePatientSummaryPdf({
      patient,
      notes,
      labResults,
      prescriptions,
      physicianName: profileRes.data?.full_name || 'Physician',
    });

    await logAction({
      action: 'export',
      tableName: 'patients',
      recordId: patient.id,
      patientId: patient.id,
      patientName: `${patient.firstName} ${patient.lastName}`,
    });

    toast({ title: ui("PDF Generated"), description: ui("Patient summary opened in new tab.") });
  };

  const alertCount = criticalCount + warningCount;

  // Look for an upcoming appointment so we can offer the pre-chart brief in the header
  const [upcomingApptId, setUpcomingApptId] = useState<string | null>(null);
  const [briefOpen, setBriefOpen] = useState(false);
  const [exportingRecord, setExportingRecord] = useState(false);
  const exportContext = `${user?.id ?? ''}:${patient?.id ?? ''}`;
  const currentExportContext = useRef(exportContext);
  currentExportContext.current = exportContext;
  useEffect(() => () => { currentExportContext.current = ''; }, []);
  useEffect(() => {
    if (!patient || !user) { setUpcomingApptId(null); return; }
    (async () => {
      const { data } = await supabase
        .from('appointments')
        .select('id')
        .eq('patient_id', patient.id)
        .eq('physician_id', user.id)
        .gte('scheduled_at', new Date().toISOString())
        .lte('scheduled_at', new Date(Date.now() + 1000 * 60 * 60 * 48).toISOString())
        .order('scheduled_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      setUpcomingApptId(data?.id ?? null);
    })();
  }, [patient, user]);

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header */}
      <div className="flex flex-col gap-3 p-4 md:p-6 border-b border-border sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <Button variant="ghost" size="icon" onClick={onBack} aria-label={ui("Back")} className="touch-target shrink-0">
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <h1 className="text-xl font-semibold text-foreground">
            {isNew ? ui("New Patient") : ui("Edit Patient")}
          </h1>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {!isNew && patient && (
            <>
              {upcomingApptId && (
                <Button variant="outline" onClick={() => setBriefOpen(true)} className="text-primary border-primary/40">
                  <Sparkles className="w-4 h-4 mr-2" />{ui("Pre-chart brief")}</Button>
              )}
              {onOpenEvidence && (
                <Button
                  variant="outline"
                  onClick={() =>
                    onOpenEvidence(
                      patient.id,
                      `${patient.firstName} ${patient.lastName}`,
                      "What does the latest evidence say for this patient's active problems and current medications? Highlight guideline-directed therapies, monitoring gaps, and any drug-condition or drug-drug considerations.",
                    )
                  }
                >
                  <BookOpen className="w-4 h-4 mr-2" />{ui("Evidence for this patient")}</Button>
              )}
              <Button variant="outline" onClick={handleExportPdf}>
                <FileDown className="w-4 h-4 mr-2" />{ui("Export PDF")}</Button>
              <Button
                variant="outline"
                disabled={exportingRecord}
                onClick={async () => {
                  if (!patient || exportingRecord) return;
                  setExportingRecord(true);
                  try {
                    const bundle = await buildPatientAccessBundle(patient.id);
                    // A late answer must not download a previous chart after
                    // navigation, unmount, or a change of signed-in clinician.
                    if (currentExportContext.current !== exportContext) return;
                    downloadAccessBundle(bundle);
                    toast({ title: ui("Record export prepared"), description: ui("JSON and summary downloads requested. Check your downloads; attachment contents are not included.") });
                  } catch (error) {
                    toast({ title: ui("Record not exported"), description: error instanceof Error ? error.message : ui("Please retry."), variant: 'destructive' });
                  } finally { setExportingRecord(false); }
                }}
                title={ui('Export patient-access bundle')}
              >
                <Archive className="w-4 h-4 mr-2" />{ui(exportingRecord ? "Preparing export…" : "Export record bundle")}</Button>
              {patient.archivedAt ? (
                <Button variant="outline" onClick={handleReactivate}>
                  <RotateCcw className="w-4 h-4 mr-2" />{ui("Reactivate")}</Button>
              ) : (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setShowArchiveDialog(true)}
                  className="text-destructive hover:text-destructive"
                  title={ui("Archive patient")}
                >
                  <Archive className="w-5 h-5" />
                </Button>
              )}
            </>
          )}
          <Button variant="medical" onClick={handleSave} className="min-h-11">
            <Save className="w-4 h-4" />{ui("Save")}</Button>
        </div>
      </div>

      {!isNew && patient?.archivedAt && (
        <div className="mx-6 mt-4 rounded-lg border border-border bg-muted/40 p-3 text-sm">
          {ui('This chart is archived. Clinical history is still here. Reactivate to put them back on the active list.')}
          {patient.archiveReason && <span translate="no"> ({patient.archiveReason})</span>}
        </div>
      )}
      {!isNew && patient?.legalHold && (
        <div className="mx-6 mt-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm">{ui("Legal hold is on. This chart cannot be archived until the hold is released.")}</div>
      )}

      {/* Tabs for Details / Timeline */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6 scrollbar-thin">
        <div className="max-w-2xl mx-auto">
          <Tabs defaultValue="details" className="w-full">
            <TabsList className="mb-6 h-auto flex-wrap">
              <TabsTrigger value="details" className="flex items-center gap-2">
                <User className="w-4 h-4" />{ui("Details")}</TabsTrigger>
              {!isNew && patient && (
                <>
                  <TabsTrigger value="alerts" className="flex items-center gap-2">
                    <Bell className="w-4 h-4" />{ui("Alerts")}{alertCount > 0 && (
                      <Badge variant="destructive" className="ml-1 h-5 px-1.5 text-xs">
                        {alertCount}
                      </Badge>
                    )}
                  </TabsTrigger>
                  <TabsTrigger value="timeline" className="flex items-center gap-2">
                    <Clock className="w-4 h-4" />{ui("Timeline")}</TabsTrigger>
                  <TabsTrigger value="communications" className="flex items-center gap-2">
                    <MessageSquare className="w-4 h-4" />{ui("Communications")}</TabsTrigger>
                  <TabsTrigger value="ai-insights" className="flex items-center gap-2">
                    <Brain className="w-4 h-4" />{ui("AI Insights")}</TabsTrigger>
                  <TabsTrigger value="insurance" className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4" />{ui("Insurance")}</TabsTrigger>
                </>
              )}
            </TabsList>

            <TabsContent value="details" className="space-y-6">
              {!isNew && patient && (
                <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
                  <div className="flex items-center gap-3">
                    <Shield className="w-5 h-5 text-muted-foreground" />
                    <h2 className="font-medium text-foreground">{ui("Retention and legal hold")}</h2>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="retention-until">{ui("Retain until")}</Label>
                    <Input
                      id="retention-until"
                      type="date"
                      value={retentionUntil}
                      onChange={(e) => setRetentionUntil(e.target.value)}
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => handleLegalHold(!patient.legalHold)}>
                      {patient.legalHold ? ui("Release legal hold") : ui("Place legal hold")}
                    </Button>
                  </div>
                </div>
              )}
              {/* Basic Info */}
              <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                    <User className="w-5 h-5 text-accent-foreground" />
                  </div>
                  <h2 className="font-medium text-foreground">{ui("Basic Information")}</h2>
                </div>

                {/* Photo Upload */}
                <div className="pb-4 border-b border-border">
                  <Label className="mb-2 block">{ui("Patient Photo")}</Label>
                  <PatientPhotoUpload
                    patientId={patient?.id}
                    currentPhotoUrl={formData.photoUrl}
                    patientName={`${formData.firstName} ${formData.lastName}`}
                    onPhotoChange={(url) => setFormData({ ...formData, photoUrl: url || '' })}
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="firstName">{ui("First Name *")}</Label>
                    <Input id="firstName" value={formData.firstName} onChange={(e) => setFormData({ ...formData, firstName: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="lastName">{ui("Last Name *")}</Label>
                    <Input id="lastName" value={formData.lastName} onChange={(e) => setFormData({ ...formData, lastName: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="dob">{ui("Date of Birth")}</Label>
                    <Input id="dob" type="date" value={formData.dateOfBirth} onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="gender">{ui("Gender")}</Label>
                    <Select value={formData.gender} onValueChange={(v) => setFormData({ ...formData, gender: v })}>
                      <SelectTrigger><SelectValue placeholder={ui("Select...")} /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Male">{ui("Male")}</SelectItem>
                        <SelectItem value="Female">{ui("Female")}</SelectItem>
                        <SelectItem value="Other">{ui("Other")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="phone">{ui("Phone")}</Label>
                    <Input id="phone" value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="email">{ui("Email")}</Label>
                    <Input id="email" type="email" value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="address">{ui("Address")}</Label>
                  <Input id="address" value={formData.address} onChange={(e) => setFormData({ ...formData, address: e.target.value })} />
                </div>
              </div>

              {!isNew && patient && <PatientAiConsent patientId={patient.id} />}

              {/* Allergies */}
              <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-10 h-10 rounded-lg bg-destructive/10 flex items-center justify-center">
                    <AlertTriangle className="w-5 h-5 text-destructive" />
                  </div>
                  <h2 className="font-medium text-foreground">{ui("Allergies")}</h2>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="allergies">{ui("Known Allergies (comma-separated)")}</Label>
                  <Input id="allergies" value={formData.allergies} onChange={(e) => setFormData({ ...formData, allergies: e.target.value })} placeholder={ui('Allergies, separated by commas')} />
                </div>
              </div>

              {/* Medical History */}
              <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                    <History className="w-5 h-5 text-accent-foreground" />
                  </div>
                  <h2 className="font-medium text-foreground">{ui("Medical History")}</h2>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="history">{ui("Conditions (one per line)")}</Label>
                  <Textarea id="history" value={formData.medicalHistory} onChange={(e) => setFormData({ ...formData, medicalHistory: e.target.value })} placeholder={ui('Conditions, one per line')} className="min-h-[100px]" />
                </div>
              </div>

              {/* Current Medications */}
              <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Pill className="w-5 h-5 text-primary" />
                  </div>
                  <h2 className="font-medium text-foreground">{ui("Current Medications")}</h2>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="meds">{ui("Medications (one per line)")}</Label>
                  <Textarea id="meds" value={formData.currentMedications} onChange={(e) => setFormData({ ...formData, currentMedications: e.target.value })} placeholder={ui('Medication, dose and frequency, one per line')} className="min-h-[100px]" />
                </div>
              </div>

              {/* Emergency Contact */}
              <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
                <h2 className="font-medium text-foreground">{ui("Emergency Contact")}</h2>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="ecName">{ui("Name")}</Label>
                    <Input id="ecName" value={formData.emergencyContactName} onChange={(e) => setFormData({ ...formData, emergencyContactName: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ecPhone">{ui("Phone")}</Label>
                    <Input id="ecPhone" value={formData.emergencyContactPhone} onChange={(e) => setFormData({ ...formData, emergencyContactPhone: e.target.value })} />
                  </div>
                </div>
              </div>
            </TabsContent>

            {!isNew && patient && (
              <>
                <TabsContent value="alerts">
                  <ClinicalAlertsWidget patientId={patient.id} />
                </TabsContent>
                <TabsContent value="timeline">
                  <PatientTimeline 
                    patientId={patient.id} 
                    patientName={`${patient.firstName} ${patient.lastName}`} 
                  />
                </TabsContent>
                <TabsContent value="communications">
                  <PatientCommunicationLog 
                    patientId={patient.id}
                    patientName={`${patient.firstName} ${patient.lastName}`}
                  />
                </TabsContent>
                <TabsContent value="ai-insights">
                  <AIInsightsPanel 
                    patient={{
                      id: patient.id,
                      name: `${patient.firstName} ${patient.lastName}`,
                      age: patient.dateOfBirth 
                        ? Math.floor((Date.now() - patient.dateOfBirth.getTime()) / (365.25 * 24 * 60 * 60 * 1000))
                        : undefined,
                      gender: patient.gender,
                      allergies: patient.allergies,
                      medications: patient.currentMedications,
                      problems: patient.medicalHistory,
                    }}
                  />
                </TabsContent>
                <TabsContent value="insurance">
                  <PatientInsuranceView 
                    patientId={patient.id}
                    patientName={`${patient.firstName} ${patient.lastName}`}
                  />
                </TabsContent>
              </>
            )}
          </Tabs>
        </div>
      </div>
      {upcomingApptId && (
        <PreChartBriefDialog
          open={briefOpen}
          onOpenChange={setBriefOpen}
          appointmentId={upcomingApptId}
          patientName={patient ? `${patient.firstName} ${patient.lastName}` : undefined}
          onOpenNote={onOpenNote}
        />
      )}
      <AlertDialog open={showArchiveDialog} onOpenChange={setShowArchiveDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ui("Archive this patient?")}</AlertDialogTitle>
            <AlertDialogDescription>{ui("The chart becomes inactive. Notes, prescriptions, and visits stay on the record. This is not a deletion.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="patient-archive-reason">{ui("Reason")}</Label>
            <Input
              id="patient-archive-reason"
              value={archiveReason}
              onChange={(e) => setArchiveReason(e.target.value)}
              placeholder={ui("Why this chart is inactive")}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{ui("Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleArchive}>{ui("Archive")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
