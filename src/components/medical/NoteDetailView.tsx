import { useState, useEffect, useCallback } from "react";
import { ArrowLeft, Save, Trash2, User, FileText, LayoutTemplate, Mic, MicOff, Printer, CheckSquare, FileDown, Loader2, Lightbulb, CheckCircle2, XCircle, RefreshCw, ClipboardList, GitCompare, Users, AudioLines, Sparkles } from "lucide-react";
import { SoapDiffDialog } from "./SoapDiffDialog";
import { NoteRefineDialog } from "./NoteRefineDialog";
import { TranscriptTurns } from "./TranscriptTurns";
import { extractSoapNote, formatDuration, normalizeTurns, turnsToPrompt } from "@/lib/scribe";
import type { TranscriptTurn } from "@/types/medical";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { NoteStatus, PatientNote, NoteTemplate, ViewType } from "@/types/medical";
import { MedReconciliationBanner } from "./MedReconciliationBanner";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { transcribeAudio } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { emitPilotMetric, retainedRatio } from "@/lib/pilotMetrics";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import { printContent } from "@/utils/printUtils";
import { CLINICAL_PDF_TEMPLATES, ClinicalNotePdfFormat, PdfExportRecord, generateClinicalNotePdf } from "@/utils/pdfGenerator";
import { NoteToTaskDialog } from "./NoteToTaskDialog";
import { TreatmentSuggestionsWidget } from "./TreatmentSuggestionsWidget";
import { NotePresenceIndicator } from "./NotePresenceIndicator";
import { AICodingSuggestionsWidget } from "./AICodingSuggestionsWidget";
import { NoteGroundingPanel } from "./NoteGroundingPanel";
import { formatChartContext } from "@/lib/chartContext";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

interface NoteDetailViewProps {
  note: PatientNote | null;
  onBack: () => void;
  onSave: (note: PatientNote) => void;
  onDelete?: (noteId: string) => void;
  isNew?: boolean;
  onNavigate?: (view: ViewType) => void;
}


const DEFAULT_TEMPLATES: Omit<NoteTemplate, 'id' | 'createdAt' | 'updatedAt'>[] = [
  {
    name: 'Annual Physical',
    templateType: 'annual-physical',
    subjective: 'Patient presents for annual wellness visit. No acute complaints.',
    objective: 'Vitals: BP ___, HR ___, RR ___, Temp ___, SpO2 ___\nGeneral: Well-appearing, NAD\nHEENT: NCAT, PERRL, EOMI\nCardiac: RRR, no murmurs\nLungs: CTA bilaterally\nAbdomen: Soft, NT, ND',
    assessment: '1. Annual wellness examination\n2. Health maintenance',
    plan: '1. Routine labs ordered\n2. Age-appropriate screenings discussed\n3. Immunizations updated\n4. Follow up in 1 year',
    isDefault: true,
  },
  {
    name: 'Acute Visit',
    templateType: 'acute-visit',
    subjective: 'Chief Complaint: ___\nOnset: ___\nDuration: ___\nSeverity: ___/10\nAssociated symptoms: ___',
    objective: 'Vitals: BP ___, HR ___, RR ___, Temp ___, SpO2 ___\nGeneral: ___\nPertinent exam: ___',
    assessment: '1. ',
    plan: '1. \n2. Follow up as needed',
    isDefault: true,
  },
  {
    name: 'Follow-up Visit',
    templateType: 'follow-up',
    subjective: 'Patient returns for follow-up of ___.\nSymptoms since last visit: ___\nMedication compliance: ___',
    objective: 'Vitals: BP ___, HR ___, RR ___, Temp ___\nPertinent exam findings: ___',
    assessment: '1. ___ - stable/improved/worsening',
    plan: '1. Continue current medications\n2. Follow up in ___',
    isDefault: true,
  },
];

