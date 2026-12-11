import { AICodingSuggestionsWidget } from "./AICodingSuggestionsWidget";
import { noteCodeSystem, diagnosisHeading } from "../../../server/src/ohip/note-label";
import { useAccountCapabilities } from '@/lib/accountCapabilities';
import { confirmAiDraftReview, withScribeConsentLine } from '@/lib/aiDraftReview';
import { useState, useEffect, useCallback, useRef } from "react";
import { ArrowLeft, Save, Trash2, User, FileText, Mic, MicOff, Printer, CheckSquare, FileDown, Loader2, Lightbulb, CheckCircle2, XCircle, RefreshCw, ClipboardList, GitCompare, Users, AudioLines, Sparkles } from "lucide-react";
import { SoapDiffDialog } from "./SoapDiffDialog";
import { NoteRefineDialog } from "./NoteRefineDialog";
import { PhotoNoteImport } from "./PhotoNoteImport";
import { WrittenNoteReview } from "./WrittenNoteReview";
import { structureWrittenNote } from "@/lib/structureWrittenNote";
import { SOAP_SECTIONS, splitByHeadings } from "@/lib/noteTemplate";
import { TranscriptTurns } from "./TranscriptTurns";
import { ScribeConsent } from "./ScribeConsent";
import { NoteGroundingPanel } from "./NoteGroundingPanel";
import { NewConsultationDialog, type NewConsultationPatient } from "./NewConsultationDialog";
import { extractSoapNote, formatDuration, normalizeTurns, turnsToPrompt } from "@/lib/scribe";
import type { TranscriptTurn } from "@/types/medical";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AUTOSAVE_DELAY_MS,
  describeSaveState,
  draftIsStale,
  draftsDiffer,
  isDraftWorthRestoring,
  shouldAutosave,
  type SaveState,
  type StoredDraft,
} from "@/lib/noteDraft";
import { deleteDraft, fetchDraft, saveDraft } from "@/lib/noteDraftStore";
import { NoteStatus, Patient, PatientNote, ViewType } from "@/types/medical";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api/client";
import { transcribeAudio } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { emitPilotMetric, retainedRatio } from "@/lib/pilotMetrics";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import { printContent } from "@/utils/printUtils";
import { escapeHtml } from "@/lib/htmlEscape";
import { CLINICAL_PDF_TEMPLATES, ClinicalNotePdfFormat, PdfExportRecord, generateClinicalNotePdf } from "@/utils/pdfGenerator";
import { usePdfTemplatePreferences } from "@/hooks/usePdfTemplatePreferences";
import { NoteToTaskDialog } from "./NoteToTaskDialog";
import { TreatmentSuggestionsWidget } from "./TreatmentSuggestionsWidget";
import { NotePresenceIndicator } from "./NotePresenceIndicator";
import { formatChartContext } from "@/lib/chartContext";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { formatClinicTime, formatDocumentCalendarDate, formatDocumentDate } from "@/lib/clinicTime";

interface NoteDetailViewProps {
  showOhipCoding?: boolean;
  note: PatientNote | null;
  /**
   * The charts a note may be filed against.
   *
   * The patient used to be a free-text box, so a note could be stored with
   * `patient_id: null` against whatever was typed — on no chart, invisible
   * from the patient's own record, and indistinguishable from a note about
   * someone else with a similar name. A blank field produced one titled
   * "Unnamed Patient".
   */
  patients?: Patient[];
  onPatientLinked?: (patient: NewConsultationPatient) => void;
  onBack: () => void;
  onSave: (note: PatientNote) => void | Promise<boolean | void>;
  onDelete?: (noteId: string) => void | Promise<boolean | void>;
  isNew?: boolean;
  onNavigate?: (view: ViewType) => void;
  onAskAi?: (context: {
    noteId?: string;
    patientId?: string | null;
    patientName?: string;
    transcript?: string;
    clinicalNote?: string;
    diagnosis?: string;
  }) => void;
}

interface NoteAddendumRow {
  id: string;
  body: string;
  reason: string;
  created_at: string;
}

interface NoteRevisionRow {
  id: string;
  version: number;
  action: string;
  created_at: string;
}

interface NoteCosignRow {
  id: string;
  physician_id: string;
  attested_by: string;
  signed_at: string;
}

const EMPTY_SOAP_NOTE = "Subjective:\n\nObjective:\n\nAssessment:\n\nPlan:\n";
const MIN_SOURCE_LENGTH = 10;

function writtenNoteTitle(text: string, source?: string) {
  if (source !== undefined) {
    const { sections, preamble } = splitByHeadings(text, SOAP_SECTIONS.map(section => section.heading));
    text = sections.Subjective || preamble || source;
  }
  return text.trim().split("\n", 1)[0].trim().slice(0, 200) || "Not specified";
}

