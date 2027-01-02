import { practiceFeatures } from '@/lib/jurisdiction';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useGuardedState } from '@/hooks/useGuardedState';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { useState, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { ArrowLeft, Save, User, AlertTriangle, Pill, History, Clock, FileDown, Bell, Brain, MessageSquare, CreditCard, Sparkles, Archive, BookOpen, RotateCcw, Shield, Stethoscope, Calendar } from 'lucide-react';
import { addDays } from 'date-fns';
import { clinicToday } from '@/lib/clinicTime';
import { BookAppointmentDialog } from './BookAppointmentDialog';
import { buildPatientAccessBundle, downloadAccessBundle } from '@/utils/patientAccessExport';
import { PreChartBriefDialog } from './PreChartBriefDialog';
import { ChartRegimenRecorder } from './ChartRegimenRecorder';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Patient, PatientNote, LabResult, Prescription } from '@/types/medical';
import { parseCalendarDate, ageFromCalendarDate } from '@/lib/calendarDate';
import { buildPatientWrite, formFromPatient, healthCardProblem, type PatientFormState } from '@/lib/patientForm';
import { usePracticeJurisdiction } from '@/hooks/usePracticeJurisdiction';
import { usDate, validNanp, validState, validZip } from '@/lib/usFormats';
import { PROVINCES } from '@/lib/provinces';
import { isViewEnabled } from '@/lib/viewReadiness';
import { useAiClinicalFunctions } from '@/hooks/useAiClinicalFunctions';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useAuditLog } from '@/hooks/useAuditLog';
import { useClinicalAlerts } from '@/hooks/useClinicalAlerts';
import { PatientTimeline } from './PatientTimeline';
import { ChartLetterHistory } from './ChartLetterHistory';
import { ConnectedClinicalWorkflows } from './ConnectedClinicalWorkflows';
import { ContinuityTimelinePanel } from './ContinuityReview';
import type { WorkbenchEditorSeed } from '@/lib/clinicalWorkbench';
import { ClinicalCourse } from './ClinicalCourse';
import { DecisionMemoryRecall } from './DecisionMemoryRecall';
import { ClinicalAlertsWidget } from './ClinicalAlertsWidget';
import { AIInsightsPanel } from './AIInsightsPanel';
import { PatientPhotoUpload } from './PatientPhotoUpload';
import { PatientCommunicationLog } from './PatientCommunicationLog';
import { PatientInsuranceView } from './PatientInsuranceView';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { generatePatientSummaryPdf } from '@/utils/pdfGenerator';
import { PatientAiConsent } from './PatientAiConsent';
import { PatientScreeningResults } from './PatientScreeningResults';
import { ConsentDirectiveBanner } from './ConsentDirectiveBanner';
import { OrderSetFireDialog } from './OrderSetFireDialog';
import { addedProblems } from '@/lib/orderBundles';
import { findAutoFireOffer, type AutoFireOffer } from '@/lib/orderSetAutoFire';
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
  onOpenLetter?: (kind: 'referral_letter' | 'work_note') => void;
  onOpenWorkbenchDraft?: (seed:WorkbenchEditorSeed)=>void;
  /** Opens the scribe for this chart, bound to today's visit when there is one. */
  onDocumentVisit?: () => void;
}

/** What a save left behind: the chart's id, and the problems it newly lists. */
interface SavedChart {
  id: string | undefined;
  added: string[];
}