export function NoteDetailView({
  note,
  onBack,
  onSave,
  onDelete,
  isNew = false,
  onNavigate,
}: NoteDetailViewProps) {

  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const { toast } = useToast();
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [showTaskDialog, setShowTaskDialog] = useState(false);
  const [showAVSDialog, setShowAVSDialog] = useState(false);
  const [showPdfFormatDialog, setShowPdfFormatDialog] = useState(false);
  const [avsContent, setAvsContent] = useState("");
  const [avsLoading, setAvsLoading] = useState(false);
  const [showTreatmentSuggestions, setShowTreatmentSuggestions] = useState(false);
  const [pdfExportHistory, setPdfExportHistory] = useState<PdfExportRecord[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("pdf_export_history") || "[]");
    } catch {
      return [];
    }
  });
  const [patientData, setPatientData] = useState<{ allergies?: string[]; medications?: string[] }>({});
  const [formData, setFormData] = useState({
    patientName: "",
    chiefComplaint: "",
    notes: "",
    transcript: "",
    status: "draft" as NoteStatus,
    rejectionReason: "",
  });
  const [regenerating, setRegenerating] = useState(false);
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [rejectDraft, setRejectDraft] = useState("");
  const [previousSoap, setPreviousSoap] = useState<string | null>(null);
  const [showDiffDialog, setShowDiffDialog] = useState(false);
  const [showRefineDialog, setShowRefineDialog] = useState(false);
  const [turns, setTurns] = useState<TranscriptTurn[]>([]);
  const [diarizing, setDiarizing] = useState(false);
  const [showTurns, setShowTurns] = useState(false);
  // Signed rather than stored: the bucket is private, and the URL is minted per
  // view so a copied link expires instead of becoming a durable handle on PHI.
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [retranscribing, setRetranscribing] = useState(false);

  // Fetch patient data for treatment suggestions
  useEffect(() => {
    if (note?.patientId) {
      supabase
        .from("patients")
        .select("allergies, current_medications")
        .eq("id", note.patientId)
        .single()
        .then(({ data }) => {
          if (data) {
            setPatientData({
              allergies: data.allergies || [],
              medications: data.current_medications || [],
            });
          }
        });
    }
  }, [note?.patientId]);

  const handlePrint = () => {
    const noteContent = `
      <h2 style="margin-bottom: 8px;">Patient: ${formData.patientName}</h2>
      <p style="margin-bottom: 16px;"><strong>Chief Complaint:</strong> ${formData.chiefComplaint}</p>
      <div style="white-space: pre-wrap; line-height: 1.6;">${formData.notes}</div>
      ${note?.createdAt ? `<p style="margin-top: 24px; font-size: 12px; color: #666;">Created: ${note.createdAt.toLocaleString()}</p>` : ''}
    `;
    printContent('Clinical Note', noteContent);
  };

  const buildCurrentNote = (): PatientNote => {
    const now = new Date();
    return {
      id: note?.id || crypto.randomUUID(),
      patientId: note?.patientId,
      patientName: formData.patientName.trim() || "Unnamed Patient",
      chiefComplaint: formData.chiefComplaint.trim() || "Not specified",
      notes: formData.notes.trim() || "No clinical notes entered.",
      diagnosis: note?.diagnosis,
      treatmentPlan: note?.treatmentPlan,
      followUpDate: note?.followUpDate,
      createdAt: note?.createdAt || now,
      updatedAt: now,
    };
  };

  const handleDownloadPdf = async (format: ClinicalNotePdfFormat, avsOverride?: string) => {
    const currentNote = buildCurrentNote();

    // Recorded BEFORE the file is produced, not after.
    //
    // generateClinicalNotePdf calls doc.save() synchronously, so the PDF has
    // already left the browser by the time anything downstream runs — a chart
    // on a clinician's disk, ready to be attached to an email. Logging
    // afterwards meant a failed audit write left no record that it had gone,
    // and the write was failing silently anyway. The AI route takes the same
    // position for the same reason: no disclosure record, no disclosure.
    const recorded = await logAction({
      action: "export",
      tableName: "patient_notes",
      recordId: currentNote.id,
      patientId: currentNote.patientId,
      patientName: currentNote.patientName,
      newValues: {
        format,
        exportedAt: new Date().toISOString(),
        source: avsOverride ? "note-detail-avs" : "note-detail",
      },
    });

    if (!recorded) {
      toast({
        title: "Export cancelled",
        description:
          "The disclosure could not be recorded, so the note has not been exported. " +
          "Exports of patient information have to leave an audit trail.",
        variant: "destructive",
      });
      setShowPdfFormatDialog(false);
      return;
    }

    const record = generateClinicalNotePdf({ note: currentNote, format, avsContent: avsOverride });
    setPdfExportHistory(prev => {
      const next = [record, ...prev].slice(0, 8);
      localStorage.setItem("pdf_export_history", JSON.stringify(next));
      return next;
    });
    setShowPdfFormatDialog(false);
    toast({
      title: "PDF downloaded",
      description: `${record.templateLabel} has been exported.`,
    });
  };

  const generateAVS = async () => {
    if (!formData.notes.trim()) {
      toast({
        title: "No notes to summarize",
        description: "Please add clinical notes first.",
        variant: "destructive",
      });
      return;
    }

    setAvsLoading(true);
    setShowAVSDialog(true);
    
    try {
      const { data, error } = await supabase.functions.invoke('medical-chat', {
        body: {
          messages: [{
            role: 'user',
            content: `Generate a patient-friendly after-visit summary from the following clinical note. Use simple language, avoid medical jargon, and format it clearly with sections for: Visit Summary, Diagnosis, Treatment Plan, Medications, and Follow-up Instructions. Keep it concise and easy to understand.

Patient: ${formData.patientName}
Chief Complaint: ${formData.chiefComplaint}

Clinical Notes:
${formData.notes}`
          }]
        },
      });

      if (error) throw error;

      // Parse SSE response
      const text = typeof data === 'string' ? data : '';
      const lines = text.split('\n');
      let content = '';
      
      for (const line of lines) {
        if (line.startsWith('data: ') && line !== 'data: [DONE]') {
          try {
            const json = JSON.parse(line.slice(6));
            content += json.choices?.[0]?.delta?.content || '';
          } catch {}
        }
      }
      
      setAvsContent(content || "After-Visit Summary could not be generated. Please try again.");
    } catch (error) {
      console.error('AVS generation error:', error);
      setAvsContent("Error generating summary. Please try again.");
    } finally {
      setAvsLoading(false);
    }
  };

  const printAVS = () => {
    const content = `
      <h2 style="margin-bottom: 16px;">After-Visit Summary</h2>
      <p style="margin-bottom: 8px;"><strong>Patient:</strong> ${formData.patientName}</p>
      <p style="margin-bottom: 16px;"><strong>Visit Date:</strong> ${new Date().toLocaleDateString()}</p>
      <div style="white-space: pre-wrap; line-height: 1.8;">${avsContent}</div>
      <p style="margin-top: 24px; font-size: 12px; color: #666;">Questions? Contact your healthcare provider.</p>
    `;
    printContent('After-Visit Summary', content);
  };

  const {
    isListening,
    transcript,
    interimTranscript,
    isSupported,
    toggleListening,
    clearTranscript,
  } = useVoiceDictation({ patientId: note?.patientId });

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

  useEffect(() => {
    if (user) {
      fetchTemplates();
    }
  }, [user]);

  const fetchTemplates = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('note_templates')
      .select('*')
      .eq('physician_id', user.id);
    
    if (data && data.length > 0) {
      setTemplates(data.map(t => ({
        id: t.id,
        name: t.name,
        templateType: t.template_type as NoteTemplate['templateType'],
        subjective: t.subjective || undefined,
        objective: t.objective || undefined,
        assessment: t.assessment || undefined,
        plan: t.plan || undefined,
        isDefault: t.is_default,
        createdAt: new Date(t.created_at),
        updatedAt: new Date(t.updated_at),
      })));
    }
  };

  const applyTemplate = (template: Omit<NoteTemplate, 'id' | 'physicianId' | 'createdAt' | 'updatedAt'> | NoteTemplate) => {
    const soapNote = `SUBJECTIVE:\n${template.subjective || ''}\n\nOBJECTIVE:\n${template.objective || ''}\n\nASSESSMENT:\n${template.assessment || ''}\n\nPLAN:\n${template.plan || ''}`;
    setFormData(prev => ({
      ...prev,
      notes: soapNote,
    }));
    toast({
      title: 'Template Applied',
      description: `${template.name} template loaded.`,
    });
  };

  useEffect(() => {
    if (note) {
      setFormData({
        patientName: note.patientName,
        chiefComplaint: note.chiefComplaint,
        notes: note.notes,
        transcript: note.transcript || "",
        status: (note.status as NoteStatus) || "approved",
        rejectionReason: note.rejectionReason || "",
      });
      setTurns(note.transcriptTurns ?? []);
      setShowTurns((note.transcriptTurns?.length ?? 0) > 0);
    } else {
      setFormData({
        patientName: "",
        chiefComplaint: "",
        notes: "",
        transcript: "",
        status: "draft",
        rejectionReason: "",
      });
      setTurns([]);
      setShowTurns(false);
    }
  }, [note]);

  // Resolve a playback URL for the retained recording. Signed URLs are
  // short-lived, so this re-runs whenever a different note is opened rather
  // than being cached with the note.
  useEffect(() => {
    let cancelled = false;
    setAudioUrl(null);
    if (!note?.audioPath) return;

    void (async () => {
      const { data, error } = await supabase.storage
        .from('patient-documents')
        .createSignedUrl(note.audioPath!, 3600);
      if (cancelled) return;
      if (error) {
        console.error('could not sign encounter audio url', error);
        return;
      }
      setAudioUrl(data?.signedUrl ?? null);
    })();

    return () => { cancelled = true; };
  }, [note?.audioPath]);

  const buildSaveNote = (overrides: Partial<PatientNote> = {}): PatientNote => {
    const now = new Date();
    return {
      id: note?.id || crypto.randomUUID(),
      patientId: note?.patientId,
      patientName: formData.patientName.trim() || "Unnamed Patient",
      chiefComplaint: formData.chiefComplaint.trim() || "Not specified",
      notes: formData.notes.trim(),
      diagnosis: note?.diagnosis,
      treatmentPlan: note?.treatmentPlan,
      followUpDate: note?.followUpDate,
      createdAt: note?.createdAt || now,
      updatedAt: now,
      status: formData.status,
      transcript: formData.transcript || undefined,
      transcriptTurns: turns.length ? turns : undefined,
      audioPath: note?.audioPath,
      audioDurationSeconds: note?.audioDurationSeconds,
      rejectionReason: formData.rejectionReason || undefined,
      regeneratedAt: note?.regeneratedAt,
      ...overrides,
    };
  };

  /** Splits the transcript into speaker turns. Shared by the button and re-transcription. */
  const diarize = useCallback(async (text: string): Promise<TranscriptTurn[]> => {
    if (text.trim().length < 20) return [];
    setDiarizing(true);
    try {
      const { data, error } = await supabase.functions.invoke('diarize-transcript', {
        body: { transcript: text, patientId: note?.patientId ?? null },
      });
      if (error) throw error;
      const parsed = normalizeTurns(data);
      setTurns(parsed);
      if (parsed.length) setShowTurns(true);
      return parsed;
    } catch (e) {
      console.warn('diarization failed', e);
      return [];
    } finally {
      setDiarizing(false);
    }
  }, [note?.patientId]);

  const handleDiarize = async () => {
    const found = await diarize(formData.transcript);
    toast(
      found.length
        ? { title: "Speakers identified", description: `${found.length} turns. Labels are inferred — check them.` }
        : { title: "Could not identify speakers", description: "The transcript may be too short or the service is unavailable.", variant: "destructive" },
    );
  };

  /**
   * Re-runs speech-to-text against the retained recording.
   *
   * The point is correction: browser recognition drops words and mangles drug
   * names, and until the audio was kept there was no way to get a second
   * opinion on what was actually said. The new transcript replaces the old one
   * in the form but is not saved until the clinician saves the note, so a worse
   * result can be abandoned by navigating away.
   */
  const handleRetranscribe = async () => {
    if (!note?.audioPath) return;
    setRetranscribing(true);
    try {
      const { data: signed, error: signError } = await supabase.storage
        .from('patient-documents')
        .createSignedUrl(note.audioPath, 300);
      if (signError || !signed?.signedUrl) throw new Error('Could not read the stored recording');

      const audioResponse = await fetch(signed.signedUrl);
      if (!audioResponse.ok) throw new Error('Could not download the stored recording');
      const blob = await audioResponse.blob();

      const { data, error } = await transcribeAudio(blob, 'recording.wav', note.patientId);
      // See useVoiceDictation: transcription requires a real user, and
      // transcribeAudio has already tried a refresh by the time a 401 gets here.
      if (error?.status === 401) throw new Error('Your session has expired. Sign in again.');
      if (error) throw new Error(error.message);
      if (!data?.text?.trim()) throw new Error('The recording produced no text');

      setFormData((prev) => ({ ...prev, transcript: data.text.trim() }));
      // The old turns described the old transcript.
      setTurns([]);
      toast({
        title: "Re-transcribed",
        description: "Transcript replaced from the recording. Regenerate the SOAP note to apply it.",
      });
    } catch (e: any) {
      toast({ title: "Re-transcription failed", description: e?.message || "Unknown error", variant: "destructive" });
    } finally {
      setRetranscribing(false);
    }
  };

  const handleRegenerateSoap = async () => {
    if (!formData.transcript.trim() || formData.transcript.trim().length < 10) {
      toast({ title: "Transcript too short", description: "Add at least a few sentences of transcript first.", variant: "destructive" });
      return;
    }
    setRegenerating(true);
    const priorSoap = formData.notes;
    try {
      const { data, error } = await supabase.functions.invoke('regenerate-soap-from-transcript', {
        body: {
          // Speaker labels sharpen the note when they exist; the flat
          // transcript is the fallback.
          transcript: turns.length ? turnsToPrompt(turns) : formData.transcript,
          patientName: formData.patientName,
          chiefComplaint: formData.chiefComplaint,
          patientId: note?.patientId ?? null,
          // Regenerate in the shape and language the note was written in.
          // Without these a note built from a physiotherapy template comes back
          // as SOAP in English, and the diff reads as though the whole note was
          // rewritten when only the structure was thrown away.
          sections: note?.sections?.map((section) => ({ heading: section.heading })),
          noteLanguage: note?.noteLanguage ?? null,
        },
      });
      if (error) throw error;
      // The edge function returns `soap`, the standalone server returns
      // `content`, and demo mode returns `soapNote` — all three are this note.
      const soap = extractSoapNote(data);
      if (!soap) throw new Error('No SOAP note returned');
      setPreviousSoap(priorSoap);
      setFormData((prev) => ({ ...prev, notes: soap, status: "pending_review", rejectionReason: "" }));
      setShowDiffDialog(true);
      toast({ title: "SOAP regenerated", description: "Review the diff before approving." });
    } catch (e: any) {
      toast({ title: "Regeneration failed", description: e?.message || "Unknown error", variant: "destructive" });
    } finally {
      setRegenerating(false);
    }
  };

  const handleRevertSoap = () => {
    if (previousSoap === null) return;
    setFormData((prev) => ({ ...prev, notes: previousSoap }));
    setShowDiffDialog(false);
    toast({ title: "Reverted", description: "Restored the previous SOAP note." });
  };

  const handleApprove = () => {
    setFormData((prev) => ({ ...prev, status: "approved", rejectionReason: "" }));
    onSave(buildSaveNote({ status: "approved", rejectionReason: undefined }));
    // Acceptance is computed here, in the browser, between two texts the
    // client already holds — the AI draft preserved at attach and the note as
    // approved. Only the ratio leaves; null for a note with no AI draft, which
    // is what marks it hand-written in the metrics.
    emitPilotMetric(user?.id, 'note_approved', {
      noteId: note?.id ?? null,
      chars: formData.notes.length,
      retainedRatio: note?.aiDraft ? retainedRatio(note.aiDraft, formData.notes) : null,
    });
    toast({ title: "Note approved", description: "Marked as approved and saved." });
  };

  const handleReject = () => {
    if (!rejectDraft.trim()) {
      toast({ title: "Reason required", description: "Add a short rejection reason.", variant: "destructive" });
      return;
    }
    setFormData((prev) => ({ ...prev, status: "rejected", rejectionReason: rejectDraft.trim() }));
    onSave(buildSaveNote({ status: "rejected", rejectionReason: rejectDraft.trim() }));
    // The explicit "this draft is wrong" signal — the pilot's critical-
    // corrections metric. The reason itself stays on the note, not here.
    emitPilotMetric(user?.id, 'note_rejected', { noteId: note?.id ?? null });
    setShowRejectDialog(false);
    toast({ title: "Note rejected", description: "Reason saved with the note." });
  };


  const handleSave = () => {
    if (!formData.patientName.trim() || !formData.chiefComplaint.trim()) {
      toast({
        title: "Missing Information",
        description: "Please fill in patient name and chief complaint.",
        variant: "destructive",
      });
      return;
    }

    const now = new Date();
    const savedNote: PatientNote = {
      id: note?.id || crypto.randomUUID(),
      patientId: note?.patientId,
      patientName: formData.patientName.trim(),
      chiefComplaint: formData.chiefComplaint.trim(),
      notes: formData.notes.trim(),
      diagnosis: note?.diagnosis,
      treatmentPlan: note?.treatmentPlan,
      followUpDate: note?.followUpDate,
      createdAt: note?.createdAt || now,
      updatedAt: now,
      status: formData.status,
      transcript: formData.transcript || undefined,
      rejectionReason: formData.rejectionReason || undefined,
      regeneratedAt: note?.regeneratedAt,
    };

    onSave(savedNote);
    toast({
      title: isNew ? "Note Created" : "Note Saved",
      description: `Patient note for ${savedNote.patientName} has been ${isNew ? "created" : "updated"}.`,
    });

    if (isNew) {
      onBack();
    }
  };

  const handleDelete = () => {
    if (note && onDelete) {
      onDelete(note.id);
      toast({
        title: "Note Deleted",
        description: "The patient note has been removed.",
      });
      onBack();
    }
  };

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between p-6 border-b border-border">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={onBack}>
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div className="flex flex-col">
            <h1 className="text-xl font-semibold text-foreground">
              {isNew ? "New Patient Note" : "Edit Note"}
            </h1>
            <div className="flex items-center gap-2 mt-1">
              <Badge
                variant="outline"
                className={
                  formData.status === "approved"
                    ? "bg-success/10 text-success dark:text-success border-0"
                    : formData.status === "rejected"
                    ? "bg-destructive/15 text-destructive border-0"
                    : formData.status === "pending_review"
                    ? "bg-warning/10 text-warning dark:text-warning border-0"
                    : "bg-muted text-muted-foreground border-0"
                }
              >
                {formData.status === "pending_review" ? "Pending review" : formData.status.charAt(0).toUpperCase() + formData.status.slice(1)}
              </Badge>
              {note?.id && !isNew && (
                <NotePresenceIndicator noteId={note.id} isEditing={true} />
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <LayoutTemplate className="w-4 h-4 mr-2" />
                Templates
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {DEFAULT_TEMPLATES.map((t, i) => (
                <DropdownMenuItem key={i} onClick={() => applyTemplate(t)}>
                  {t.name}
                </DropdownMenuItem>
              ))}
              {templates.length > 0 && (
                <>
                  <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground border-t">
                    Custom Templates
                  </div>
                  {templates.map((t) => (
                    <DropdownMenuItem key={t.id} onClick={() => applyTemplate(t)}>
                      {t.name}
                    </DropdownMenuItem>
                  ))}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {!isNew && note && (
            <>
              <Button variant="outline" onClick={() => setShowTaskDialog(true)}>
                <CheckSquare className="w-4 h-4 mr-2" />
                Create Task
              </Button>
              <Button variant="outline" onClick={generateAVS}>
                <FileDown className="w-4 h-4 mr-2" />
                After-Visit Summary
              </Button>
            </>
          )}
          <Button variant="outline" size="icon" onClick={handlePrint} title="Print Note">
            <Printer className="w-4 h-4" />
          </Button>
          <Button variant="outline" size="icon" onClick={() => setShowPdfFormatDialog(true)} title="Download Note PDF">
            <FileDown className="w-4 h-4" />
          </Button>
          {!isNew && onDelete && (
            <Button variant="ghost" size="icon" onClick={handleDelete} className="text-destructive hover:text-destructive">
              <Trash2 className="w-5 h-5" />
            </Button>
          )}
          <Button variant="medical" onClick={handleSave}>
            <Save className="w-4 h-4" />
            Save Note
          </Button>
        </div>
      </div>

      {/* Note to Task Dialog */}
      {note && (
        <NoteToTaskDialog
          open={showTaskDialog}
          onOpenChange={setShowTaskDialog}
          patientName={formData.patientName}
          patientId={note.patientId}
          noteId={note.id}
        />
      )}

      {/* After-Visit Summary Dialog */}
      <Dialog open={showAVSDialog} onOpenChange={setShowAVSDialog}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>After-Visit Summary</DialogTitle>
          </DialogHeader>
          {avsLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-primary mr-2" />
              <span className="text-muted-foreground">Generating patient-friendly summary...</span>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="bg-muted p-4 rounded-lg">
                <pre className="whitespace-pre-wrap text-sm leading-relaxed font-sans">
                  {avsContent}
                </pre>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setShowAVSDialog(false)}>
                  Close
                </Button>
                <Button variant="outline" onClick={() => handleDownloadPdf("after-visit-summary", avsContent)}>
                  <FileDown className="w-4 h-4 mr-2" />
                  Download PDF
                </Button>
                <Button variant="medical" onClick={printAVS}>
                  <Printer className="w-4 h-4 mr-2" />
                  Print Summary
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={showPdfFormatDialog} onOpenChange={setShowPdfFormatDialog}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Choose PDF format</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            {CLINICAL_PDF_TEMPLATES.map((template) => (
              <Button
                key={template.id}
                variant="outline"
                className="h-auto justify-start p-4 whitespace-normal"
                onClick={() => handleDownloadPdf(template.id)}
              >
                <div className="text-left space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{template.label}</span>
                    <span className="text-[10px] uppercase tracking-wide text-muted-foreground border border-border rounded px-1.5 py-0.5">
                      {template.audience}
                    </span>
                  </div>
                  <div className="text-sm text-muted-foreground leading-relaxed">{template.description}</div>
                </div>
              </Button>
            ))}
          </div>
          {pdfExportHistory.length > 0 && (
            <div className="space-y-2 border-t border-border pt-4">
              <h3 className="text-sm font-medium text-foreground">Recent exports</h3>
              <div className="grid gap-2">
                {pdfExportHistory.slice(0, 4).map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{item.patientName} · {item.templateLabel}</p>
                      <p className="truncate text-xs text-muted-foreground">{item.fileName}</p>
                    </div>
                    <span className="text-xs text-muted-foreground whitespace-nowrap">
                      {new Date(item.exportedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Form */}
      <div className="flex-1 overflow-y-auto p-6 scrollbar-thin">
        <div className="max-w-2xl mx-auto space-y-6">
          {/* Patient Info Card */}
          <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
            <div className="flex items-center gap-3 mb-2">
              <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                <User className="w-5 h-5 text-accent-foreground" />
              </div>
              <h2 className="font-medium text-foreground">Patient Information</h2>
            </div>

            <div className="space-y-4">
              <MedReconciliationBanner patientId={note?.patientId} onNavigate={onNavigate} />

              <div className="space-y-2">
                <Label htmlFor="patientName">Patient Name</Label>
                <Input
                  id="patientName"
                  value={formData.patientName}
                  onChange={(e) =>
                    setFormData({ ...formData, patientName: e.target.value })
                  }
                  placeholder="Enter patient name"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="chiefComplaint">Chief Complaint</Label>
                <Input
                  id="chiefComplaint"
                  value={formData.chiefComplaint}
                  onChange={(e) =>
                    setFormData({ ...formData, chiefComplaint: e.target.value })
                  }
                  placeholder="Primary reason for visit"
                />
              </div>
            </div>
          </div>

          {/* Transcript & Approval Card */}
          <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                  <ClipboardList className="w-5 h-5 text-accent-foreground" />
                </div>
                <div>
                  <h2 className="font-medium text-foreground">Visit Transcript</h2>
                  <p className="text-xs text-muted-foreground">Edit the raw transcript, then regenerate the SOAP note.</p>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {previousSoap !== null && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowDiffDialog(true)}
                    className="gap-2"
                  >
                    <GitCompare className="w-4 h-4" />
                    View diff
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleDiarize}
                  disabled={diarizing || !formData.transcript.trim()}
                  className="gap-2"
                >
                  {diarizing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
                  Identify speakers
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleRegenerateSoap}
                  disabled={regenerating || !formData.transcript.trim()}
                  className="gap-2"
                >
                  {regenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                  Regenerate SOAP
                </Button>
                {/* Regenerate throws the note away and writes a new one from
                    the transcript. Revise keeps it and changes what you ask
                    for — which is the difference between "that came out wrong"
                    and "that is nearly right". */}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowRefineDialog(true)}
                  disabled={!formData.notes.trim()}
                  className="gap-2"
                >
                  <Sparkles className="w-4 h-4" />
                  Revise
                </Button>
              </div>
            </div>

            {/* Retained recording, when the note was captured by the scribe. */}
            {note?.audioPath && (
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <AudioLines className="w-4 h-4 text-primary" />
                    Encounter recording
                    {note.audioDurationSeconds != null && (
                      <span className="text-xs font-normal text-muted-foreground">
                        {formatDuration(note.audioDurationSeconds)}
                      </span>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleRetranscribe}
                    disabled={retranscribing}
                    className="gap-2"
                  >
                    {retranscribing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                    Re-transcribe
                  </Button>
                </div>
                {audioUrl ? (
                  <audio controls src={audioUrl} className="w-full" />
                ) : (
                  <p className="text-xs text-muted-foreground">Preparing playback…</p>
                )}
              </div>
            )}

            {turns.length > 0 && (
              <div className="space-y-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowTurns((v) => !v)}
                  className="gap-2 -ml-2"
                >
                  <Users className="w-4 h-4" />
                  {showTurns ? "Hide" : "Show"} speaker view ({turns.length} turns)
                </Button>
                {showTurns && (
                  <div className="rounded-lg border border-border p-4 max-h-[300px] overflow-y-auto">
                    <TranscriptTurns turns={turns} />
                  </div>
                )}
              </div>
            )}

            <Textarea
              value={formData.transcript}
              onChange={(e) => {
                setFormData({ ...formData, transcript: e.target.value });
                // Turns describe the text they came from; editing it invalidates them.
                if (turns.length) { setTurns([]); setShowTurns(false); }
              }}
              placeholder="Paste or edit the visit transcript here..."
              className="min-h-[180px] resize-y font-mono text-sm"
            />
            {formData.status === "rejected" && formData.rejectionReason && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                <div className="font-medium mb-1">Rejected</div>
                <div className="text-destructive/90">{formData.rejectionReason}</div>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button variant="outline" size="sm" onClick={handleApprove} className="gap-2 border-success/40 text-success hover:text-success dark:text-success">
                <CheckCircle2 className="w-4 h-4" />
                Approve
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => { setRejectDraft(formData.rejectionReason || ""); setShowRejectDialog(true); }}
                className="gap-2 border-destructive/40 text-destructive hover:text-destructive"
              >
                <XCircle className="w-4 h-4" />
                Reject
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setFormData((p) => ({ ...p, status: "pending_review" }))}
                className="gap-2"
              >
                Mark pending
              </Button>
            </div>
          </div>

          <Dialog open={showRejectDialog} onOpenChange={setShowRejectDialog}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Reject note</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <Label htmlFor="reject-reason">Reason</Label>
                <Textarea
                  id="reject-reason"
                  value={rejectDraft}
                  onChange={(e) => setRejectDraft(e.target.value)}
                  placeholder="e.g. Missing physical exam; regenerate after adding vitals."
                  className="min-h-[100px]"
                />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setShowRejectDialog(false)}>Cancel</Button>
                  <Button variant="destructive" onClick={handleReject}>Reject note</Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <NoteRefineDialog
            open={showRefineDialog}
            onOpenChange={setShowRefineDialog}
            note={formData.notes}
            transcript={formData.transcript}
            sections={note?.sections?.map((s) => ({ heading: s.heading }))}
            noteLanguage={note?.noteLanguage ?? null}
            patientId={note?.patientId ?? null}
            onApply={(revised) => {
              // Held in the form, not written. The clinician still has to save,
              // which keeps a revision on the same footing as anything else
              // they type into the note.
              setPreviousSoap(formData.notes);
              setFormData((prev) => ({ ...prev, notes: revised }));
            }}
          />

          <SoapDiffDialog
            open={showDiffDialog}
            onOpenChange={setShowDiffDialog}
            previous={previousSoap || ""}
            next={formData.notes}
            onKeepNew={() => setShowDiffDialog(false)}
            onRevert={handleRevertSoap}
          />


          {/* Clinical Notes Card */}
          <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                  <FileText className="w-5 h-5 text-accent-foreground" />
                </div>
                <h2 className="font-medium text-foreground">Clinical Notes</h2>
              </div>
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
                      Stop Dictation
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

            {isListening && (
              <div className="bg-destructive/10 border border-destructive/20 rounded-lg p-3 flex items-center gap-3">
                <div className="w-3 h-3 bg-destructive rounded-full animate-pulse" />
                <span className="text-sm text-destructive">
                  Listening... {interimTranscript && <span className="text-muted-foreground">"{interimTranscript}"</span>}
                </span>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) =>
                  setFormData({ ...formData, notes: e.target.value })
                }
                placeholder="Enter clinical notes, observations, assessment, and plan..."
                className="min-h-[300px] resize-y"
              />
            </div>
          </div>

          {/* AI Treatment Suggestions */}
          {!isNew && note && formData.notes && (
            <Collapsible open={showTreatmentSuggestions} onOpenChange={setShowTreatmentSuggestions}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between">
                  <span className="flex items-center gap-2">
                    <Lightbulb className="w-4 h-4 text-warning" />
                    AI Treatment Suggestions
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {showTreatmentSuggestions ? "Hide" : "Show"}
                  </span>
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-4">
                <TreatmentSuggestionsWidget
                  patientId={note?.patientId}
                  diagnosis={formData.chiefComplaint}
                  patientName={formData.patientName}
                  allergies={patientData.allergies}
                  currentMedications={patientData.medications}
                />
              </CollapsibleContent>
            </Collapsible>
          )}

          {/* AI Coding Suggestions */}
          {!isNew && note && formData.notes && (
            <AICodingSuggestionsWidget
              patientId={note?.patientId}
              noteText={formData.notes}
              chiefComplaint={formData.chiefComplaint}
              diagnosis={note.diagnosis}
            />
          )}

          {/* Only where there is a transcript to check against — a note typed
              by hand has no source document, and offering the check on one
              would report the clinician's own words as unsupported. */}
          {formData.transcript.trim() && formData.notes.trim() && (
            <NoteGroundingPanel
              transcript={turns.length ? turnsToPrompt(turns) : formData.transcript}
              note={formData.notes}
              chartContext={formatChartContext({
                allergies: patientData.allergies,
                medications: patientData.medications,
              })}
              patientId={note?.patientId ?? null}
            />
          )}

          {/* Timestamps */}
          {!isNew && note && (
            <div className="text-sm text-muted-foreground text-center space-y-1">
              <p>Created: {note.createdAt.toLocaleString()}</p>
              <p>Last updated: {note.updatedAt.toLocaleString()}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