export function NoteDetailView({
  note,
  onBack,
  onSave,
  onDelete,
  isNew = false,
  showOhipCoding = false,
  onNavigate,
  onAskAi,
  patients = [],
  onPatientLinked,
}: NoteDetailViewProps) {

  const { scribe, signNotes, clinicalDecision, typedNotes } = useAccountCapabilities();
  const { user } = useAuth();
  const { logAction } = useAuditLog();
  const { toast } = useToast();
  const { defaultTemplate } = usePdfTemplatePreferences();
  const [showTaskDialog, setShowTaskDialog] = useState(false);
  const [showEmailDialog, setShowEmailDialog] = useState(false);
  const [emailTo, setEmailTo] = useState("");
  const [emailSending, setEmailSending] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showNotePreview, setShowNotePreview] = useState(false);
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
  const [patientData, setPatientData] = useState<{
    allergies?: string[];
    medications?: string[];
    /** Read for the signing read-back: a name alone does not identify a patient. */
    dateOfBirth?: string | null;
  }>({});
  /**
   * The chart this note is filed against.
   *
   * Seeded from the note and only choosable while it is absent. A note already
   * on a chart cannot be moved to another one: that would relocate a clinical
   * record between patients with no trace, which is the hazard the scribe's
   * patient binding closes on the other side of the workflow.
   */
  const [chartPatientId, setChartPatientId] = useState(note?.patientId ?? "");
  const [linkPatientOpen, setLinkPatientOpen] = useState(false);
  const [linkedReference, setLinkedReference] = useState("");

  /**
   * Unsaved edits, kept out of the note itself.
   *
   * Nothing saved until the clinician pressed Save, so a tab that died during
   * review took every edit with it — and review is where a scribe-drafted note
   * becomes correct, so it is the work worth the most. It does not autosave
   * into `patient_notes` because every update there snapshots a revision.
   */
  const [saveState, setSaveState] = useState<SaveState>('clean');
  const [pendingDraft, setPendingDraft] = useState<StoredDraft | null>(null);
  /** The text last written durably, so 'dirty' means something specific. */
  const savedTextRef = useRef<{ chiefComplaint: string; notes: string; transcript: string } | null>(null);
  const [formData, setFormData] = useState({
    patientName: "",
    chiefComplaint: "",
    notes: isNew || typedNotes ? "" : EMPTY_SOAP_NOTE,
    transcript: "",
    status: "draft" as NoteStatus,
    rejectionReason: "",
  });
  const [regenerating, setRegenerating] = useState(false);
  const [savingWritten, setSavingWritten] = useState(false);
  const [writtenDraft, setWrittenDraft] = useState<{ source: string; generatedAt: Date } | null>(null);
  const [imageImportedAt, setImageImportedAt] = useState<Date | undefined>();
  const fromImage = Boolean(imageImportedAt || note?.noteSource === 'image/upload');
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
  const [audioUnavailable, setAudioUnavailable] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [retranscribing, setRetranscribing] = useState(false);
  const [addenda, setAddenda] = useState<NoteAddendumRow[]>([]);
  const [revisions, setRevisions] = useState<NoteRevisionRow[]>([]);
  const [cosignatures, setCosignatures] = useState<NoteCosignRow[]>([]);
  const [addendumBody, setAddendumBody] = useState("");
  const [addendumReason, setAddendumReason] = useState("");
  const [cosignerId, setCosignerId] = useState("");
  const [recordBusy, setRecordBusy] = useState(false);
  const [showSignDialog, setShowSignDialog] = useState(false);
  const [attested, setAttested] = useState(false);
  const [signing, setSigning] = useState(false);

  const isLocked = Boolean(note?.signedAt) || (!isNew && note?.status === "approved");
  const consultationNote = Boolean(note?.appointmentId || note?.aiDraft || note?.audioPath || note?.transcript?.trim() ||
    note?.transcriptTurns?.length || note?.status === 'pending_review' || note?.status === 'rejected');
  const newWrittenNote = isNew && !isLocked && !consultationNote;
  const writing = newWrittenNote && !writtenDraft;

  // Fetch patient data for treatment suggestions
  useEffect(() => {
    if (clinicalDecision && note?.patientId) {
      api
        .from("patients")
        .select("allergies, current_medications, date_of_birth")
        .eq("id", note.patientId)
        .single()
        .then(({ data }) => {
          if (data) {
            setPatientData({
              allergies: data.allergies || [],
              medications: data.current_medications || [],
              dateOfBirth: data.date_of_birth ?? null,
            });
          }
        });
    }
  }, [note?.patientId, clinicalDecision]);

  const handlePrint = () => {
    if (!confirmAiDraftReview(Boolean(fromImage || note?.aiDraft || note?.regeneratedAt || formData.transcript || previousSoap !== null), isLocked)) return;
    const noteContent = `
      <h2 style="margin-bottom: 8px;">Patient: ${escapeHtml(formData.patientName)}</h2>
      <p style="margin-bottom: 16px;"><strong>Chief Complaint:</strong> ${escapeHtml(formData.chiefComplaint)}</p>
      <div style="white-space: pre-wrap; line-height: 1.6;">${escapeHtml(formData.notes)}</div>
      ${note?.createdAt ? `<p style="margin-top: 24px; font-size: 12px; color: #666;">Created: ${note.createdAt.toLocaleString()}</p>` : ''}
    `;
    printContent('Clinical Note', noteContent);
  };

  /** The chart record backing this note, when one has been chosen. */
  const chartPatient = patients.find((patient) => patient.id === chartPatientId);
  /**
   * The name is the chart's, never a typed one. Legacy notes carry a name and
   * no chart; theirs is shown until one is picked, so the clinician can see
   * who the note was written about while choosing.
   */
  const chartPatientName =
    // A signed note keeps the name it was signed under. The chart may have
    // been corrected since — a spelling fixed, a name changed — but the
    // document is immutable, and showing a name the clinician never attested
    // to would make the screen disagree with the record it is displaying.
    isLocked || !chartPatient
      ? formData.patientName
      : `${chartPatient.firstName} ${chartPatient.lastName}`;
  /** Whether this note still needs to be put on a chart. */
  const needsChart = !note?.patientId;
  /**
   * The one id every patient-facing call reads.
   *
   * `note?.patientId` alone is null while a legacy note is being linked, so
   * the grounding check, the retained audio and the transcription would run
   * with no chart against a note that is about to have one. Splitting these
   * two is the same defect the scribe carried.
   */
  const notePatientId = chartPatientId || note?.patientId || null;

  const buildCurrentNote = (): PatientNote => {
    const now = new Date();
    return {
      id: note?.id || crypto.randomUUID(),
      patientId: notePatientId,
      appointmentId: note?.appointmentId,
      patientName: chartPatientName.trim() || "Unnamed Patient",
      chiefComplaint: formData.chiefComplaint.trim() || "Not specified",
      notes: formData.notes.trim() || "No clinical notes entered.",
      status: note?.status ?? "draft",
      signedAt: note?.signedAt,
      signedBy: note?.signedBy,
      diagnosis: note?.diagnosis,
      treatmentPlan: note?.treatmentPlan,
      followUpDate: note?.followUpDate,
      createdAt: note?.createdAt || now,
      updatedAt: now,
    };
  };

  const handleDownloadPdf = async (format: ClinicalNotePdfFormat, avsOverride?: string) => {
    if (!confirmAiDraftReview(Boolean(avsOverride || fromImage || note?.aiDraft || note?.regeneratedAt || formData.transcript || previousSoap !== null), !avsOverride && isLocked)) return;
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

    const physicianName = user && currentNote.signedBy === user.id ? user.user_metadata?.full_name : undefined;
    const record = generateClinicalNotePdf({ note: currentNote, physicianName, format, avsContent: avsOverride });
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
      // A dedicated documentation function, not the open-ended chat. The
      // prompt lives server-side with every other function's, and medical-chat
      // itself is behind the clinical gate — an after-visit summary restates
      // what the clinician wrote and must keep working in a
      // documentation-only deployment.
      const { data, error } = await api.functions.invoke('after-visit-summary', {
        body: {
          patientId: note.patientId ?? null,
          patientName: formData.patientName,
          chiefComplaint: formData.chiefComplaint,
          noteText: formData.notes,
        },
      });

      if (error) throw error;

      const content = typeof (data as { content?: unknown })?.content === 'string'
        ? (data as { content: string }).content
        : '';

      setAvsContent(content || "After-Visit Summary could not be generated. Please try again.");
    } catch {
      setAvsContent("Error generating summary. Please try again.");
    } finally {
      setAvsLoading(false);
    }
  };

  const printAVS = () => {
    if (!confirmAiDraftReview(true, false)) return;
    const content = `
      <h2 style="margin-bottom: 16px;">After-Visit Summary</h2>
      <p style="margin-bottom: 8px;"><strong>Patient:</strong> ${escapeHtml(formData.patientName)}</p>
      <p style="margin-bottom: 16px;"><strong>Visit Date:</strong> ${new Date().toLocaleDateString()}</p>
      <div style="white-space: pre-wrap; line-height: 1.8;">${escapeHtml(avsContent)}</div>
      <p style="margin-top: 24px; font-size: 12px; color: #666;">Questions? Contact your healthcare provider.</p>
    `;
    printContent('After-Visit Summary', content);
  };

  const [consentAction, setConsentAction] = useState<'dictate' | { source: string } | null>(null);
  const [dictationPatient, setDictationPatient] = useState<string | null>(null);
  const hasDictationConsent = Boolean(notePatientId && dictationPatient === notePatientId);
  const {
    isListening,
    isTranscribing,
    error: dictationError,
    canRetryTranscription,
    retryTranscription,
    transcript,
    interimTranscript,
    isSupported,
    toggleListening,
    clearTranscript,
  } = useVoiceDictation({ patientId: notePatientId, authoritative: "server", aiConsent: hasDictationConsent });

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

  const loadRecordHistory = useCallback(async (noteId: string) => {
    const [addendaRes, revisionsRes, cosignRes] = await Promise.all([
      api.from("note_addenda").select("id, body, reason, created_at").eq("note_id", noteId).order("created_at", { ascending: false }),
      api.from("note_revisions").select("id, version, action, created_at").eq("note_id", noteId).order("created_at", { ascending: false }),
      api.from("note_cosignatures").select("id, physician_id, attested_by, signed_at").eq("note_id", noteId).order("signed_at", { ascending: false }),
    ]);
    setAddenda((addendaRes.data as NoteAddendumRow[]) || []);
    setRevisions((revisionsRes.data as NoteRevisionRow[]) || []);
    setCosignatures((cosignRes.data as NoteCosignRow[]) || []);
  }, []);

  useEffect(() => {
    if (note) {
      setFormData({
        patientName: note.patientName,
        chiefComplaint: note.chiefComplaint,
        notes: note.notes,
        transcript: scribe ? note.transcript || "" : "",
        status: (note.status as NoteStatus) || "approved",
        rejectionReason: note.rejectionReason || "",
      });
      setChartPatientId(note.patientId ?? "");
      savedTextRef.current = {
        chiefComplaint: note.chiefComplaint,
        notes: note.notes,
        transcript: scribe ? note.transcript || "" : "",
      };
      setTurns(scribe ? note.transcriptTurns ?? [] : []);
      setShowTurns(scribe && (note.transcriptTurns?.length ?? 0) > 0);
    } else {
      setChartPatientId("");
      savedTextRef.current = null;
      setFormData({
        patientName: "",
        chiefComplaint: "",
        notes: isNew || typedNotes ? "" : EMPTY_SOAP_NOTE,
        transcript: "",
        status: "draft",
        rejectionReason: "",
      });
      setTurns([]);
      setShowTurns(false);
    }
    setImageImportedAt(undefined);
    setWrittenDraft(null);
    setConsentAction(null);
    setAddenda([]);
    setRevisions([]);
    setCosignatures([]);
    setAddendumBody("");
    setAddendumReason("");
    setCosignerId("");
    setSaveState('clean');
    setPendingDraft(null);
  }, [note, isNew, typedNotes, scribe]);

  useEffect(() => {
    if (!note?.id || isNew) return;
    let cancelled = false;
    void (async () => {
      const [addendaRes, revisionsRes, cosignRes] = await Promise.all([
        api.from("note_addenda").select("id, body, reason, created_at").eq("note_id", note.id).order("created_at", { ascending: false }),
        api.from("note_revisions").select("id, version, action, created_at").eq("note_id", note.id).order("created_at", { ascending: false }),
        api.from("note_cosignatures").select("id, physician_id, attested_by, signed_at").eq("note_id", note.id).order("signed_at", { ascending: false }),
      ]);
      if (cancelled) return;
      setAddenda((addendaRes.data as NoteAddendumRow[]) || []);
      setRevisions((revisionsRes.data as NoteRevisionRow[]) || []);
      setCosignatures((cosignRes.data as NoteCosignRow[]) || []);
    })();
    return () => { cancelled = true; };
  }, [note?.id, isNew]);

  // Resolve a playback URL for the retained recording. Signed URLs are
  // short-lived, so this re-runs whenever a different note is opened rather
  // than being cached with the note.
  useEffect(() => {
    let cancelled = false;
    setAudioUrl(null);
    setAudioUnavailable(false);
    if (!scribe || !note?.audioPath) return;

    void (async () => {
      const { data, error } = await api.storage
        .from('patient-documents')
        .createSignedUrl(note.audioPath!, 3600);
      if (cancelled) return;
      if (error) {
        setAudioUnavailable(true);
        return;
      }
      setAudioUrl(data?.signedUrl ?? null);
    })();

    return () => { cancelled = true; };
  }, [note?.audioPath, scribe]);

  const buildSaveNote = (overrides: Partial<PatientNote> = {}): PatientNote => {
    const now = new Date();
    return {
      id: note?.id || crypto.randomUUID(),
      patientId: notePatientId,
      appointmentId: note?.appointmentId,
      patientName: chartPatientName.trim() || "Unnamed Patient",
      chiefComplaint: newWrittenNote ? writtenNoteTitle(formData.notes, writtenDraft?.source) : formData.chiefComplaint.trim() || "Not specified",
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
      regeneratedAt: writtenDraft?.generatedAt ?? imageImportedAt ?? (typedNotes && previousSoap !== null ? now : note?.regeneratedAt),
      noteSource: fromImage ? 'image/upload' : undefined,
      signedAt: note?.signedAt,
      signedBy: note?.signedBy,
      contentHash: note?.contentHash,
      version: note?.version,
      ...overrides,
    };
  };

  /** Splits the transcript into speaker turns. Shared by the button and re-transcription. */
  const diarize = useCallback(async (text: string): Promise<TranscriptTurn[]> => {
    if (text.trim().length < 20) return [];
    setDiarizing(true);
    try {
      const { data, error } = await api.functions.invoke('diarize-transcript', {
        body: {
          transcript: text,
          patientId: notePatientId,
          // Consent-gated server-side. Without this the call was refused with
          // a 403, so speaker turns never appeared on a stored note. The
          // sibling calls (regenerate-soap here, diarize in VoiceNoteGenerator)
          // send it the same way.
          aiConsent: true,
        },
      });
      if (error) throw error;
      const parsed = normalizeTurns(data);
      setTurns(parsed);
      if (parsed.length) setShowTurns(true);
      return parsed;
    } catch {
      return [];
    } finally {
      setDiarizing(false);
    }
  }, [notePatientId]);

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
    if (isLocked || !note?.audioPath) return;
    setRetranscribing(true);
    try {
      const { data: signed, error: signError } = await api.storage
        .from('patient-documents')
        .createSignedUrl(note.audioPath, 300);
      if (signError || !signed?.signedUrl) throw new Error('Could not read the stored recording');

      const audioResponse = await fetch(signed.signedUrl);
      if (!audioResponse.ok) throw new Error('Could not download the stored recording');
      const blob = await audioResponse.blob();

      const { data, error } = await transcribeAudio(blob, 'recording.wav', note.patientId, null, true);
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
    } catch (e) {
      toast({ title: "Re-transcription failed", description: e?.message || "Unknown error", variant: "destructive" });
    } finally {
      setRetranscribing(false);
    }
  };

  const acceptWrittenDraft = (soap: string, source: string, image: boolean) => {
    const generatedAt = new Date();
    if (image) setImageImportedAt(generatedAt);
    setWrittenDraft({ source, generatedAt });
    setFormData(prev => ({ ...prev, notes: soap, transcript: image && scribe ? source : '', status: 'draft', rejectionReason: '' }));
  };

  const handleRegenerateSoap = async (original?: string) => {
    if (isLocked || regenerating) return;
    const source = original ?? (typedNotes ? formData.notes : formData.transcript);
    if (newWrittenNote) {
      if ((!scribe && !typedNotes) || !notePatientId || source.trim().length < MIN_SOURCE_LENGTH) return;
      if (scribe && !hasDictationConsent) {
        setConsentAction({ source });
        return;
      }
    } else if (!typedNotes && !fromImage && formData.transcript.trim().length < MIN_SOURCE_LENGTH) {
      toast({ title: "Transcript too short", description: "Add at least a few sentences of transcript first.", variant: "destructive" });
      return;
    }
    setRegenerating(true);
    const priorSoap = formData.notes;
    try {
      let soap: string;
      if (typedNotes || fromImage) {
        soap = await structureWrittenNote(source, notePatientId, fromImage ? 'image/upload' : undefined);
      } else {
        const { data, error } = await api.functions.invoke('regenerate-soap-from-transcript', { body: {
          // Speaker labels sharpen the note when they exist; the flat
          // transcript is the fallback.
          transcript: !newWrittenNote && turns.length ? turnsToPrompt(turns) : source,
          patientName: formData.patientName,
          chiefComplaint: formData.chiefComplaint,
          patientId: notePatientId,
          aiConsent: true,
        } });
        if (error) throw error;
        soap = extractSoapNote(data);
      }
      if (!soap) throw new Error('No SOAP note returned');
      if (newWrittenNote) {
        acceptWrittenDraft(soap, source, fromImage);
        return;
      }
      setPreviousSoap(priorSoap);
      const written = typedNotes || fromImage;
      setFormData((prev) => ({ ...prev, notes: written ? soap : withScribeConsentLine(soap, priorSoap), status: written ? "draft" : "pending_review", rejectionReason: "" }));
      setShowDiffDialog(true);
      toast({ title: typedNotes ? "Structured draft ready" : "SOAP regenerated", description: "Review the changes before saving." });
    } catch (e) {
      toast({ title: writing ? 'Could not generate note' : 'Regeneration failed', description: e?.message || "Unknown error", variant: "destructive" });
    } finally {
      setRegenerating(false);
    }
  };

  const handleRevertSoap = () => {
    if (previousSoap === null) return;
    setFormData((prev) => ({ ...prev, notes: previousSoap }));
    if (typedNotes) setPreviousSoap(null);
    setShowDiffDialog(false);
    toast({ title: "Reverted", description: "Restored the previous SOAP note." });
  };

  /**
   * Approving is signing, and signing is irreversible.
   *
   * isLocked is `signedAt || status === "approved"`, and a database trigger
   * enforces immutability from that point — so this single click used to make
   * the note permanently uneditable with no confirmation and nothing
   * identifying which patient's record was being attested to. Corrections
   * afterwards are addenda only.
   *
   * The read-back is the control that matters. Wrong-patient documentation is
   * caught by showing the clinician who they are signing for, not by asking
   * them whether they are sure.
   */
  const openSignDialog = () => {
    if (!signNotes) return;
    if (!notePatientId || !formData.notes.trim() || formData.notes.trim() === EMPTY_SOAP_NOTE.trim()) {
      toast({ title: "Link a patient and enter the note before finalizing", variant: "destructive" });
      return;
    }
    setAttested(false);
    setShowSignDialog(true);
  };

  const handleApprove = async () => {
    if (!signNotes) return;
    setSigning(true);
    const ok = await onSave(buildSaveNote({ status: "approved", rejectionReason: undefined }));
    setSigning(false);
    if (ok === false) return;
    setShowSignDialog(false);
    setFormData((prev) => ({ ...prev, status: "approved", rejectionReason: "", transcript: "" }));
    setTurns([]);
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

  const handleReject = async () => {
    if (!rejectDraft.trim()) {
      toast({ title: "Reason required", description: "Add a short rejection reason.", variant: "destructive" });
      return;
    }
    const ok = await onSave(buildSaveNote({ status: "rejected", rejectionReason: rejectDraft.trim() }));
    if (ok === false) return;
    setFormData((prev) => ({ ...prev, status: "rejected", rejectionReason: rejectDraft.trim() }));
    // The explicit "this draft is wrong" signal — the pilot's critical-
    // corrections metric. The reason itself stays on the note, not here.
    emitPilotMetric(user?.id, 'note_rejected', { noteId: note?.id ?? null });
    setShowRejectDialog(false);
    toast({ title: "Note rejected", description: "Reason saved with the note." });
  };


  /**
   * Looks for edits left behind by a session that ended before a save.
   *
   * Read-only. Nothing is restored or deleted until the clinician says which,
   * because the alternative is a screen that silently replaces what is in the
   * record with text nobody has looked at.
   */
  useEffect(() => {
    if (!note?.id || isNew || isLocked) return;
    let cancelled = false;
    void (async () => {
      const { data } = await fetchDraft(note.id);
      if (cancelled || !data) return;
      const current = {
        chiefComplaint: note.chiefComplaint,
        notes: note.notes,
        transcript: scribe ? note.transcript || '' : '',
      };
      const draft = scribe ? data : { ...data, transcript: '' };
      if (isDraftWorthRestoring(draft, current)) setPendingDraft(draft);
      else void deleteDraft(note.id);
    })();
    return () => { cancelled = true; };
  }, [isLocked, isNew, note, scribe]);

  /**
   * Writes the draft a few seconds after typing stops.
   *
   * The timer is reset by every change, so a clinician typing continuously
   * produces one write when they pause rather than one per word.
   */
  useEffect(() => {
    const noteId = note?.id ?? null;
    const fields = {
      chiefComplaint: formData.chiefComplaint,
      notes: formData.notes,
      transcript: formData.transcript,
    };
    const saved = savedTextRef.current;
    const dirty = saved ? draftsDiffer(saved, fields) : false;

    if (!shouldAutosave({ noteId, locked: isLocked, isNew, saving: saveState === 'saving', dirty })) {
      return;
    }
    setSaveState('unsaved');
    const timer = setTimeout(() => {
      void (async () => {
        if (!user || !noteId) return;
        setSaveState('saving');
        const { error } = await saveDraft({
          noteId,
          physicianId: user.id,
          baseVersion: note?.version ?? null,
          fields,
        });
        if (error) {
          setSaveState('failed');
          return;
        }
        savedTextRef.current = fields;
        setSaveState('saved');
      })();
    }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [formData.chiefComplaint, formData.notes, formData.transcript, isLocked, isNew, note, saveState, user]);

  const handleRestoreDraft = () => {
    if (!pendingDraft) return;
    setFormData((prev) => ({
      ...prev,
      chiefComplaint: pendingDraft.chiefComplaint,
      notes: pendingDraft.notes,
      transcript: pendingDraft.transcript,
    }));
    savedTextRef.current = {
      chiefComplaint: pendingDraft.chiefComplaint,
      notes: pendingDraft.notes,
      transcript: pendingDraft.transcript,
    };
    setPendingDraft(null);
    setSaveState('clean');
  };

  const handleDiscardDraft = async () => {
    if (!pendingDraft) return;
    const { error } = await deleteDraft(pendingDraft.noteId);
    if (error) {
      toast({
        title: 'Could not discard the draft',
        description: error.message,
        variant: 'destructive',
      });
      return;
    }
    setPendingDraft(null);
  };

  const handleSave = async () => {
    if (isLocked) return;
    if (!notePatientId) {
      toast({
        title: "Choose a patient",
        description:
          "A note has to be on a chart. Without one it is filed against a name and appears on nobody's record.",
        variant: "destructive",
      });
      return;
    }
    if (newWrittenNote && !formData.notes.trim()) return;
    if (!newWrittenNote && !formData.chiefComplaint.trim()) {
      toast({
        title: "Missing Information",
        description: "Please fill in the chief complaint.",
        variant: "destructive",
      });
      return;
    }

    const savedNote = buildSaveNote();
    const ok = await onSave(savedNote);
    if (ok === false) return;
    // In the record now, so it is no longer unsaved work. Left behind, the
    // draft would be offered back on the next visit as though the save had not
    // happened.
    if (note?.id) {
      const { error } = await deleteDraft(note.id);
      if (error) toast({ title: 'The saved note’s recovery draft could not be cleared.' });
    }
    savedTextRef.current = {
      chiefComplaint: savedNote.chiefComplaint,
      notes: savedNote.notes,
      transcript: savedNote.transcript || '',
    };
    setSaveState('clean');
    toast({
      title: isNew ? "Note Created" : "Note Saved",
      description: `Patient note for ${savedNote.patientName} has been ${isNew ? "created" : "updated"}.`,
    });
  };

  const saveWrittenDraft = async () => {
    if (savingWritten) return;
    setSavingWritten(true);
    try { await handleSave(); } finally { setSavingWritten(false); }
  };

  const handleDelete = async () => {
    if (isLocked || !note || !onDelete) return;
    setShowDeleteConfirm(true);
  };

  const confirmDelete = async () => {
    if (isLocked || !note || !onDelete) return;
    const ok = await onDelete(note.id);
    setShowDeleteConfirm(false);
    if (ok === false) return;
    toast({
      title: "Note Deleted",
      description: "The patient note has been removed.",
    });
    onBack();
  };

  const handleAddAddendum = async () => {
    if (!note?.id) return;
    if (addendumBody.trim().length < 1 || addendumReason.trim().length < 3) {
      toast({
        title: "Addendum needs a correction reason",
        description: "Write the addendum and a reason of at least three characters.",
        variant: "destructive",
      });
      return;
    }
    setRecordBusy(true);
    const { error } = await api.rpc("add_note_addendum", {
      p_note_id: note.id,
      p_body: addendumBody.trim(),
      p_reason: addendumReason.trim(),
    });
    setRecordBusy(false);
    if (error) {
      toast({ title: "Could not add addendum", description: error.message, variant: "destructive" });
      return;
    }
    setAddendumBody("");
    setAddendumReason("");
    toast({ title: "Addendum recorded", description: "The signed note itself was not changed." });
    await loadRecordHistory(note.id);
  };

  const handleCosign = async () => {
    if (!note?.id) return;
    setRecordBusy(true);
    const args: { p_note_id: string; p_cosigner_id?: string } = { p_note_id: note.id };
    const other = cosignerId.trim();
    if (other) args.p_cosigner_id = other;
    const { error } = await api.rpc("cosign_note", args);
    setRecordBusy(false);
    if (error) {
      toast({ title: "Could not co-sign", description: error.message, variant: "destructive" });
      return;
    }
    setCosignerId("");
    toast({ title: "Co-signature recorded" });
    await loadRecordHistory(note.id);
  };

  const patientReference = (
    <>
      {needsChart && !chartPatientId ? (
        <Button variant="outline" onClick={() => setLinkPatientOpen(true)}>Link patient reference</Button>
      ) : (
        <p className="break-words text-sm font-medium">Patient reference · {chartPatient?.externalReference || linkedReference || chartPatientName}</p>
      )}
      {linkPatientOpen && <NewConsultationDialog open forNote onOpenChange={setLinkPatientOpen} onStarted={patient => {
        setChartPatientId(patient.id);
        setLinkedReference(patient.externalReference || "");
        setFormData(prev => ({ ...prev, patientName: `${patient.firstName} ${patient.lastName}` }));
        onPatientLinked?.(patient);
      }} />}
    </>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="flex max-h-[42dvh] shrink-0 flex-col gap-3 overflow-y-auto border-b bg-card p-3 sm:flex-row sm:items-start sm:justify-between md:px-6 md:py-4">
        <div className="flex items-center gap-3 min-w-0">
          <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back" className="touch-target shrink-0">
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div className="flex flex-col">
            <h1 className="text-xl font-bold text-foreground">
              {isNew ? "New Clinical Note" : isLocked ? "Finalized Note" : "Clinical Note"}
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
                {formData.status === "pending_review" ? "Needs review" : formData.status === "approved" ? "Finalized" : formData.status === "draft" ? "Draft" : formData.status.charAt(0).toUpperCase() + formData.status.slice(1)}
              </Badge>
              {note?.id && !isNew && (
                <NotePresenceIndicator noteId={note.id} isEditing={!isLocked} />
              )}
            </div>
          </div>
        </div>
        {!newWrittenNote && <div className="flex items-center gap-2 flex-wrap justify-end">
          {formData.notes.trim() && (
            <Button variant="outline" onClick={() => setShowNotePreview(true)}>
              View Note
            </Button>
          )}
          {clinicalDecision && !isNew && note && formData.notes && (
            <Button
              variant="outline"
              onClick={() => {
                setShowTreatmentSuggestions(true);
                document.getElementById("treatment-suggestions")?.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
              }}
            >
              AI Treatment Suggestions
            </Button>
          )}
          {clinicalDecision && !isNew && note && onAskAi && (
            <Button
              variant="outline"
              onClick={() =>
                onAskAi({
                  noteId: note.id,
                  patientId: note.patientId ?? null,
                  patientName: formData.patientName,
                  transcript: formData.transcript,
                  clinicalNote: formData.notes,
                  diagnosis: note.diagnosis,
                })
              }
            >
              Ask AI
            </Button>
          )}
          {!isNew && note && (
            <Button
              variant="outline"
              onClick={() => {
                setEmailTo(String(user?.email || ""));
                setShowEmailDialog(true);
              }}
            >
              Send to Email
            </Button>
          )}
          <Button variant="outline" onClick={() => setShowPdfFormatDialog(true)} title="Download Note">
            <FileDown className="w-4 h-4 mr-2" />
            Download
          </Button>
          {signNotes && !isLocked && !isNew && (
            <Button variant="outline" onClick={openSignDialog}>
              Finalize Note
            </Button>
          )}
          {!isLocked && !isNew && onDelete && (
            <Button variant="ghost" size="icon" onClick={handleDelete} className="text-destructive hover:text-destructive" title="Delete note">
              <Trash2 className="w-5 h-5" />
            </Button>
          )}
          {!isLocked && (
            <Button variant="medical" onClick={handleSave} className="min-h-11">
              <Save className="w-4 h-4" />
              Save Changes
            </Button>
          )}
        </div>}
      </div>


      {/* Note to Task Dialog */}

      <Dialog open={showEmailDialog} onOpenChange={setShowEmailDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Send note to email</DialogTitle>
            <DialogDescription>
              This email will include clinical documentation. Send only to an authorized recipient.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="note-email-to">Send to</Label>
            <Input
              id="note-email-to"
              type="email"
              value={emailTo}
              onChange={(e) => setEmailTo(e.target.value)}
              placeholder="recipient@example.com"
              autoComplete="email"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setShowEmailDialog(false)} disabled={emailSending}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="medical"
              disabled={emailSending || !emailTo.trim() || !note?.id}
              onClick={async () => {
                if (!note?.id) return;
                if (!confirmAiDraftReview(Boolean(note.aiDraft || note.regeneratedAt || note.transcript), isLocked)) return;
                setEmailSending(true);
                const { error } = await api.emailClinicalNote(note.id, emailTo.trim());
                setEmailSending(false);
                if (error) {
                  toast({ title: "Could not send email", description: error.message, variant: "destructive" });
                  return;
                }
                toast({ title: "Note sent", description: `Clinical note emailed to ${emailTo.trim()}.` });
                setShowEmailDialog(false);
              }}
            >
              {emailSending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Send Note"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this clinical note?</DialogTitle>
            <DialogDescription>This action cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setShowDeleteConfirm(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={() => void confirmDelete()}>
              Delete Note
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>


      {/* After-Visit Summary Dialog */}
      {/* Signing. The last reversible moment in the note's life.
          
          Everything here is a read-back rather than a question. "Are you sure?"
          catches a misclick and nothing else; showing WHO is being signed for
          is what catches the wrong chart, which is the error that actually
          reaches a patient. */}
      <Dialog open={signNotes && showSignDialog} onOpenChange={(open) => !open && setShowSignDialog(false)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Approve and save this note</DialogTitle>
            <DialogDescription>
              Review the clinical documentation, then approve it. After approval, the note is finalized and further edits require an addendum.
            </DialogDescription>
          </DialogHeader>

          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 rounded-xl border bg-muted/35 p-4 text-sm">
            <dt className="text-muted-foreground">Patient reference</dt>
            <dd className="min-w-0 break-words font-medium">{chartPatient?.externalReference || linkedReference || chartPatientName} · {notePatientId?.slice(-8)}</dd>
            <dt className="text-muted-foreground">Created</dt>
            <dd className="font-medium">
              {note?.createdAt ? formatDocumentDate(note.createdAt) : "Now"}
            </dd>
            <dt className="text-muted-foreground">Note type</dt>
            <dd className="font-medium">Clinical note</dd>
          </dl>

          <div className="rounded-xl border border-sun-ink/30 bg-sun-wash p-4 text-sm leading-relaxed">
            <p className="font-semibold text-sun-ink">
              Approving finalizes this note.
            </p>
            <p className="text-muted-foreground mt-1">
              It cannot be freely edited afterwards. A correction has to be added as a dated addendum.
            </p>
          </div>

          <label className="flex min-h-10 cursor-pointer items-start gap-3 py-1 text-sm leading-relaxed">
            <Checkbox
              id="sign-attestation"
              checked={attested}
              onCheckedChange={(checked) => setAttested(checked === true)}
              className="mt-0.5"
            />
            <span>
              I have reviewed this clinical note and confirm it is an accurate record of this encounter.
            </span>
          </label>

          <div className="flex gap-2">
            {/* Disabled until attested: the checkbox is the act, not a formality
                to click past. */}
            <Button type="button" onClick={handleApprove} disabled={!attested || signing}>
              {signing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              Approve and save
            </Button>
            <Button type="button" variant="ghost" onClick={() => setShowSignDialog(false)}>
              Keep editing
            </Button>
          </div>
        </DialogContent>
      </Dialog>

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
            {CLINICAL_PDF_TEMPLATES.filter(template => clinicalDecision || template.id === 'clinical-summary' || template.id === 'soap-note').map((template) => (
              <Button
                key={template.id}
                variant="outline"
                className="h-auto min-h-11 justify-start p-4 whitespace-normal"
                onClick={() => handleDownloadPdf(template.id)}
              >
                <div className="text-left space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium">{template.label}</span>
                    <span className="text-[10px] uppercase tracking-wide text-muted-foreground border border-border rounded px-1.5 py-0.5">
                      {template.audience}
                    </span>
                    {defaultTemplate === template.id && (
                      <span className="text-[10px] uppercase tracking-wide text-primary border border-primary/40 rounded px-1.5 py-0.5">
                        Default
                      </span>
                    )}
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

      {scribe && consentAction && <Dialog open onOpenChange={open => { if (!open) setConsentAction(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{consentAction === 'dictate' ? 'Consent for note dictation' : 'Consent for AI processing'}</DialogTitle></DialogHeader>
          <ScribeConsent patientId={notePatientId} consented={hasDictationConsent}
            onConsented={granted => setDictationPatient(granted ? notePatientId : null)} />
          <Button disabled={!hasDictationConsent} onClick={() => {
            setConsentAction(null);
            if (consentAction === 'dictate') toggleListening();
            else void handleRegenerateSoap(consentAction.source);
          }}>{consentAction === 'dictate' ? 'Start dictation' : 'Generate note'}</Button>
        </DialogContent>
      </Dialog>}

      {/* Form */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6 scrollbar-thin">
        <div className={newWrittenNote ? "mx-auto w-full max-w-3xl space-y-4" : "mx-auto w-full max-w-6xl space-y-6 px-1"}>
          {!isLocked && !writing && <div className="space-y-3 rounded-2xl border bg-card p-4 sm:p-6">
            {patientReference}
            {!newWrittenNote && <>
              <Label className="block" htmlFor="note-complaint">Chief complaint</Label>
              <Input id="note-complaint" value={formData.chiefComplaint} onChange={event => setFormData(prev => ({ ...prev, chiefComplaint: event.target.value }))} />
            </>}
          </div>}
          {isLocked && (
            <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm">
              <p className="font-medium text-foreground">This note is finalized and cannot be edited.</p>
              <p className="text-muted-foreground mt-1">
                {signNotes ? "Clinical text is locked. Record an addendum if the chart needs a correction." : "Clinical text is locked."}
              </p>
            </div>
          )}
          {pendingDraft && (
            <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 space-y-2">
              <p className="text-sm font-medium text-foreground">
                Unsaved edits from an earlier session
              </p>
              <p className="text-sm text-muted-foreground">
                Edited {formatClinicTime(new Date(pendingDraft.updatedAt), "MMM d 'at' h:mm a")}
                {' '}and never saved.
                {draftIsStale(pendingDraft, note?.version ?? null) &&
                  ' The note has been saved from somewhere else since, so restoring these would' +
                    ' put them back over those changes.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={handleRestoreDraft}>
                  Restore them
                </Button>
                <Button size="sm" variant="outline" onClick={() => void handleDiscardDraft()}>
                  Discard
                </Button>
              </div>
            </div>
          )}

          {!isLocked && saveState !== 'clean' && (
            <p
              className={
                saveState === 'failed'
                  ? 'text-sm text-destructive'
                  : 'text-sm text-muted-foreground'
              }
            >
              {describeSaveState(saveState)}
            </p>
          )}

          {note?.diagnosis && !formData.notes.includes(note.diagnosis) && (
            <p className="whitespace-pre-wrap text-sm"><strong>{diagnosisHeading(note.diagnosis)}</strong>{"\n"}{note.diagnosis}</p>
          )}
          {!writing && noteCodeSystem(formData.notes)?.includes('ICD-10') && (
            <p className="text-sm text-muted-foreground">This note contains saved ICD-10 codes.</p>
          )}
          {clinicalDecision && note?.aiDraft && !fromImage && (
            <p className="text-sm text-muted-foreground">If this draft includes suggested codes, verify before billing.</p>
          )}
          {/* Transcript & Approval Card */}
          {scribe && !newWrittenNote && (consultationNote || !!formData.transcript.trim() || turns.length > 0) && <div className="space-y-4 rounded-2xl border bg-card p-4 shadow-card sm:p-6">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                  <ClipboardList className="w-5 h-5 text-accent-foreground" />
                </div>
                <div>
                  <h2 className="font-medium text-foreground">Transcript</h2>
                  <p className="text-xs text-muted-foreground">{!formData.transcript && !turns.length ? (isLocked ? "Transcript deleted after signing, per retention policy." : "Transcript unavailable or deleted per retention policy.") : "Edit the raw transcript, then regenerate the clinical note."}</p>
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
                {!isLocked && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleDiarize}
                      disabled={diarizing || !formData.transcript.trim()}
                      className="gap-2"
                    >
                      {diarizing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
                      Edit speaker labels
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void handleRegenerateSoap()}
                      disabled={regenerating || !formData.transcript.trim()}
                      className="gap-2"
                    >
                      {regenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                      Regenerate Clinical Note
                    </Button>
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
                  </>
                )}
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
                  {!isLocked && (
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
                  )}
                </div>
                {audioUrl ? (
                  <audio controls src={audioUrl} className="w-full" />
                ) : (
                  <p className="text-xs text-muted-foreground">{audioUnavailable ? "Recording playback is unavailable." : "Preparing playback…"}</p>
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
              aria-label="Source transcript"
              value={formData.transcript}
              onChange={(e) => {
                setFormData({ ...formData, transcript: e.target.value });
                // Turns describe the text they came from; editing it invalidates them.
                if (turns.length) { setTurns([]); setShowTurns(false); }
              }}
              placeholder={isLocked ? "Transcript deleted after signing, per retention policy." : "Transcript unavailable or deleted per retention policy. Add source notes only while within retention."}
              className="min-h-[180px] resize-y font-sans text-base leading-7 md:text-base md:leading-7"
              disabled={isLocked}
            />
            {!isLocked && note?.aiDraft && notePatientId && formData.transcript.trim() && (
              <NoteGroundingPanel transcript={formData.transcript} note={formData.notes} patientId={notePatientId} />
            )}
            {formData.status === "rejected" && formData.rejectionReason && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                <div className="font-medium mb-1">Rejected</div>
                <div className="text-destructive/90">{formData.rejectionReason}</div>
              </div>
            )}
            {signNotes && !isLocked && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button variant="outline" size="sm" onClick={openSignDialog} className="gap-2 border-success/40 text-success hover:text-success dark:text-success">
                  <CheckCircle2 className="w-4 h-4" />
                  Approve and save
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
            )}
          </div>}

          <Dialog open={signNotes && showRejectDialog} onOpenChange={setShowRejectDialog}>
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
      <Dialog open={showNotePreview} onOpenChange={setShowNotePreview}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Clinical Note</DialogTitle>
            <DialogDescription>Full note preview. Close to return to editing.</DialogDescription>
          </DialogHeader>
          <pre className="whitespace-pre-wrap rounded-lg border border-border bg-muted/30 p-4 text-sm leading-relaxed">{formData.notes}</pre>
        </DialogContent>
      </Dialog>


          <NoteRefineDialog
            open={showRefineDialog}
            onOpenChange={setShowRefineDialog}
            note={formData.notes}
            transcript={formData.transcript}
            patientId={notePatientId}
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


          {newWrittenNote && writtenDraft ? <WrittenNoteReview
            draft={writtenDraft} notes={formData.notes} fromImage={fromImage} linked={!!notePatientId}
            saving={savingWritten} regenerating={regenerating} minSourceLength={MIN_SOURCE_LENGTH}
            onChange={notes => setFormData(prev => ({ ...prev, notes }))} onRegenerate={handleRegenerateSoap}
            onSave={saveWrittenDraft} onApprove={signNotes ? openSignDialog : undefined}
          /> : <div className="space-y-4 rounded-2xl border bg-card p-4 shadow-card sm:p-6">
            {writing && patientReference}
            <div className={writing ? "flex flex-wrap items-center gap-2 [&_button]:min-h-11 [&_button]:px-3 [&_svg]:mr-0" : "mb-2 flex flex-wrap items-center justify-between gap-2"}>
              {!writing && <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                  <FileText className="w-5 h-5 text-accent-foreground" />
                </div>
                <h2 className="font-medium text-foreground">Clinical Notes</h2>
              </div>}
              {typedNotes && !writing && !isLocked && <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={regenerating || !formData.notes.trim()} onClick={() => void handleRegenerateSoap()}>
                  {regenerating && <Loader2 className="mr-2 size-4 animate-spin" />}Convert to structured note
                </Button>
                <Button variant="outline" size="sm" disabled={regenerating || !formData.notes.trim()} onClick={() => setShowRefineDialog(true)}>Revise</Button>
              </div>}
              {isNew && !isLocked && (scribe || typedNotes) && <PhotoNoteImport
                key={notePatientId ?? 'unlinked'}
                patientId={notePatientId}
                disabled={isListening || isTranscribing || regenerating || savingWritten}
                replacesText={!!formData.notes.trim() && formData.notes !== EMPTY_SOAP_NOTE}
                canRead={!scribe || hasDictationConsent}
                consentNotice={scribe && (notePatientId ? <ScribeConsent patientId={notePatientId}
                  consented={hasDictationConsent} onConsented={value => setDictationPatient(value ? notePatientId : null)} />
                  : <p className="text-sm">Link a patient reference in the note editor to confirm encounter consent.</p>)}
                onDraft={(draft, reviewedText) => {
                  if (newWrittenNote) acceptWrittenDraft(draft, reviewedText, true);
                  else {
                    setImageImportedAt(new Date());
                    setFormData(prev => ({ ...prev, notes: draft, transcript: scribe ? reviewedText : '', status: 'draft', rejectionReason: '' }));
                  }
                  setTurns([]);
                  toast({ title: "Photo draft ready", description: "Review and edit the note before saving." });
                }}
              />}
              {scribe && isSupported && !isLocked && (
                <Button
                  variant={isListening ? "destructive" : "outline"}
                  size="sm"
                  disabled={!notePatientId || isTranscribing || (writing && (regenerating || savingWritten))}
                  onClick={() => isListening || hasDictationConsent ? toggleListening() : setConsentAction('dictate')}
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
                      {isTranscribing ? "Transcribing…" : "Dictate"}
                    </>
                  )}
                </Button>
              )}
            </div>

            {scribe && dictationError && !isLocked && (
              <div role="alert" className="text-sm text-destructive">
                {dictationError}
                {canRetryTranscription && <Button variant="outline" size="sm" className="ml-2" onClick={retryTranscription}>Retry transcription</Button>}
              </div>
            )}
            {isListening && (
              <div className="bg-destructive/10 border border-destructive/20 rounded-lg p-3 flex items-center gap-3">
                <div className="size-3 rounded-full bg-destructive" />
                <span className="text-sm text-destructive">
                  Listening... {interimTranscript && <span className="text-muted-foreground">"{interimTranscript}"</span>}
                </span>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="notes" className={writing ? "text-base font-semibold" : undefined}>{writing ? "Your note" : "Notes"}</Label>
              {fromImage && <p className="text-sm text-muted-foreground">{isLocked ? 'Source · Photo or file' : 'Draft from a photo or file. Review before saving.'}</p>}
              <Textarea
                id="notes"
                value={formData.notes}
                onChange={(e) =>
                  setFormData({ ...formData, notes: e.target.value })
                }
                placeholder={writing ? "Type or paste your note. Shorthand and bullet points are fine." : typedNotes ? "Type the details you want to document…" : "Enter clinical notes, observations, assessment, and plan..."}
                className={writing ? "min-h-[clamp(12rem,26dvh,300px)] resize-y leading-7 sm:min-h-[300px] md:text-base md:leading-7" : "min-h-[300px] resize-y font-sans leading-7 md:text-base md:leading-7"}
                disabled={isLocked || (writing && (regenerating || savingWritten))}
              />
            </div>
            {writing && <>
              {!notePatientId && formData.notes.trim() && <p className="text-sm text-muted-foreground">Link a patient reference to generate or save this note.</p>}
              <div className="flex flex-wrap items-center gap-2">
                {(scribe || typedNotes) && <Button variant="medical" className="min-h-11 gap-2" onClick={() => void handleRegenerateSoap(formData.notes)}
                  disabled={!notePatientId || formData.notes.trim().length < MIN_SOURCE_LENGTH || regenerating || savingWritten || isListening || isTranscribing}>
                  {regenerating ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}{regenerating ? 'Generating…' : 'Generate note'}
                </Button>}
                <Button variant="ghost" className="min-h-11 text-muted-foreground" onClick={saveWrittenDraft}
                  disabled={!notePatientId || !formData.notes.trim() || regenerating || savingWritten || isListening || isTranscribing}>Save without AI</Button>
              </div>
            </>}
          </div>}

          {showOhipCoding && clinicalDecision && ((!isNew && note) || (newWrittenNote && writtenDraft && notePatientId)) && formData.notes.trim() && (
            <AICodingSuggestionsWidget
              noteText={formData.notes}
              chiefComplaint={newWrittenNote ? writtenNoteTitle(formData.notes, writtenDraft?.source) : formData.chiefComplaint}
              diagnosis={note?.diagnosis}
              patientId={notePatientId ?? undefined}
            />
          )}
          {/* Opened from the header "AI Treatment Suggestions" button */}
          {clinicalDecision && !isNew && note && formData.notes && showTreatmentSuggestions && (
            <div id="treatment-suggestions" className="space-y-4 rounded-2xl border bg-card p-4 shadow-card sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-medium text-foreground flex items-center gap-2">
                  <Lightbulb className="w-4 h-4 text-warning" />
                  AI Treatment Suggestions
                </h2>
                <Button variant="ghost" size="sm" onClick={() => setShowTreatmentSuggestions(false)}>
                  Hide
                </Button>
              </div>
              <TreatmentSuggestionsWidget
                patientId={notePatientId ?? undefined}
                diagnosis={formData.chiefComplaint}
                patientName={formData.patientName}
                allergies={patientData.allergies}
                currentMedications={patientData.medications}
              />
            </div>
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