export function PatientDetailView({ patient, onBack, isNew = false, onOpenEvidence, onOpenNote, onOpenLetter,onOpenWorkbenchDraft, onDocumentVisit }: PatientDetailViewProps) {
  const ui = useUiTranslation();
  const us = practiceFeatures(usePracticeJurisdiction().code).usesUsDemographics;
  const [activeTab,setActiveTab]=useGuardedState('details');
  const { user } = useAuth();
  const { toast } = useToast();
  const { logAction } = useAuditLog();
  // One list for the tab's badge and the tab itself: two copies drifted apart
  // as soon as an alert was dismissed in one of them. Nothing to load for a
  // chart that does not exist yet.
  const alertsState = useClinicalAlerts(patient?.id, { enabled: Boolean(patient?.id) });
  const { criticalCount, warningCount } = alertsState;
  // The clinical-decision functions (treatment suggestions) are off in the
  // pilot; the server answers them with 403. Offered only when it says they run.
  const aiClinicalFunctions = useAiClinicalFunctions();
  const [formData, setFormData] = useState<PatientFormState>(() => formFromPatient(patient));
  const [showArchiveDialog, setShowArchiveDialog] = useState(false);
  const [archiveReason, setArchiveReason] = useState('Chart no longer active');
  const [autoFireOffer, setAutoFireOffer] = useState<(AutoFireOffer & { patientId: string; patientName: string }) | null>(null);

  /** The form as the chart last had it, so that "changed" means changed since then. */
  const savedForm = useRef<PatientFormState>(formFromPatient(patient));
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const formAbandoned = useRef(false);
  const switchingTab = useRef(false);

  useEffect(() => {
    savedForm.current = formFromPatient(patient);
    setFormData(formFromPatient(patient));
  }, [patient]);

  // Leaving a half-typed chart asks first, as leaving a note does. It used to
  // go without a word: a new patient typed in at the desk was simply gone.
  useUnsavedWork(`patient-form:${patient?.id ?? 'new'}`, {
    dirty: () => !formAbandoned.current && !switchingTab.current && JSON.stringify(savedForm.current) !== JSON.stringify(formData),
    save: async () => {
      const saved = await persist();
      if (saved?.added.length) {
        toast({ title: ui('Order sets not checked'), description: ui('The chart was saved, but order sets for the new problem could not be checked. Open Order Sets to apply one by hand.') });
      }
      return saved !== null;
    },
    // Rendered at once: the guard asks again straight away whether anything is
    // still unsaved, and would otherwise see the typing just thrown away.
    discard: async () => { flushSync(() => setFormData(savedForm.current)); },
    abandon: () => { formAbandoned.current = true; },
  });

  /** The form outlives a change of tab, so it is not a reason to ask; what is typed inside a tab still is. */
  const switchTab = (next: string) => {
    switchingTab.current = true;
    setActiveTab(next);
    switchingTab.current = false;
  };

  const handleSave = async () => {
    const saved = await persist();
    if (!saved || !user) return;
    // A problem newly on the list may match an order set marked to auto-fire.
    // It is only offered: the clinician ticks and applies it, or dismisses it.
    if (saved.id && saved.added.length) {
      try {
        const offer = await findAutoFireOffer(user.id, saved.id, saved.added);
        if (offer) {
          setAutoFireOffer({ ...offer, patientId: saved.id, patientName: `${formData.firstName} ${formData.lastName}` });
          return;
        }
      } catch {
        toast({ title: ui('Order sets not checked'), description: ui('The chart was saved, but order sets for the new problem could not be checked. Open Order Sets to apply one by hand.'), variant: 'destructive' });
      }
    }
    onBack();
  };

  /**
   * One save at a time: a second press while the first was on its way made a
   * second chart for the same new patient.
   */
  const persist = async (): Promise<SavedChart | null> => {
    if (savingRef.current) return null;
    savingRef.current = true;
    setSaving(true);
    try {
      return await writeChart();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  /** Checks and writes the form. Null when nothing was written; the reason is on screen. */
  const writeChart = async (): Promise<SavedChart | null> => {
    if (!user) return null;
    if (!formData.firstName.trim() || !formData.lastName.trim()) {
      toast({
        title: ui("Missing Information"),
        description: ui("Please fill in first and last name."),
        variant: 'destructive',
      });
      return null;
    }
    if (us && ((formData.phone && formData.phone !== patient?.phone && !validNanp(formData.phone)) ||
      (formData.usState && !validState(formData.usState)) || (formData.usZip && !validZip(formData.usZip)))) {
      toast({ title: ui("Check the phone, two-letter state and ZIP code."), variant: 'destructive' });
      return null;
    }
    const cardProblem = !us && healthCardProblem(formData, ui);
    if (cardProblem) {
      toast({ title: ui("Check the health card"), description: cardProblem, variant: 'destructive' });
      return null;
    }

    // The photo and the retention date are written only if this form changed
    // them (see patientForm.ts): an untouched field is left out of the update.
    const patientData = buildPatientWrite(formData, isNew ? null : patient, user.id);
    let savedId: string | undefined;

    if (isNew) {
      const { data, error } = await supabase.from('patients').insert(patientData).select().single();
      if (error) {
        toast({ title: ui("Error"), description: ui("Failed to create patient."), variant: 'destructive' });
        return null;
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
      savedId = data?.id;
    } else if (patient) {
      const { error } = await supabase.from('patients').update(patientData).eq('id', patient.id);
      if (error) {
        toast({ title: ui("Error"), description: ui("Failed to update patient."), variant: 'destructive' });
        return null;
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
      savedId = patient.id;
    }

    savedForm.current = formData;
    return { id: savedId, added: addedProblems(isNew ? [] : patient?.medicalHistory ?? [], patientData.medical_history) };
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
      p_retention_until: formData.retentionUntil || null,
    });
    if (error) {
      toast({ title: ui("Could not update legal hold"), description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: held ? ui("Legal hold on") : ui("Legal hold off") });
    // The retention date went with it; anything else typed has not been saved.
    savedForm.current = { ...savedForm.current, retentionUntil: formData.retentionUntil };
    onBack();
  };

  const handleExportPdf = async () => {
    if (!patient || !user) return;

    // Opened here, inside the click. A window opened after the queries below
    // have been awaited is no longer the result of a click, and pop-up
    // blockers drop it — the export then "succeeded" into nothing.
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      toast({
        title: ui("PDF not generated"),
        description: ui("Your browser blocked the new tab. Allow pop-ups for this site, then try again."),
        variant: 'destructive',
      });
      return;
    }
    const abandon = () => {
      try { printWindow.close(); } catch { /* already closed */ }
    };

    // Signed notes only. An unreviewed AI draft or a rejected one is not part
    // of the record and must not read as if it were; the summary says how many
    // were left out.
    const [notesRes, draftsRes, labsRes, rxRes, profileRes] = await Promise.all([
      supabase.from('patient_notes').select('*').eq('patient_id', patient.id).eq('status', 'approved').order('created_at', { ascending: false }),
      supabase.from('patient_notes').select('id', { count: 'exact', head: true }).eq('patient_id', patient.id).neq('status', 'approved'),
      supabase.from('lab_results').select('*').eq('patient_id', patient.id).order('test_date', { ascending: false }),
      supabase.from('prescriptions').select('*').eq('patient_id', patient.id).order('created_at', { ascending: false }),
      supabase.from('profiles').select('full_name').eq('user_id', user.id).maybeSingle(),
    ]);

    // A summary built from part of the chart, with no word that part was
    // missing, is worse than none. Nothing is exported and nothing is logged.
    if (notesRes.error || draftsRes.error || labsRes.error || rxRes.error || profileRes.error) {
      abandon();
      toast({
        title: ui("PDF not generated"),
        description: ui("Part of the chart could not be loaded, so nothing was exported. Please try again."),
        variant: 'destructive',
      });
      return;
    }

    const omittedDraftCount = draftsRes.count ?? 0;

    const notes: PatientNote[] = (notesRes.data || []).map(n => ({
      id: n.id,
      patientId: n.patient_id,
      patientName: n.patient_name,
      chiefComplaint: n.chief_complaint,
      // The signed note's own text is what the summary prints. `diagnosis` and
      // `treatment_plan` hold the AI draft as attached and are never updated
      // when the clinician edits, so they can contradict the signed note.
      notes: n.notes,
      followUpDate: parseCalendarDate(n.follow_up_date) ?? undefined,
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
      testDate: parseCalendarDate(l.test_date) ?? new Date(l.created_at),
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

    // The clinician may have closed the tab while the chart loaded.
    if (printWindow.closed) {
      toast({ title: ui("PDF not generated"), description: ui("The summary tab was closed before it could be filled."), variant: 'destructive' });
      return;
    }

    // Record the disclosure before making it: an export that cannot be
    // recorded does not go out (see useAuditLog).
    const recorded = await logAction({
      action: 'export',
      tableName: 'patients',
      recordId: patient.id,
      patientId: patient.id,
      patientName: `${patient.firstName} ${patient.lastName}`,
    });
    if (!recorded) {
      abandon();
      toast({ title: ui("PDF not generated"), description: ui("The export could not be recorded, so it was not made."), variant: 'destructive' });
      return;
    }

    generatePatientSummaryPdf({
      patient,
      notes,
      labResults,
      prescriptions,
      physicianName: profileRes.data?.full_name || 'Physician',
      omittedDraftCount,
    }, printWindow);

    toast({
      title: ui("PDF Generated"),
      description: omittedDraftCount > 0
        ? ui("Patient summary opened in new tab. {count} unsigned or rejected draft note(s) were left out.", { count: omittedDraftCount })
        : ui("Patient summary opened in new tab."),
    });
  };

  const alertCount = criticalCount + warningCount;

  // Look for an upcoming appointment so we can offer the pre-chart brief in the header
  const [upcomingApptId, setUpcomingApptId] = useState<string | null>(null);
  const [briefOpen, setBriefOpen] = useState(false);
  const [bookOpen, setBookOpen] = useState(false);
  const [bookEpoch, setBookEpoch] = useState(0);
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
  }, [patient, user, bookEpoch]);

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {patient && !patient.archivedAt && (
        <BookAppointmentDialog
          open={bookOpen}
          onOpenChange={setBookOpen}
          patients={[patient]}
          selectedDate={addDays(clinicToday(), 1)}
          presetPatientId={patient.id}
          onBooked={() => setBookEpoch((current) => current + 1)}
        />
      )}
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
        {/* One row that slides sideways on a phone, Save first; it took five. */}
        <div className="-mx-4 -my-1 flex items-center gap-2 overflow-x-auto px-4 py-1 [&>*]:shrink-0 sm:m-0 sm:flex-wrap sm:overflow-visible sm:p-0">
          {!isNew && patient && !patient.archivedAt && onDocumentVisit && (
            <Button variant="medical" className="min-h-11" onClick={onDocumentVisit}>
              <Stethoscope className="w-4 h-4 mr-2" />{ui("Document visit")}
            </Button>
          )}
          {!isNew && patient && !patient.archivedAt && (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setBookOpen(true)}>
              <Calendar className="w-4 h-4 mr-2" />{ui("Book next visit")}
            </Button>
          )}
          {!isNew && patient && (
            <>
              {upcomingApptId && (
                <Button variant="outline" onClick={() => setBriefOpen(true)} className="text-primary border-primary/40">
                  <Sparkles className="w-4 h-4 mr-2" />{ui("Pre-chart brief")}</Button>
              )}
              {onOpenEvidence && isViewEnabled('evidence') && (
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
          <Button variant="medical" onClick={() => void handleSave()} disabled={saving} className="order-first min-h-11 sm:order-none">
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
        <div className="mx-6 mt-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm">
          {patient.archivedAt
            ? ui("Legal hold is on. This chart cannot be reactivated or merged until the hold is released.")
            : ui("Legal hold is on. This chart cannot be archived or merged until the hold is released.")}
        </div>
      )}

      {!isNew && patient?.id && <div className="mx-6 mt-2"><ConsentDirectiveBanner key={patient.id} patientId={patient.id} /></div>}

      {/* Tabs for Details / Timeline */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6 scrollbar-thin">
        <div className="max-w-2xl mx-auto">
          <Tabs value={activeTab} onValueChange={switchTab} className="w-full">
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
                  <TabsTrigger value="letters">{ui('Saved letters')}</TabsTrigger>
                  <TabsTrigger value="connected-workflows">{ui('Clinical workflows')}</TabsTrigger>
                  <TabsTrigger value="communications" className="flex items-center gap-2">
                    <MessageSquare className="w-4 h-4" />{ui("Communications")}</TabsTrigger>
                  {aiClinicalFunctions === true && (
                    <TabsTrigger value="ai-insights" className="flex items-center gap-2">
                      <Brain className="w-4 h-4" />{ui("AI Insights")}</TabsTrigger>
                  )}
                  <TabsTrigger value="insurance" className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4" />{ui("Insurance")}</TabsTrigger>
                </>
              )}
            </TabsList>

            <TabsContent value="details" className="space-y-6">
              {!isNew && patient && <PatientScreeningResults key={`${patient.id}:screenings`} patientId={patient.id} />}
              {!isNew && user?.id && patient && !patient.archivedAt && <ClinicalCourse key={user.id+patient.id} patientId={patient.id} onOpenNote={onOpenNote}/>}
              {!isNew && patient && !patient.archivedAt && <DecisionMemoryRecall key={`${user?.id}:${patient.id}`} patientId={patient.id}/>}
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
                      value={formData.retentionUntil}
                      onChange={(e) => setFormData({ ...formData, retentionUntil: e.target.value })}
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
                    savedPhotoUrl={patient?.photoUrl ?? null}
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
                    {us && formData.dateOfBirth && <span className="ml-2 text-sm">{usDate(formData.dateOfBirth)}</span>}
                    <Input id="dob" type="date" value={formData.dateOfBirth} onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="gender">{ui("Gender")}</Label>
                    <Select value={formData.gender} onValueChange={(v) => setFormData({ ...formData, gender: v })}>
                      <SelectTrigger id="gender"><SelectValue placeholder={ui("Select...")} /></SelectTrigger>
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
                {us ? <div className="grid grid-cols-2 gap-4">
                  <div><Label htmlFor="us-state">{ui('State')}</Label><Input id="us-state" maxLength={2} value={formData.usState} onChange={e => setFormData({...formData, usState: e.target.value.toUpperCase()})} /></div>
                  <div><Label htmlFor="us-zip">{ui('ZIP code')}</Label><Input id="us-zip" maxLength={10} value={formData.usZip} onChange={e => setFormData({...formData, usZip: e.target.value})} /></div>
                  {!isNew && <Button variant="outline" onClick={() => switchTab('insurance')}>{ui('Insurance / member ID')}</Button>}
                </div> : <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="hc-province">{ui("Health card province")}</Label>
                    <Select value={formData.healthCardProvince} onValueChange={(v) => setFormData({ ...formData, healthCardProvince: v })}>
                      <SelectTrigger id="hc-province"><SelectValue placeholder={ui("Select")} /></SelectTrigger>
                      <SelectContent>
                        {PROVINCES.map((p) => <SelectItem key={p.code} value={p.code}>{p.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="hc-number">{ui("Health card number")}</Label>
                    <Input id="hc-number" value={formData.healthCardNumber} autoComplete="off"
                      aria-invalid={Boolean(healthCardProblem(formData))}
                      onChange={(e) => setFormData({ ...formData, healthCardNumber: e.target.value.toUpperCase() })} />
                    {formData.healthCardNumber.trim() && healthCardProblem(formData) && (
                      <p className="text-xs text-destructive">{healthCardProblem(formData, ui)}</p>
                    )}
                  </div>
                </div>}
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
                  {patient && user && !patient.archivedAt && <ChartRegimenRecorder key={user.id+':'+patient.id} physicianId={user.id}
                    patientId={patient.id} patientName={patient.firstName+' '+patient.lastName}/>}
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
                  <ClinicalAlertsWidget patientId={patient.id} alertsState={alertsState} />
                </TabsContent>
                <TabsContent value="timeline">
                  <PatientTimeline 
                    patientId={patient.id} 
                    patientName={`${patient.firstName} ${patient.lastName}`} 
                  />
                </TabsContent>
                <TabsContent value="letters"><ChartLetterHistory key={patient.id} patientId={patient.id} onOpenLetter={onOpenLetter} /></TabsContent>
                <TabsContent value="connected-workflows">
                  {!patient.archivedAt && <ContinuityTimelinePanel key={`${user?.id}:${patient.id}:history`} patientId={patient.id} onOpenNote={onOpenNote} />}
                  <ConnectedClinicalWorkflows key={`${user?.id}:${patient.id}`} patientId={patient.id} onOpenDraft={onOpenWorkbenchDraft} />
                </TabsContent>
                <TabsContent value="communications">
                  <PatientCommunicationLog 
                    patientId={patient.id}
                    patientName={`${patient.firstName} ${patient.lastName}`}
                  />
                </TabsContent>
                {aiClinicalFunctions === true && (
                <TabsContent value="ai-insights">
                  <AIInsightsPanel 
                    patient={{
                      id: patient.id,
                      name: `${patient.firstName} ${patient.lastName}`,
                      age: ageFromCalendarDate(patient.dateOfBirth) ?? undefined,
                      gender: patient.gender,
                      allergies: patient.allergies,
                      medications: patient.currentMedications,
                      problems: patient.medicalHistory,
                    }}
                  />
                </TabsContent>
                )}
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
      {autoFireOffer && (
        <OrderSetFireDialog
          open
          onOpenChange={(open) => { if (!open) { setAutoFireOffer(null); onBack(); } }}
          matches={autoFireOffer.matches}
          patientId={autoFireOffer.patientId}
          patientName={autoFireOffer.patientName}
          triggerReason={`Added to the problem list: ${autoFireOffer.problems.join('; ')}`}
          triggerLabel={ui('Added to the problem list: {problems}', { problems: autoFireOffer.problems.join('; ') })}
        />
      )}
    </div>
  );
}
