import { practiceFeatures } from '@/lib/jurisdiction';
import { useUiTranslation, useUiLanguage } from '@/hooks/useUiTranslation';
import { isViewEnabled } from '@/lib/viewReadiness';
import { UI_LANGUAGES, type Language } from '@/lib/uiLanguage';
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { ArrowLeft, Save, Trash2, User, FileText, LayoutTemplate, Mic, MicOff, Printer, CheckSquare, FileDown, Loader2, Lightbulb, CheckCircle2, XCircle, RefreshCw, ClipboardList, GitCompare, Users, AudioLines, Sparkles, Zap } from "lucide-react";
import { SoapDiffDialog } from "./SoapDiffDialog";
import { NoteRefineDialog } from "./NoteRefineDialog";
import { DictationSupplementDialog } from "./DictationSupplementDialog";
import { NoteIntakeContext } from './NoteIntakeContext';
import { NoteIntakeInsert } from './NoteIntakeInsert';
import { insertIntoSubjective } from '@/lib/intakeNote';
import { ReportProblemButton } from "./ReportProblemButton";
import { acceptedFindings, type NoteSupplement } from "@/lib/noteSupplement";
import type { NoteAddendum } from "@/lib/addenda";
import { TranscriptTurns } from "./TranscriptTurns";
import { extractSoapNote, formatDuration, gatewayErrorMessage, normalizeTurns, turnsToPrompt } from "@/lib/scribe";
import { splitStoredRecording, transcribePieces } from "@/lib/storedRecording";
import { fetchLinkableVisits, pickVisitToAutoLink, type LinkableVisit } from "@/lib/visitLink";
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
  noteDraftFields,
  isDraftWorthRestoring,
  shouldAutosave,
  settleSaveState,
  type DraftFields,
  type SaveState,
  type StoredDraft,
} from "@/lib/noteDraft";
import { deleteDraft, fetchDraft, saveDraft } from "@/lib/noteDraftStore";
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { unsavedWork } from '@/lib/unsavedWork';
import { NoteStatus, Patient, PatientNote, NoteTemplate, ViewType } from "@/types/medical";
import { MedReconciliationBanner } from "./MedReconciliationBanner";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { transcribeAudio } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspaceRegion } from '@/hooks/useWorkspaceRegion';
import { emitPilotMetric, retainedRatio } from "@/lib/pilotMetrics";
import { editedSectionNames, summarizeReview } from '@/lib/reviewBurden';
import { fetchAndMergeReviewSessions } from '@/lib/reviewSession';
import { useReviewSessionSync } from '@/hooks/useReviewSessionSync';
import { audioLinkForQuote, transcriptHash, type ListeningIndex } from "@/lib/audioReviewIndex";
import { ListeningIndexPanel } from "./ListeningIndexPanel";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useDemoMode } from "@/hooks/useDemoMode";
import { useNewNoteDraft } from "@/hooks/useNewNoteDraft";
import { draftExcerpt } from "@/lib/newNoteDraft";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import { printContent } from "@/utils/printUtils";
import { escapeHtml } from "@/lib/htmlEscape";
import { buildNotePrintHtml } from "@/lib/notePrint";
import { reviewedTextForRole } from "@/lib/noteBody";
import { CLINICAL_PDF_TEMPLATES, ClinicalNotePdfFormat, PdfExportRecord, generateClinicalNotePdf } from "@/utils/pdfGenerator";
import { usePdfTemplatePreferences } from "@/hooks/usePdfTemplatePreferences";
import { NoteToTaskDialog } from "./NoteToTaskDialog";
import { FollowUpReviewDialog } from "./FollowUpReviewDialog";
import { apiPost, fetchPatientAiConsent } from "@/lib/api/client";
import { useAiClinicalFunctions } from "@/hooks/useAiClinicalFunctions";
import { TreatmentSuggestionsWidget } from "./TreatmentSuggestionsWidget";
import { NotePresenceIndicator } from "./NotePresenceIndicator";
import { PrescriptionDraftsCard } from "./PrescriptionDraftsCard";
import { VirtualVisitCard } from "./VirtualVisitCard";
import { visitModality } from "@/lib/virtualVisit";
import { UsSignedReview } from "./UsSignedReview";
import { AICodingSuggestionsWidget } from "./AICodingSuggestionsWidget";
import { NoteGroundingPanel } from "./NoteGroundingPanel";
import { NoteFollowUpTasks } from "./NoteFollowUpTasks";
import { VisitPacketPanel } from "./VisitPacketPanel";
import { FinishVisitPanel } from './FinishVisitPanel';
import {ResearchWorkbench} from './ResearchWorkbench';
import {ConsultationCalculators} from './ConsultationCalculators';
import {EncounterDesk} from './EncounterDesk';
import {NoteReviewControls} from './NoteReviewQueue';
import { NoteLetterFollowThrough } from './NoteLetterFollowThrough';
import { BookNextVisit } from './BookNextVisit';
import { SignedVisitBooking } from './SignedVisitBooking';
import {ChartExpectedTest} from './ChartExpectedTest';
import { setLetterHandoff } from '@/lib/letterHandoff';
import { CriticalFactsTray } from "./CriticalFactsTray";
import { TranscriptTrace } from './TranscriptTrace';
import { SpecialtyReview } from './SpecialtyReview';
import { RevisionReview } from './RevisionReview';
import { MedicationDirectionReview, EditorDirectionReview } from './MedicationDirectionReview';
import { reviewDirections, type Passage } from '@/lib/medicationDirections';
import { checkChanges } from '@/lib/noteRefineNumbers';
import { DocumentationPreferencesPanel } from './DocumentationPreferencesPanel';
import { EmrHandoffCard } from "./EmrHandoffCard";
import { WriteFromVisitCard } from "./WriteFromVisitCard";
import { VisitCopilotPanel } from "./VisitCopilotPanel";
import {SelectionEvidence} from './SelectionEvidence';
import { recordEmrExportAttempt } from "@/lib/emrHandoff";
import { isEmrExportTemplate } from "@/utils/pdfGenerator";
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
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { formatClinicTime, formatDocumentDate, formatUiCalendarDate } from "@/lib/clinicTime";
import { TranslatedInstructionsButton } from "@/components/medical/TranslatedInstructionsButton";
import { SmartPhrasesDialog } from "./SmartPhrasesDialog";
import { NoteSignBar } from "./NoteSignBar";
import { useSmartPhrases } from "@/hooks/useSmartPhrases";
import { useSmartPhraseKeys } from "@/hooks/useSmartPhraseKeys";
import { nextBlank, unfilledBlanks } from "@/lib/smartPhrases";
import { usePracticeJurisdiction } from '@/hooks/usePracticeJurisdiction';
import { applyTemplateText, customTemplateBody, expandTemplatePhrases, templateNeedsConfirm, visitTemplateLabels, visitTemplatesFor, type TemplateMode } from "@/lib/visitTemplates";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { WorkbenchDraftImport } from './WorkbenchDraftImport';
import type { WorkbenchEditorSeed } from '@/lib/clinicalWorkbench';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

interface NoteDetailViewProps {
  onNextReview?:()=>Promise<void>;
  onExitReview?:()=>void;
  workbenchSeed?: WorkbenchEditorSeed;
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
  onBack: () => void;
  onSave: (note: PatientNote, options?: { stay: boolean }) => void | Promise<boolean | void>;
  onDelete?: (noteId: string) => void | Promise<boolean | void>;
  isNew?: boolean;
  onNavigate?: (view: ViewType) => void;
}

/**
 * The text follow-up actions are read from, and quotes are checked against.
 *
 * Deliberately the SAVED note rather than what is in the editor. Provenance is
 * recorded against a note version, so extracting from unsaved edits would
 * verify quotes against text the stored version does not contain — every
 * citation would look sound on screen and none of it would be in the record.
 *
 * And the note BODY alone. `treatmentPlan` and the stored `sections` text are the
 * AI draft as it was attached and never follow an edit, so appending them
 * offered follow-up actions the clinician had since removed from the plan.
 */
function followUpSourceText(note: PatientNote): string {
  return (note.notes ?? '').trim();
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


/** Select cannot hold an empty string, so "no visit" needs a value of its own. */
const NO_VISIT = "__no_visit__";


export function NoteDetailView({
  note,
  onBack,
  onSave,
  onDelete,
  isNew = false,
  onNavigate,
  patients = [],
  workbenchSeed,
  onNextReview,
  onExitReview,
}: NoteDetailViewProps) {
  const [advanceAfterSign,setAdvanceAfterSign]=useState(false);
  const ui = useUiTranslation();
  const interfaceLanguage = useUiLanguage();
  const [documentLanguage, setDocumentLanguage] = useState<Language>(interfaceLanguage);
  const [pdfExporting, setPdfExporting] = useState(false);
  const pdfExportBusy = useRef(false);

  const { user } = useAuth();
  const workspaceRegion = useWorkspaceRegion();
  const { logAction } = useAuditLog();
  const { code: practiceCountry, loading: countryLoading, failed: countryFailed } = usePracticeJurisdiction();
  const { toast } = useToast();
  const { defaultTemplate } = usePdfTemplatePreferences();
  const [templateSet, setTemplateSet] = useState<{ owner: string; items: NoteTemplate[] } | null>(null);
  const templateOwner = user?.id;
  const templates = templateSet && templateSet.owner === templateOwner ? templateSet.items : [];
  const [showTaskDialog, setShowTaskDialog] = useState(false);
  const [showFollowUpReview, setShowFollowUpReview] = useState(false);
  const [instructionVisit,setInstructionVisit]=useState<string|null>(null);
  useEffect(()=>{setInstructionVisit(null);},[note?.id,note?.patientId,user?.id]);
  /**
   * Whether this patient has an active grant for AI processing.
   *
   * Read rather than assumed, so the review button can say why it is
   * unavailable instead of offering a read that the server will refuse. Null
   * while it is being looked up; the manual path is unaffected either way.
   */
  const [aiConsentActive, setAiConsentActive] = useState<boolean | null>(null);
  // The pilot drafts documentation only: the server refuses treatment and coding
  // suggestions unless the deployment enables them, so they are offered only
  // when it says so — not while unknown, and not when it says no.
  const aiClinicalFunctions = useAiClinicalFunctions();
  const billing = practiceFeatures(practiceCountry);
  /** Bumped after tasks are created, so the note's own list re-reads. */
  const [followUpTaskEpoch, setFollowUpTaskEpoch] = useState(0);

  const [showAVSDialog, setShowAVSDialog] = useState(false);
  const [showPdfFormatDialog, setShowPdfFormatDialog] = useState(false);
  const [avsContent, setAvsContent] = useState("");
  /**
   * Why the summary could not be made. Held apart from `avsContent` on purpose:
   * the failure message used to be stored AS the summary, so the dialog offered
   * Download and Print for a sentence saying it had failed — a document a
   * patient could take home.
   */
  const [avsError, setAvsError] = useState<string | null>(null);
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
  /**
   * The visit this note documents, on an unsigned note.
   *
   * Nothing on any screen used to set it, so a note written from New Note or the
   * scribe without a scheduled encounter stayed unlinked for ever and Finish my
   * day kept reporting "Encounter link unresolved". Signed notes keep the value
   * they were signed with — the database refuses to change it.
   */
  const [linkedVisitId, setLinkedVisitId] = useState(note?.appointmentId ?? "");
  // Whether the clinician has chosen; an automatic link never overrides a choice.
  const linkTouchedRef = useRef(false);
  const [visitOptions, setVisitOptions] = useState<LinkableVisit[]>([]);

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
  const savedTextRef = useRef<DraftFields | null>(note ? noteDraftFields(note) : null);
  const [loadedNoteId, setLoadedNoteId] = useState(note?.id ?? null);
  /**
   * Bumped whenever the note itself takes the text a draft was holding — a save,
   * signing, a rejection. An autosave timer or write that began under an earlier
   * value must not put the draft back afterwards.
   */
  const draftEpochRef = useRef(0);
  const editorAbandoned = useRef(false);
  const guardSettled = useRef<string | null>(null);
  /** The draft write in flight, so a removal can wait for it rather than race it. */
  const draftWriteRef = useRef<Promise<unknown> | null>(null);
  const [formData, setFormData] = useState({
    patientName: note?.patientName ?? "",
    ...noteDraftFields(note),
    status: (note?.status ?? "draft") as NoteStatus,
    rejectionReason: note?.rejectionReason ?? "",
  });
  // The same protection for a note that has no row yet: kept while it is typed,
  // on no chart, and offered back if this page ends before it is saved.
  const { isDemoMode } = useDemoMode();
  const newNoteDraft = useNewNoteDraft({
    physicianId: user?.id ?? null,
    enabled: isNew && !note && !isDemoMode,
    offer: !workbenchSeed,
    fields: {
      patientId: chartPatientId,
      appointmentId: linkedVisitId,
      chiefComplaint: formData.chiefComplaint,
      notes: formData.notes,
      transcript: formData.transcript,
    },
  });
  const [regenerating, setRegenerating] = useState(false);
  // Computed here rather than reused from the `isLocked` declared below: this
  // is the one place that needs it before that point in the component, and a
  // second name for the same test would be its own source of drift.
  const reviewClock = useReviewSessionSync({
    userId: user?.id ?? null,
    noteId: note?.id ?? null,
    enabled: !(Boolean(note?.signedAt) || (!isNew && note?.status === "approved")),
  });
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [rejectDraft, setRejectDraft] = useState("");
  const [previousSoap, setPreviousSoap] = useState<string | null>(null);
  /** The note field, so a finding can put the cursor on the line it is about. */
  const notesRef = useRef<HTMLTextAreaElement | null>(null);
  const [showDiffDialog, setShowDiffDialog] = useState(false);
  const [showRefineDialog, setShowRefineDialog] = useState(false);
  const [showDictationDialog, setShowDictationDialog] = useState(false);
  /** Accepted findings, composed into the sources the grounding check reads. */
  const [loadedSupplements, setLoadedSupplements] = useState<{noteId:string; rows:NoteSupplement[]} | null>(null);
  const [supplementEpoch, setSupplementEpoch] = useState(0);
  const supplements = useMemo(() => loadedSupplements && loadedSupplements.noteId === note?.id ? loadedSupplements.rows : [], [loadedSupplements, note?.id]);
  const dictatedFindings = useMemo(() => acceptedFindings(supplements).map(s => s.body).join('\n'), [supplements]);
  const [turns, setTurns] = useState<TranscriptTurn[]>(note?.transcriptTurns ?? []);
  const [diarizing, setDiarizing] = useState(false);
  const [showTurns, setShowTurns] = useState(false);
  // Signed rather than stored: the bucket is private, and the URL is minted per
  // view so a copied link expires instead of becoming a durable handle on PHI.
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const stopPlaybackAt = useRef<number | null>(null);
  // The listening index is the server's; the panel below hands up the one that
  // is complete for this recording and transcript, or null. The hash is what a
  // link is bound to: the transcript exactly as the source review shows it.
  const [listeningIndex, setListeningIndex] = useState<ListeningIndex | null>(null);
  const [sourceHash, setSourceHash] = useState<string | null>(null);
  const sourceTranscript = turns.length ? turnsToPrompt(turns) : formData.transcript;
  useEffect(() => {
    stopPlaybackAt.current = null;
    setSourceHash(null);
    if (!sourceTranscript.trim()) return;
    let cancelled = false;
    void transcriptHash(sourceTranscript).then((h) => { if (!cancelled) setSourceHash(h); });
    return () => { cancelled = true; };
  }, [sourceTranscript, note?.audioPath]);
  const [retranscribing, setRetranscribing] = useState(false);
  const [addenda, setAddenda] = useState<NoteAddendumRow[]>([]);
  const [revisions, setRevisions] = useState<NoteRevisionRow[]>([]);
  const [cosignatures, setCosignatures] = useState<NoteCosignRow[]>([]);
  const [addendumBody, setAddendumBody] = useState("");
  const [addendumReason, setAddendumReason] = useState("");
  const [recordBusy, setRecordBusy] = useState(false);
  const [handoffRefreshKey, setHandoffRefreshKey] = useState(0);
  const [showSignDialog, setShowSignDialog] = useState(false);
  const signPassage = useRef<Passage | null>(null);
  // A new draft, source, chart or clinician needs its own attestation.
  const signSnapshot = useMemo(() => ({
    clinician: user?.id, chartPatientId, noteId:note?.id, visitId:linkedVisitId,
    draft:formData.notes, complaint:formData.chiefComplaint, baseline:note?.aiDraft,
    source:sourceTranscript, finding:dictatedFindings,
  }), [user?.id,chartPatientId,note?.id,linkedVisitId,formData.notes,formData.chiefComplaint,note?.aiDraft,sourceTranscript,dictatedFindings]);
  const [attestation, setAttestation] = useState<typeof signSnapshot | null>(null);
  const attested = attestation === signSnapshot;
  const currentAttestation = useRef<typeof signSnapshot | null>(null);
  currentAttestation.current = showSignDialog && attested ? signSnapshot : null;
  const signDirections = useMemo(() => showSignDialog ? reviewDirections(signSnapshot) : [], [showSignDialog,signSnapshot]);
  const [showPhrases, setShowPhrases] = useState(false);
  const [signing, setSigning] = useState(false);
  // Fetched fresh each time the sign dialog opens, not kept live: this is
  // read once, at the moment that matters, not polled while the clinician is
  // still reading. null while loading or for a note with no id yet;
  // 'unavailable' when the read failed or no session was ever recorded — which
  // is not the same thing as a review that took no time.
  const [reviewSummary, setReviewSummary] = useState<{ totalActiveMs: number; sessionCount: number } | 'unavailable' | null>(null);

  const isLocked = Boolean(note?.signedAt) || (!isNew && note?.status === "approved");
  /** Video or phone, when the note is linked to a virtual visit. */
  const linkedVirtualVisit = visitModality(visitOptions.find((visit) => visit.id === linkedVisitId)?.appointmentType);
  const [paperworkEpoch,setPaperworkEpoch]=useState(0);

  // Fetch patient data for treatment suggestions
  useEffect(() => {
    if (note?.patientId) {
      supabase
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
  }, [note?.patientId]);

  /**
   * Records an export attempt and says so when it fails.
   *
   * This used to be fire-and-forget. A ledger write that silently failed left
   * the clinician looking at a card saying the note had not been exported when
   * it had — and the ledger is the pilot's only record of whether
   * documentation reached the EMR, so a gap in it is invisible by definition.
   */
  const recordHandoffAttempt = async (
    noteId: string,
    method: "print" | "download",
    documentHash: string | null,
  ) => {
    const { data, error } = await recordEmrExportAttempt({ noteId, method, documentHash });
    if (error) {
      toast({
        title: ui("Export not recorded"),
        description:
          `The document was produced, but the handoff could not be recorded (${error.message}). ` +
          "Confirm the handoff by hand once it is filed.",
        variant: "destructive",
      });
      return;
    }
    if (data) setHandoffRefreshKey((n) => n + 1);
  };

  const recordDocumentAccess = async (method: 'print' | 'download', document: 'note' | 'visit-summary') => {
    if (!chartPatientId) return false;
    const result = await apiPost<{recorded:boolean}>('/patients/' + chartPatientId + '/note-document-access',
      { noteId: note?.id ?? null, method, document });
    return result.data?.recorded === true && !result.error;
  };
  const printDocument = async (title: string, html: string, document: 'note' | 'visit-summary') => {
    if (countryLoading || countryFailed) return false;
    if (practiceCountry !== 'US') { printContent(title,html); return true; }
    const target = window.open('', '_blank');
    if (!target) { toast({title:ui('Allow pop-ups to print.')}); return false; }
    if (!await recordDocumentAccess('print',document)) {
      target.close(); toast({title:ui('Print could not be recorded.')}); return false;
    }
    printContent(title,html,target);
    return true;
  };
  const handlePrint = async () => {
    // Escaped inside buildNotePrintHtml: the note text can come from a
    // transcript or an import, and the print popup is same-origin with the app.
    // The corrections follow the signed text — printing is a handoff attempt for
    // a signed note, and a copy without them is a copy of the uncorrected note.
    const noteContent = buildNotePrintHtml({
      patientName: formData.patientName,
      chiefComplaint: formData.chiefComplaint,
      notes: formData.notes,
      createdAt: note?.createdAt,
      addenda: noteAddenda,
    });
    if (!await printDocument('Clinical Note', noteContent, 'note')) return;
    // Print always produces the clinical note itself, so this really is a
    // handoff attempt — unlike the PDF path, which can produce a handout.
    if (isLocked && note?.id) {
      void recordHandoffAttempt(note.id, "print", note.contentHash ?? null);
    }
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
  /** What the line under the patient says about text that is not in the record. */
  const shownSaveState = isNew ? newNoteDraft.state : saveState;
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

  // Keyed on the chart the note is being filed against, not only the one it
  // already has: a new note's chart is picked on this screen, and dictating
  // into it needs that chart's consent, not nobody's.
  useEffect(() => {
    if (!notePatientId) {
      setAiConsentActive(false);
      return;
    }
    setAiConsentActive(null);
    let cancelled = false;
    void fetchPatientAiConsent(notePatientId).then(({ data, error }) => {
      if (cancelled) return;
      // A failed lookup is treated as no consent. Sending the note on the
      // strength of a read that did not come back would be deciding a consent
      // question by guessing at it.
      setAiConsentActive(error ? false : Boolean(data?.active));
    });
    return () => { cancelled = true; };
  }, [notePatientId]);

  const buildCurrentNote = (): PatientNote => {
    const now = new Date();
    return {
      id: note?.id || crypto.randomUUID(),
      patientId: notePatientId,
      appointmentId: linkedVisitId || undefined,
      patientName: chartPatientName.trim() || "Unnamed Patient",
      chiefComplaint: formData.chiefComplaint.trim() || "Not specified",
      notes: formData.notes.trim() || "No clinical notes entered.",
      diagnosis: note?.diagnosis,
      treatmentPlan: note?.treatmentPlan,
      followUpDate: note?.followUpDate,
      createdAt: note?.createdAt || now,
      updatedAt: note?.updatedAt || now,
      // A signed note exports as signed. Without signedAt the document says
      // "Unsigned draft" under a note the clinician signed, and the headings the
      // note was generated under are lost, so the export cannot find its plan.
      sections: note?.sections,
      signedAt: note?.signedAt,
      signedBy: note?.signedBy,
      contentHash: note?.contentHash,
    };
  };

  const handleDownloadPdf = async (format: ClinicalNotePdfFormat, avsOverride?: string) => {
    if (pdfExportBusy.current) return;
    pdfExportBusy.current = true; setPdfExporting(true);
    try {
    const currentNote = buildCurrentNote();

    // Recorded BEFORE the file is produced, not after.
    //
    // generateClinicalNotePdf downloads after fonts and glyphs are validated.
    // The PDF has left the browser by the time the promise resolves — a chart
    // on a clinician's disk, ready to be attached to an email. Logging
    // afterwards meant a failed audit write left no record that it had gone,
    // and the write was failing silently anyway. The AI route takes the same
    // position for the same reason: no disclosure record, no disclosure.
    const recorded = !countryLoading && !countryFailed && (practiceCountry === "US" ? await recordDocumentAccess("download", avsOverride ? "visit-summary" : "note") : await logAction({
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
    }));

    if (!recorded) {
      toast({
        title: ui("Export cancelled"),
        description:
          "The disclosure could not be recorded, so the note has not been exported. " +
          "Exports of patient information have to leave an audit trail.",
        variant: "destructive",
      });
      setShowPdfFormatDialog(false);
      return;
    }

    let record: PdfExportRecord;
    try { record = await generateClinicalNotePdf({
      note: currentNote,
      format,
      avsContent: avsOverride,
      // Without these the exported note is the text as signed and nothing
      // else, so a correction made afterwards never reaches the chart it was
      // written for.
      addenda: noteAddenda,
      physicianName: user?.user_metadata?.full_name || undefined,
      documentLanguage: documentLanguage,
    }); } catch (error) {
      toast({ title: ui('Export cancelled'), description: error instanceof Error ? error.message : ui('PDF font could not be loaded. No document was downloaded.'), variant: 'destructive' });
      return;
    }
    setPdfExportHistory(prev => {
      const next = [record, ...prev].slice(0, 8);
      localStorage.setItem("pdf_export_history", JSON.stringify(next));
      return next;
    });
    setShowPdfFormatDialog(false);
    toast({
      title: ui("PDF downloaded"),
      description: ui('{template} has been exported.', { template: record.templateLabel }),
    });
    // Only a document that IS the signed note answers the question the ledger
    // asks. An after-visit summary, a work note or a referral letter leaving
    // the browser says nothing about whether the note reached the EMR, and
    // recording one moved the handoff to "export attempted" and offered
    // Confirm — letting the ledger report a handoff that never happened.
    // avsOverride is the AVS path specifically, whatever format it renders as.
    if (isLocked && note?.id && !avsOverride && isEmrExportTemplate(format)) {
      void recordHandoffAttempt(
        note.id,
        'download',
        note.contentHash ?? currentNote.contentHash ?? null,
      );
    }
    } finally { pdfExportBusy.current = false; setPdfExporting(false); }
  };

  const generateAVS = async () => {
    if (!formData.notes.trim()) {
      toast({
        title: ui("No notes to summarize"),
        description: ui("Please add clinical notes first."),
        variant: "destructive",
      });
      return;
    }

    // The summary is the note rewritten, so it carries the encounter to the
    // gateway and the server requires the patient's recorded consent. Checked
    // here against the state this screen already tracks, so the refusal names
    // what to do instead of arriving as a 403 from the dialog.
    if (!note?.patientId) {
      toast({
        title: ui("Attach this note to a patient first"),
        description: ui("An after-visit summary is sent to the AI service, which needs a patient whose consent is on file."),
        variant: "destructive",
      });
      return;
    }
    if (aiConsentActive !== true) {
      toast({
        title: ui("Consent required"),
        description: ui("Record this patient's consent for AI processing before sending their note to the AI service."),
        variant: "destructive",
      });
      return;
    }

    setAvsLoading(true);
    setAvsError(null);
    setAvsContent("");
    setShowAVSDialog(true);
    
    try {
      // A dedicated documentation function, not the open-ended chat. The
      // prompt lives server-side with every other function's, and medical-chat
      // itself is behind the clinical gate — an after-visit summary restates
      // what the clinician wrote and must keep working in a
      // documentation-only deployment.
      const { data, error } = await supabase.functions.invoke('after-visit-summary', {
        body: {
          patientId: note.patientId ?? null,
          patientName: formData.patientName,
          chiefComplaint: formData.chiefComplaint,
          noteText: formData.notes,
          // The server checks the patient's actual recorded consent
          // (patient_ai_consent_events); this only acknowledges that the
          // call sends encounter content, the same flag every other
          // consent-gated /ai function sends.
          aiConsent: true,
        },
      });

      if (error) throw error;

      const content = typeof (data as { content?: unknown })?.content === 'string'
        ? (data as { content: string }).content
        : '';

      if (!content.trim()) throw new Error(ui("The service returned no summary."));
      setAvsContent(content);
    } catch (error) {
      console.error('AVS generation error:', error);
      setAvsContent("");
      setAvsError(gatewayErrorMessage(error, ui("The summary could not be generated.")));
    } finally {
      setAvsLoading(false);
    }
  };

  const printAVS = () => {
    const content = `
      <h2 style="margin-bottom: 16px;">After-Visit Summary</h2>
      <p style="margin-bottom: 8px;"><strong>Patient:</strong> ${escapeHtml(formData.patientName)}</p>
      <p style="margin-bottom: 16px;"><strong>Visit Date:</strong> ${new Date().toLocaleDateString()}</p>
      <div style="white-space: pre-wrap; line-height: 1.8;">${escapeHtml(avsContent)}</div>
      <p style="margin-top: 24px; font-size: 12px; color: #666;">Questions? Contact your healthcare provider.</p>
    `;
    void printDocument('After-Visit Summary', content, 'visit-summary');
  };

  const {
    isListening,
    transcript,
    interimTranscript,
    isSupported,
    isTranscribing: dictationTranscribing,
    error: dictationError,
    canRetryTranscription: canRetryDictation,
    retryTranscription: retryDictation,
    toggleListening,
    clearTranscript,
  } = useVoiceDictation({ patientId: notePatientId, aiConsent: aiConsentActive === true });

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
    setTemplateSet(null);
    if (!templateOwner) return;
    let current = true;
    // A response from the previous account cannot populate this clinician's editor.
    async function loadTemplates(owner: string) {
      const { data } = await supabase.from('note_templates').select('*').eq('physician_id', owner);
      if (!current || !data) return;
      setTemplateSet({
        owner,
        items: data.map(t => ({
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
        })),
      });
    }
    void loadTemplates(templateOwner);
    return () => { current = false; };
  }, [templateOwner]);

  /**
   * The dictation this note carries.
   *
   * The grounding and direction panels share the same accepted findings.
   * Keep other additions available for reviewing dictation history.
   */
  useEffect(() => {
    const id = note?.id;
    if (!id || isNew) {
      setLoadedSupplements(null);
      return;
    }

    let current = true;
    async function loadSupplements(noteId: string) {
      const { data } = await supabase
        .from("note_supplements")
        .select("id, body, kind, target_section, created_at, applied_at")
        .eq("note_id", noteId)
        .order("created_at", { ascending: true });
      if (!current) return;
      setLoadedSupplements({
        noteId,
        rows: ((data as Array<{
          id: string; body: string; kind: string; target_section: string | null;
          created_at: string; applied_at: string | null;
        }>) ?? []).map((row) => ({
          id: row.id,
          body: row.body,
          kind: row.kind === "instruction" ? "instruction" : "finding",
          targetSection: row.target_section,
          createdAt: new Date(row.created_at),
          appliedAt: row.applied_at ? new Date(row.applied_at) : null,
        })),
      });
    }
    void loadSupplements(id);
    return () => { current = false; };
  }, [note?.id, isNew, supplementEpoch]);

  const loadRecordHistory = useCallback(async (noteId: string) => {
    const [addendaRes, revisionsRes, cosignRes] = await Promise.all([
      supabase.from("note_addenda").select("id, body, reason, created_at").eq("note_id", noteId).order("created_at", { ascending: false }),
      supabase.from("note_revisions").select("id, version, action, created_at").eq("note_id", noteId).order("created_at", { ascending: false }),
      supabase.from("note_cosignatures").select("id, physician_id, attested_by, signed_at").eq("note_id", noteId).order("signed_at", { ascending: false }),
    ]);
    setAddenda((addendaRes.data as NoteAddendumRow[]) || []);
    setRevisions((revisionsRes.data as NoteRevisionRow[]) || []);
    setCosignatures((cosignRes.data as NoteCosignRow[]) || []);
  }, []);

  useEffect(() => {
    if (note) {
      setFormData({
        patientName: note.patientName,
        ...noteDraftFields(note),
        status: (note.status as NoteStatus) || "approved",
        rejectionReason: note.rejectionReason || "",
      });
      setChartPatientId(note.patientId ?? "");
      setLinkedVisitId(note.appointmentId ?? "");
      savedTextRef.current = noteDraftFields(note);
      setTurns(note.transcriptTurns ?? []);
      setShowTurns((note.transcriptTurns?.length ?? 0) > 0);
    } else {
      setChartPatientId(workbenchSeed?.patientId??"");
      setLinkedVisitId("");
      savedTextRef.current = null;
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
    linkTouchedRef.current = false;
    setAddenda([]);
    setRevisions([]);
    setCosignatures([]);
    setAddendumBody("");
    setAddendumReason("");
    setSaveState('clean');
    setPendingDraft(null);
    setLoadedNoteId(note?.id ?? null);
  }, [note,workbenchSeed]);

  // The visits this note could document: this patient's, seen, on the note's
  // clinic day, with no other note. A signed note takes no link.
  useEffect(() => {
    if (isLocked || !notePatientId || !user?.id) {
      setVisitOptions([]);
      return;
    }
    let cancelled = false;
    void fetchLinkableVisits({
      physicianId: user.id,
      patientId: notePatientId,
      when: note?.createdAt ?? new Date(),
      ownNoteId: note?.id ?? null,
    }).then((visits) => {
      if (cancelled) return;
      setVisitOptions(visits);
      // A new note for a patient with exactly one visit under way is that
      // visit's note. It is shown in the control, so it can be undone.
      if (isNew && !linkTouchedRef.current) {
        const only = pickVisitToAutoLink(visits);
        if (only) setLinkedVisitId(only.id);
      }
    });
    return () => { cancelled = true; };
  }, [isLocked, isNew, notePatientId, note?.id, note?.createdAt, user?.id]);

  useEffect(() => {
    if (!note?.id || isNew) return;
    let cancelled = false;
    void (async () => {
      const [addendaRes, revisionsRes, cosignRes] = await Promise.all([
        supabase.from("note_addenda").select("id, body, reason, created_at").eq("note_id", note.id).order("created_at", { ascending: false }),
        supabase.from("note_revisions").select("id, version, action, created_at").eq("note_id", note.id).order("created_at", { ascending: false }),
        supabase.from("note_cosignatures").select("id, physician_id, attested_by, signed_at").eq("note_id", note.id).order("signed_at", { ascending: false }),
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
  }, [note?.audioPath, user?.id]);

  const renderAudioLink = (transcript: string, quote: string) => {
    const link = audioLinkForQuote(listeningIndex, note?.audioPath, sourceHash, transcript, quote);
    if (!link || !audioUrl) return null;
    return <Button type="button" variant="outline" size="sm" onClick={() => {
      const player = audioPlayerRef.current;
      if (!player) return;
      stopPlaybackAt.current = link.end;
      player.currentTime = link.start;
      player.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      void player.play().catch(() => toast({ title: ui('Playback unavailable'), description: ui('Reload this note to refresh access to the recording.'), variant: 'destructive' }));
    }}>{link.timing === 'provider-segment'
      ? ui('Listen at {start}–{end} (provider timing)', { start: formatDuration(link.start), end: formatDuration(link.end) })
      : ui('Listen to recording segment {start}–{end}', { start: formatDuration(link.start), end: formatDuration(link.end) })}</Button>;
  };

  const buildSaveNote = (overrides: Partial<PatientNote> = {}): PatientNote => {
    const now = new Date();
    return {
      id: note?.id || crypto.randomUUID(),
      patientId: notePatientId,
      appointmentId: linkedVisitId || undefined,
      patientName: chartPatientName.trim() || "Unnamed Patient",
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
      signedAt: note?.signedAt,
      signedBy: note?.signedBy,
      contentHash: note?.contentHash,
      version: note?.version,
      ...overrides,
    };
  };

  /** Splits the transcript into speaker turns. Shared by the button and re-transcription. */
  // Why the last attempt found nothing, read by the button straight after the
  // call returns. A ref, because it is only ever wanted for that one message.
  const diarizeFailureRef = useRef<string | null>(null);
  const diarize = useCallback(async (text: string): Promise<TranscriptTurn[]> => {
    diarizeFailureRef.current = null;
    if (text.trim().length < 20) {
      diarizeFailureRef.current = ui("The transcript is too short to tell speakers apart.");
      return [];
    }
    setDiarizing(true);
    try {
      const { data, error } = await supabase.functions.invoke('diarize-transcript', {
        body: {
          transcript: text,
          patientId: notePatientId,
          // Consent-gated server-side. Without this the call was refused with
          // a 403, so speaker turns never appeared on a stored note — the
          // sibling call in VoiceNoteGenerator sends it and works.
          aiConsent: true,
        },
      });
      if (error) throw error;
      // Identities are the clinician's to give, not the model's: a participant
      // name it supplied is dropped here as it is in the scribe.
      const parsed = normalizeTurns(data).map(({ speaker, text }) => ({ speaker, text }));
      setTurns(parsed);
      if (parsed.length) setShowTurns(true);
      else diarizeFailureRef.current = ui("The service returned no speaker turns for this transcript.");
      return parsed;
    } catch (e) {
      console.warn('diarization failed', e);
      // The real reason, not a guess at one: a consent refusal and an outage are
      // not "the transcript may be too short".
      diarizeFailureRef.current = gatewayErrorMessage(e, ui("The service is unavailable."));
      return [];
    } finally {
      setDiarizing(false);
    }
  }, [notePatientId, ui]);

  const handleDiarize = async () => {
    if (aiConsentActive !== true) {
      toast({
        title: ui("Consent required"),
        description: ui("Record this patient's consent for AI processing before sending their note to the AI service."),
        variant: "destructive",
      });
      return;
    }
    const found = await diarize(formData.transcript);
    toast(
      found.length
        ? { title: ui("Speakers identified"), description: ui('{count} turns. Labels are inferred — check them.', { count: found.length }) }
        : { title: ui("Could not identify speakers"), description: diarizeFailureRef.current ?? ui("The service is unavailable."), variant: "destructive" },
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
    if (aiConsentActive !== true) {
      toast({
        title: ui("Consent required"),
        description: ui("Record this patient's consent for AI processing before sending their note to the AI service."),
        variant: "destructive",
      });
      return;
    }
    setRetranscribing(true);
    try {
      const { data: signed, error: signError } = await supabase.storage
        .from('patient-documents')
        .createSignedUrl(note.audioPath, 300);
      if (signError || !signed?.signedUrl) throw new Error(ui('Could not read the stored recording'));

      const audioResponse = await fetch(signed.signedUrl);
      if (!audioResponse.ok) throw new Error(ui('Could not download the stored recording'));
      const blob = await audioResponse.blob();

      // Cut into the scribe's eight-minute pieces: the whole visit in one
      // request is over the transcription limit after about thirteen minutes.
      // Sent in order, and the first piece to fail ends it — a transcript with
      // a hole in the middle must not pass for the whole visit.
      const pieces = await splitStoredRecording(blob);
      const text = await transcribePieces(pieces, (piece, filename) =>
        // The language the visit was held in, when the note says so: leaving it
        // to detection is what garbled a recording that begins in one language
        // and moves to another. 'mul' means mixed, which is detection too.
        transcribeAudio(piece, filename, notePatientId, note.encounterLanguage && note.encounterLanguage !== 'mul' ? note.encounterLanguage : null, true));

      setFormData((prev) => ({ ...prev, transcript: text }));
      // The old turns described the old transcript.
      setTurns([]);
      toast({
        title: ui("Re-transcribed"),
        description: ui("Transcript replaced from the recording. Regenerate the SOAP note to apply it."),
      });
    } catch (e) {
      toast({ title: ui("Re-transcription failed"), description: gatewayErrorMessage(e, ui("Unknown error")), variant: "destructive" });
    } finally {
      setRetranscribing(false);
    }
  };

  const handleRegenerateSoap = async () => {
    if (isLocked) return;
    if (!formData.transcript.trim() || formData.transcript.trim().length < 10) {
      toast({ title: ui("Transcript too short"), description: ui("Add at least a few sentences of transcript first."), variant: "destructive" });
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
          patientId: notePatientId,
          intakeNoteId: note?.id,
          // Regenerate in the shape and language the note was written in.
          // Without these a note built from a physiotherapy template comes back
          // as SOAP in English, and the diff reads as though the whole note was
          // rewritten when only the structure was thrown away.
          sections: note?.sections?.map((section) => ({ heading: section.heading })),
          noteLanguage: note?.noteLanguage ?? null,
          aiConsent: true,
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
      toast({ title: ui("SOAP regenerated"), description: ui("Review the diff before approving.") });
    } catch (e) {
      toast({ title: ui("Regeneration failed"), description: e?.message || "Unknown error", variant: "destructive" });
    } finally {
      setRegenerating(false);
    }
  };

  /**
   * Puts the cursor on the passage a finding is about.
   *
   * Selecting the range rather than scrolling to it: a highlight the browser
   * paints is one the clinician can immediately type over, which is the next
   * thing they want to do. The offsets come from the stored note text, so they
   * are only ever handed over when the passage was located exactly once — the
   * panel does not offer this otherwise.
   */
  const revealInNote = useCallback((range: { start: number; end: number }) => {
    const field = notesRef.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(range.start, range.end);
    // Approximate, and deliberately so. A textarea gives no way to ask where a
    // character is, so this scrolls proportionally rather than pretending to
    // know; the selection is what actually marks the passage.
    const ratio = field.value.length > 0 ? range.start / field.value.length : 0;
    field.scrollTop = Math.max(0, ratio * field.scrollHeight - field.clientHeight / 2);
  }, []);

  const handleRevertSoap = () => {
    if (previousSoap === null) return;
    setFormData((prev) => ({ ...prev, notes: previousSoap }));
    setShowDiffDialog(false);
    toast({ title: ui("Reverted"), description: ui("Restored the previous SOAP note.") });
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
    // Asked here, before the read-back. Signing skipped what Save asks for, and
    // locked "Not specified" and an empty note into the record for good.
    if (!isLocked && !readyForRecord({ signing: true })) return;
    setAdvanceAfterSign(false);
    setAttestation(null);
    signPassage.current = null;
    setShowSignDialog(true);
    setReviewSummary(null);
    if (note?.id) {
      void fetchAndMergeReviewSessions(note.id).then((merged) =>
        setReviewSummary(merged && merged.sessionCount > 0 ? merged : 'unavailable'),
      );
    }
  };

  /**
   * What the record needs before this text goes into it, said on the spot, with
   * the cursor put where the answer goes. A signed note cannot be put right
   * afterwards, so signing asks for the text as well.
   */
  const readyForRecord = ({ signing: toSign = false } = {}): boolean => {
    const refuse = (title: string, description: string, field: HTMLElement | null) => {
      toast({ title, description, variant: "destructive" });
      field?.focus();
      return false;
    };
    if (!notePatientId) {
      return refuse(
        ui("Choose a patient"),
        ui("A note has to be on a chart. Without one it is filed against a name and appears on nobody's record."),
        document.getElementById("note-patient"),
      );
    }
    if (!formData.chiefComplaint.trim()) {
      return refuse(ui("Missing Information"), ui("Please fill in the chief complaint."), document.getElementById("chiefComplaint"));
    }
    if (toSign && !formData.notes.trim()) {
      return refuse(ui("This note is empty"), ui("Write the note before signing it. A signed note cannot be changed."), notesRef.current);
    }
    return true;
  };

  const { phrases: smartPhrases } = useSmartPhrases();
  const setNotesText = useCallback((next: string) => setFormData((prev) => ({ ...prev, notes: next })), []);
  const phraseKeys = useSmartPhraseKeys(notesRef, formData.notes, setNotesText, smartPhrases);
  const signBlanks = unfilledBlanks(formData.notes);
  const templateLabels = visitTemplateLabels(ui);
  const templatesForInterface = visitTemplatesFor(interfaceLanguage, undefined, practiceCountry);
  const [pendingTemplate, setPendingTemplate] = useState<{ name: string; body: string } | null>(null);
  const putTemplate = (name: string, body: string, mode: TemplateMode) => {
    const next = applyTemplateText(formData.notes, body, mode);
    setFormData((prev) => ({ ...prev, notes: next }));
    setPendingTemplate(null);
    toast({ title: ui("Template Applied"), description: ui('{template} template loaded.', { template: name }) });
    // Land on the template's first blank, so the doctor can start typing.
    const offset = mode === 'append' && templateNeedsConfirm(formData.notes) ? next.length - body.length : 0;
    const blank = nextBlank(next, offset);
    requestAnimationFrame(() => {
      const field = notesRef.current;
      if (!field) return;
      field.focus();
      if (blank) field.setSelectionRange(blank.start, blank.end);
    });
  };
  const chooseTemplate = (name: string, rawBody: string) => {
    if (isLocked) return;
    const body = expandTemplatePhrases(rawBody, smartPhrases);
    if (templateNeedsConfirm(formData.notes)) setPendingTemplate({ name, body });
    else putTemplate(name, body, 'replace');
  };
  const goToFirstBlank = () => {
    setShowSignDialog(false);
    const blank = nextBlank(formData.notes, 0);
    const field = notesRef.current;
    if (!blank || !field) return;
    // After the dialog has released focus, or it takes the focus back.
    requestAnimationFrame(() => {
      field.scrollIntoView({ block: 'center' });
      field.focus();
      field.setSelectionRange(blank.start, blank.end);
    });
  };

  // Ctrl/Cmd+Enter opens the sign dialog from anywhere on the note. It only
  // opens the read-back; signing still needs the attestation tick.
  const openSignRef = useRef(openSignDialog);
  openSignRef.current = openSignDialog;
  useEffect(() => {
    if (isLocked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        // Any open dialog (this one included) owns its own keys.
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
        e.preventDefault();
        openSignRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isLocked]);

  const handleApprove = async () => {
    // A smart phrase left a "***" for the doctor to fill. Signing it would lock
    // a placeholder into the legal record, so the dialog refuses until it's gone.
    if (signing || !attested || !showSignDialog || isLocked || unfilledBlanks(formData.notes) > 0) return;
    if (!readyForRecord({ signing: true })) { setShowSignDialog(false); return; }
    // Closed before the save, not after: 'approved' is the true reason this
    // visit ended, and the row this closes is itself one of the sessions the
    // merge just below reads back.
    setSigning(true);
    await reviewClock.closeForApproval();
    // Cross-visit, cross-device total — every note_review_sessions row this
    // note has, deduplicated by wall-clock overlap (mergeReviewSessions).
    // Falls back to this visit's own clock only if there is no saved note id
    // yet to key the session rows on, which should not happen from this
    // dialog but is the same number this screen showed before this feature.
    // A failed read (null) or a note with no recorded session must not sign as
    // "0 ms of review": this visit's own clock is the honest number then.
    const fetched = note?.id ? await fetchAndMergeReviewSessions(note.id) : null;
    const merged = fetched && fetched.sessionCount > 0 ? fetched : null;
    const activeReviewMs = merged?.totalActiveMs ?? reviewClock.read();
    const activeReviewSessions = merged?.sessionCount ?? null;
    if (currentAttestation.current !== signSnapshot) {
      setSigning(false);
      return;
    }
    const signedNote = buildSaveNote({ status: "approved", rejectionReason: undefined });
    const ok = await onSave(signedNote);
    setSigning(false);
    if (ok === false) return;
    // Signed text is the record. A draft left behind is offered back, and
    // flagged on Finish my day, for edits that are already in the signed note.
    await clearDraftAfterSave({
      chiefComplaint: signedNote.chiefComplaint,
      notes: signedNote.notes,
      transcript: signedNote.transcript || '',
    });
    setShowSignDialog(false);
    setFormData((prev) => ({ ...prev, status: "approved", rejectionReason: "" }));
    // Acceptance is computed here, in the browser, between two texts the
    // client already holds — the AI draft preserved at attach and the note as
    // approved. Only the ratio leaves; null for a note with no AI draft, which
    // is what marks it hand-written in the metrics.
    emitPilotMetric(user?.id, 'note_approved', {
      durationMs: activeReviewMs,
      durationSessions: activeReviewSessions,
      ...(note?.aiDraft ? summarizeReview(note.aiDraft, formData.notes) : {}),
      noteId: note?.id ?? null,
      chars: formData.notes.length,
      retainedRatio: note?.aiDraft ? retainedRatio(note.aiDraft, formData.notes) : null,
    });
    toast({ title: ui("Note approved"), description: ui("Marked as approved and saved.") });
    if(advanceAfterSign&&onNextReview){setAdvanceAfterSign(false);void unsavedWork.request(()=>void onNextReview());}
  };

  const handleReject = async () => {
    if (!rejectDraft.trim()) {
      toast({ title: ui("Reason required"), description: ui("Add a short rejection reason."), variant: "destructive" });
      return;
    }
    // A rejected note is filed too, so it needs a chart; it does not need the rest.
    if (!notePatientId && !readyForRecord()) { setShowRejectDialog(false); return; }
    const rejectedNote = buildSaveNote({ status: "rejected", rejectionReason: rejectDraft.trim() });
    const ok = await onSave(rejectedNote, { stay: true });
    if (ok === false || editorAbandoned.current) return;
    await clearDraftAfterSave({
      chiefComplaint: rejectedNote.chiefComplaint,
      notes: rejectedNote.notes,
      transcript: rejectedNote.transcript || '',
    });
    setFormData((prev) => ({ ...prev, status: "rejected", rejectionReason: rejectDraft.trim() }));
    // The explicit "this draft is wrong" signal — the pilot's critical-
    // corrections metric. The reason itself stays on the note, not here.
    emitPilotMetric(user?.id, 'note_rejected', { noteId: note?.id ?? null });
    setShowRejectDialog(false);
    toast({ title: ui("Note rejected"), description: ui("Reason saved with the note.") });
    guardSettled.current = guardSignature;
    void unsavedWork.request(onBack);
  };


  /**
   * Looks for edits left behind by a session that ended before a save.
   *
   * Read-only. Nothing is restored or deleted until the clinician says which,
   * because the alternative is a screen that silently replaces what is in the
   * record with text nobody has looked at.
   */
  useEffect(() => {
    if (!note?.id || isNew) return;
    let cancelled = false;
    void (async () => {
      const { data } = await fetchDraft(note.id);
      if (cancelled || !data) return;
      // A signed note has nothing to restore, and a draft row left from before
      // it was signed is what Finish my day would flag for ever. Cleared, never
      // offered: the signed text is not up for replacement.
      if (isLocked) {
        void deleteDraft(note.id);
        return;
      }
      const current = {
        chiefComplaint: note.chiefComplaint,
        notes: note.notes,
        transcript: note.transcript || '',
      };
      if (isDraftWorthRestoring(data, current)) setPendingDraft(data);
      else void deleteDraft(note.id);
    })();
    return () => { cancelled = true; };
  }, [isLocked, isNew, note]);

  /**
   * Writes the draft a few seconds after typing stops.
   *
   * The timer is reset by every change, so a clinician typing continuously
   * produces one write when they pause rather than one per word.
   */
  useEffect(() => {
    const noteId = note?.id ?? null;
    if (loadedNoteId !== noteId) return;
    const fields = {
      chiefComplaint: formData.chiefComplaint,
      notes: formData.notes,
      transcript: formData.transcript,
    };
    const saved = savedTextRef.current;
    const dirty = saved ? draftsDiffer(saved, fields) : false;

    // The form and the saved baseline are set in the same commit when a note
    // is opened, but the form reaches its value a render later; a difference
    // seen in between must not outlive the render that removes it.
    const settled = settleSaveState(saveState, dirty);
    if (settled !== saveState) {
      setSaveState(settled);
      return;
    }
    if (!shouldAutosave({ noteId, locked: isLocked, isNew, saving: saveState === 'saving', dirty })) {
      return;
    }
    setSaveState('unsaved');
    const epoch = draftEpochRef.current;
    const timer = setTimeout(() => {
      void (async () => {
        if (!user || !noteId || editorAbandoned.current || draftEpochRef.current !== epoch) return;
        setSaveState('saving');
        const write = saveDraft({
          noteId,
          physicianId: user.id,
          baseVersion: note?.version ?? null,
          fields,
        });
        draftWriteRef.current = write;
        const { error } = await write;
        if (draftWriteRef.current === write) draftWriteRef.current = null;
        // The note took this text while the write was in flight; the removal
        // that followed has already reset the indicator.
        if (draftEpochRef.current !== epoch) return;
        if (error) {
          setSaveState('failed');
          return;
        }
        savedTextRef.current = fields;
        setSaveState('saved');
      })();
    }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [formData.chiefComplaint, formData.notes, formData.transcript, isLocked, isNew, note, loadedNoteId, saveState, user]);

  /**
   * The note in the record now holds this text, so the autosaved draft is no
   * longer unsaved work and is removed.
   *
   * Every route that puts the editor's text into the record goes through here —
   * saving, signing and rejecting. Only saving used to, so a note signed straight
   * from a draft kept its draft row for ever: Finish my day flags any note with
   * one, and the next visit offered edits that were already in the signed text.
   * The epoch stops a timer that was already waiting, and the in-flight write is
   * awaited so the removal cannot be overtaken by it.
   */
  const clearDraftAfterSave = async (saved: DraftFields) => {
    if (isNew && !await newNoteDraft.settle()) {
      // The chart save succeeded. Do not invite a second save of the same note.
      toast({ title: ui("Could not discard the draft"), variant: 'destructive' });
    }
    draftEpochRef.current += 1;
    try { await draftWriteRef.current; } catch { /* reported where it was made */ }
    if (note?.id) {
      const { error } = await deleteDraft(note.id);
      if (error) console.error('could not clear the note draft', error.message);
    }
    savedTextRef.current = saved;
    setSaveState('clean');
  };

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

  /** Carries on with a new note that was started earlier and never saved. */
  const handleContinueEarlier = () => {
    const draft = newNoteDraft.restore();
    if (!draft) return;
    setFormData((prev) => ({
      ...prev,
      chiefComplaint: draft.chiefComplaint,
      notes: draft.notes,
      transcript: draft.transcript,
    }));
    // A chart archived or merged since is not on the list to choose from.
    const chart = patients.some((patient) => patient.id === draft.patientId) ? draft.patientId : "";
    // The draft may be from a different day. Even an empty link is part of
    // what was kept, so today's visit must not silently take it over.
    linkTouchedRef.current = true;
    setChartPatientId(chart);
    setLinkedVisitId(chart ? draft.appointmentId : "");
  };

  const handleDiscardEarlier = async () => {
    const problem = await newNoteDraft.discardEarlier();
    if (problem) toast({ title: ui("Could not discard the draft"), description: problem, variant: 'destructive' });
  };

  const handleDiscardDraft = async () => {
    if (!pendingDraft) return;
    const { error } = await deleteDraft(pendingDraft.noteId);
    if (error) {
      toast({
        title: ui("Could not discard the draft"),
        description: error.message,
        variant: 'destructive',
      });
      return;
    }
    setPendingDraft(null);
  };

  const handleSave = async (stay = false) => {
    if (isLocked || editorAbandoned.current) return false;
    if (!readyForRecord()) return false;

    const savedNote = buildSaveNote();
    const ok = await onSave(savedNote, { stay: true });
    if (ok === false || editorAbandoned.current) return false;
    // In the record now, so it is no longer unsaved work. Left behind, the
    // draft would be offered back on the next visit as though the save had not
    // happened.
    await clearDraftAfterSave({
      chiefComplaint: savedNote.chiefComplaint,
      notes: savedNote.notes,
      transcript: savedNote.transcript || '',
    });
    // Acknowledge metadata synchronously too: the parent's persisted-row render
    // may not have committed before Back requests navigation in this microtask.
    guardSettled.current = guardSignature;
    toast({
      title: isNew ? ui("New note saved") : ui("Note saved"),
      description: ui("Saved to {name}’s chart. It is not signed yet.", { name: savedNote.patientName }),
    });
    if (!stay) void unsavedWork.request(onBack);
    return true;
  };

  const guardSignature = JSON.stringify([formData, chartPatientId, linkedVisitId, turns]);
  useUnsavedWork(`note:${user?.id}:${note?.id ?? 'new'}`, {
    dirty: () => {
      if (loadedNoteId !== (note?.id ?? null) || isLocked || editorAbandoned.current || guardSettled.current === guardSignature) return false;
      const baseline = savedTextRef.current ?? { chiefComplaint: '', notes: '', transcript: '' };
      return draftsDiffer(baseline, formData) || chartPatientId !== (note?.patientId ?? '') ||
        linkedVisitId !== (note?.appointmentId ?? '') || JSON.stringify(turns) !== JSON.stringify(note?.transcriptTurns ?? []);
    },
    save: async () => {
      const saved = await handleSave(true);
      if (saved) guardSettled.current = guardSignature;
      return saved;
    },
    discard: async () => {
      draftEpochRef.current++;
      try { await draftWriteRef.current; } catch { /* The confirmed baseline remains authoritative. */ }
      if (editorAbandoned.current) return;
      if (isNew && !await newNoteDraft.settle()) {
        toast({ title: ui("Could not discard the draft"), variant: 'destructive' });
        throw new Error('New note draft deletion was not confirmed');
      }
      if (editorAbandoned.current) return;
      guardSettled.current = guardSignature;
      const baseline = savedTextRef.current ?? { chiefComplaint: '', notes: '', transcript: '' };
      setFormData(previous => ({ ...previous, ...baseline }));
      setChartPatientId(note?.patientId ?? ''); setLinkedVisitId(note?.appointmentId ?? ''); setTurns(note?.transcriptTurns ?? []);
      setSaveState('clean');
    },
    abandon: () => { editorAbandoned.current = true; draftEpochRef.current++; newNoteDraft.stop(); },
    kept: () => isNew && newNoteDraft.isKept(),
  });

  const handleDelete = async () => {
    if (isLocked || !note || !onDelete) return;
    const ok = await onDelete(note.id);
    if (ok === false || editorAbandoned.current) return;
    // Explicit deletion has committed; do not offer to save into a deleted row.
    editorAbandoned.current = true; draftEpochRef.current++;
    toast({
      title: ui("Note Deleted"),
      description: ui("The patient note has been removed."),
    });
    onBack();
  };

  /**
   * The addenda in the shape the document and the ledger both need.
   *
   * One derivation rather than two, because the two consumers must agree: the
   * exported PDF carries these corrections, and the handoff card decides
   * whether the filed copy predates them. If they disagreed, the screen could
   * report a handoff as current against a document that omitted a correction.
   */
  const noteAddenda = useMemo<NoteAddendum[]>(
    () =>
      addenda.map((row) => ({
        id: row.id,
        body: row.body,
        reason: row.reason,
        createdAt: new Date(row.created_at),
      })),
    [addenda],
  );

  /** Who signed and who recorded it, from what the row holds; names of other clinicians are not readable from here. */
  const cosignatureLine = (c: NoteCosignRow): string => {
    const date = new Date(c.signed_at).toLocaleString();
    if (c.physician_id === c.attested_by) {
      return c.physician_id === user?.id
        ? ui("Co-signed by you on {date}", { date })
        : ui("Co-signed by another clinician on {date}", { date });
    }
    // A row of the shape migration 0029 no longer lets anyone create: recorded
    // by one person in another's name. Old rows are kept as they were recorded.
    const signer = c.physician_id === user?.id ? ui("you") : ui("another clinician");
    const recorder = c.attested_by === user?.id ? ui("you") : ui("another clinician");
    return ui("Co-signature recorded by {recorder} in the name of {signer} on {date}", { recorder, signer, date });
  };

  const handleAddAddendum = async () => {
    if (!note?.id) return;
    if (addendumBody.trim().length < 1 || addendumReason.trim().length < 3) {
      toast({
        title: ui("Addendum needs a correction reason"),
        description: ui("Write the addendum and a reason of at least three characters."),
        variant: "destructive",
      });
      return;
    }
    setRecordBusy(true);
    const { error } = await supabase.rpc("add_note_addendum", {
      p_note_id: note.id,
      p_body: addendumBody.trim(),
      p_reason: addendumReason.trim(),
    });
    setRecordBusy(false);
    if (error) {
      toast({ title: ui("Could not add addendum"), description: error.message, variant: "destructive" });
      return;
    }
    setAddendumBody("");
    setAddendumReason("");
    toast({ title: ui("Addendum recorded"), description: ui("The signed note itself was not changed.") });
    await loadRecordHistory(note.id);
  };

  return (
    <div className="flex flex-col h-full animate-fade-in" onPointerDown={reviewClock.activity} onKeyDown={reviewClock.activity} onWheel={reviewClock.activity}>
      {workbenchSeed&&!note&&<WorkbenchDraftImport seed={workbenchSeed} patientId={chartPatientId} empty={!formData.notes.trim()&&!formData.transcript.trim()&&!formData.chiefComplaint.trim()} busy={isLocked} onApply={text=>setFormData(previous=>previous.notes.trim()||previous.transcript.trim()||previous.chiefComplaint.trim()?previous:{...previous,notes:text,status:'draft',patientName:patients.find(p=>p.id===chartPatientId)?`${patients.find(p=>p.id===chartPatientId)!.firstName} ${patients.find(p=>p.id===chartPatientId)!.lastName}`:previous.patientName})}/>}
      {/* Header */}
      <div className="flex flex-col gap-3 p-4 md:p-6 border-b border-border sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <Button variant="ghost" size="icon" onClick={() => void unsavedWork.request(onBack)} aria-label={ui("Back")} className="touch-target shrink-0">
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div className="flex flex-col">
            <h1 className="text-xl font-semibold text-foreground">
              {isNew ? ui("New Patient Note") : isLocked ? ui("Signed Note") : ui("Edit Note")}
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
                {ui(formData.status === 'pending_review' ? 'Pending review' : formData.status === 'approved' ? 'Approved' : formData.status === 'rejected' ? 'Rejected' : 'Draft')}
              </Badge>
              {note?.id && !isNew && (
                <NotePresenceIndicator noteId={note.id} isEditing={!isLocked} />
              )}
              {note?.id && !isNew && <ReportProblemButton screen="note" noteId={note.id} />}
            </div>
          </div>
        </div>
        {/* On a phone the actions are one row that slides sideways, Save first:
            wrapped, they were five rows and took half the screen. */}
        <div className="-mx-4 -my-1 flex items-center gap-2 overflow-x-auto px-4 py-1 [&>*]:shrink-0 sm:m-0 sm:flex-wrap sm:justify-end sm:overflow-visible sm:p-0">
          {!isLocked && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  <LayoutTemplate className="w-4 h-4 mr-2" />{ui("Templates")}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                {templatesForInterface.map((t) => (
                  <DropdownMenuItem key={t.id} onClick={() => chooseTemplate(templateLabels[t.id].name, t.body)} className="flex-col items-start gap-0.5">
                    <span>{templateLabels[t.id].name}</span>
                    <span className="text-xs text-muted-foreground">{templateLabels[t.id].description}</span>
                  </DropdownMenuItem>
                ))}
                {templates.length > 0 && (
                  <>
                    <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground border-t">{ui("Custom Templates")}</div>
                    {templates.map((t) => (
                      <DropdownMenuItem key={t.id} onClick={() => chooseTemplate(t.name, customTemplateBody(t))}>
                        {t.name}
                      </DropdownMenuItem>
                    ))}
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {!isNew && note && (
            <>
              {/* Review first, create by hand second. The manual path stays
                  a button rather than becoming a fallback buried inside the
                  review, because a clinician who knows what they want should
                  not have to read a generated list to type it. */}
              <Button variant="outline" onClick={() => setShowFollowUpReview(true)}>
                <CheckSquare className="w-4 h-4 mr-2" />{ui("Review follow-up actions")}</Button>
              <Button variant="outline" onClick={() => setShowTaskDialog(true)}>
                <CheckSquare className="w-4 h-4 mr-2" />{ui("Create Task")}</Button>
              <Button variant="outline" onClick={generateAVS}>
                <FileDown className="w-4 h-4 mr-2" />{ui("After-Visit Summary")}</Button>
              {note.patientId && (
                <TranslatedInstructionsButton
                  noteId={note.id}
                  patientId={note.patientId}
                  patientName={note.patientName}
                  open={instructionVisit===note.id}
                  onOpenChange={value=>setInstructionVisit(value?note.id:null)}
                  // The plan as reviewed, out of the note body; treatmentPlan is
                  // the AI draft and never follows an edit.
                  defaultText={reviewedTextForRole(note.notes, note.sections, 'plan') || note.chiefComplaint}
                />
              )}
            </>
          )}
          <Button variant="outline" size="icon" onClick={handlePrint} title={ui("Print Note")}>
            <Printer className="w-4 h-4" />
          </Button>
          <Button variant="outline" size="icon" onClick={() => setShowPdfFormatDialog(true)} title={ui("Download Note PDF")}>
            <FileDown className="w-4 h-4" />
          </Button>
          {!isLocked && !isNew && onDelete && (
            <Button variant="ghost" size="icon" onClick={handleDelete} className="text-destructive hover:text-destructive" aria-label={ui("Delete note")} title={ui("Delete note")}>
              <Trash2 className="w-5 h-5" />
            </Button>
          )}
          {!isLocked && (
            <Button variant="medical" onClick={() => void handleSave()} className="order-first min-h-11 sm:order-none">
              <Save className="w-4 h-4" />{ui("Save Note")}</Button>
          )}
        </div>
      </div>

      {/* Everything under the header scrolls as one page. The panels used to sit
          above the only part that scrolled: once a note was saved they filled
          the screen, and its text was below the edge with no way down to it. */}
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
      {onNextReview&&onExitReview&&<NoteReviewControls key={note?.id} signed={isLocked} onNext={onNextReview} onSave={()=>handleSave(true)} onExit={onExitReview}
        onSignNext={()=>{openSignDialog();setAdvanceAfterSign(true);}}/>}

      {/* What is next for this visit, short enough to stand above the note. */}
      {!isNew && note?.id && (
        <div className="mx-auto max-w-2xl space-y-4 p-4 pb-0 md:p-6 md:pb-0">
          {!isNew&&note?.patientId&&patients.find((item)=>item.id===note.patientId&&!item.archivedAt)&&<BookNextVisit patient={patients.find((item)=>item.id===note.patientId)!}/>}
          {!isNew&&note?.signedAt&&note.patientId&&<SignedVisitBooking key={note.id+note.patientId} noteId={note.id} patientId={note.patientId}/>}
          {!isNew&&note?.signedAt&&note.patientId&&<ChartExpectedTest key={'test:'+note.id+note.patientId} noteId={note.id} patientId={note.patientId}/>}

          {isLocked&&note?.id&&note.patientId&&<NoteLetterFollowThrough patientId={note.patientId} noteId={note.id}
            onOpenLetter={onNavigate?kind=>{void unsavedWork.request(()=>onNavigate(kind==='work_note'?'work-note':'referral-letter'));}:undefined}
            onStartReferral={onNavigate?()=>{void unsavedWork.request(()=>{setLetterHandoff({patientId:note.patientId!,kind:'referral_letter',sourceNoteId:note.id});onNavigate('referral-letter');});}:undefined}
            onStartWorkNote={onNavigate?()=>{void unsavedWork.request(()=>{setLetterHandoff({patientId:note.patientId!,kind:'work_note',sourceNoteId:note.id});onNavigate('work-note');});}:undefined}/>}

          {!isNew&&note?.id&&note.patientId&&<FinishVisitPanel noteId={note.id} patientId={note.patientId}
            onDocumentsPrepared={()=>setPaperworkEpoch(e=>e+1)} onOpenDocuments={()=>document.getElementById('visit-document-tabs')?.scrollIntoView({block:'start'})}
            refreshKey={`${note.version}:${note.signedAt}:${followUpTaskEpoch}:${noteAddenda.length}`}
            hasUnsavedEdits={!isLocked&&(formData.notes!==(note.notes??'')||formData.chiefComplaint!==(note.chiefComplaint??'')||formData.transcript!==(note.transcript??'')||chartPatientId!==(note.patientId??'')||linkedVisitId!==(note.appointmentId??'')||JSON.stringify(turns)!==JSON.stringify(note.transcriptTurns??[]))}
            signed={isLocked} onReviewNote={()=>{document.getElementById('notes')?.scrollIntoView({block:'center'});document.getElementById('notes')?.focus();}}
            onSign={openSignDialog} onInstructions={()=>setInstructionVisit(note.id)}
            onReferral={onNavigate?()=>{void unsavedWork.request(()=>{setLetterHandoff({patientId:note.patientId!,kind:'referral_letter',...(isLocked?{sourceNoteId:note.id}:{})});onNavigate('referral-letter');});}:undefined}
            onWorkNote={onNavigate?()=>{void unsavedWork.request(()=>{setLetterHandoff({patientId:note.patientId!,kind:'work_note',...(isLocked?{sourceNoteId:note.id}:{})});onNavigate('work-note');});}:undefined}
            onOpenLetter={onNavigate?kind=>{void unsavedWork.request(()=>onNavigate(kind==='work_note'?'work-note':'referral-letter'));}:undefined}
            onFollowUp={()=>setShowFollowUpReview(true)} onTasks={()=>document.getElementById('finish-visit-tasks')?.scrollIntoView({block:'start'})}
            onPacket={()=>document.getElementById('finish-visit-packet')?.scrollIntoView({block:'start'})}
            onHandoff={()=>document.getElementById('finish-visit-handoff')?.scrollIntoView({block:'start'})}/>}

          {/* On the note as well as on the task list. The task screen is not in
              the pilot surface (viewReadiness.ts), so without this a clinician
              creates tasks from a note and has nowhere to see them — and "what did
              this visit commit us to" is a question asked while reading the visit
              anyway. */}
          {!isNew && note?.id && (
            <div id="finish-visit-tasks"><NoteFollowUpTasks noteId={note.id} epoch={followUpTaskEpoch} /></div>
          )}

          {isLocked && note?.id && (
            <div id="finish-visit-handoff"><EmrHandoffCard
              noteId={note.id}
              documentHash={note.contentHash}
              refreshKey={handoffRefreshKey}
              exportNote={{
                patientName: formData.patientName || note.patientName,
                chiefComplaint: formData.chiefComplaint || note.chiefComplaint,
                noteText: formData.notes || note.notes,
                // The clinic's calendar day, like every other date on this screen: the
                // UTC date of an evening visit is tomorrow's.
                encounterDate: formatClinicTime(
                  note.createdAt instanceof Date ? note.createdAt : new Date(note.createdAt),
                  'yyyy-MM-dd',
                ),
              }}
              addenda={noteAddenda}
              headings={note?.sections?.map((s) => s.heading) ?? []}
            /></div>
          )}

          {/* Prescriptions the signed plan writes out, drafted word for word. */}
          {isLocked && note?.id && (
            <PrescriptionDraftsCard noteText={note.notes ?? ''} sections={note.sections ?? []} hasCorrections={noteAddenda.length > 0} />
          )}
        </div>
      )}

      {note && (
        <FollowUpReviewDialog
          open={showFollowUpReview}
          onOpenChange={setShowFollowUpReview}
          noteId={note.id}
          // The version reviewed against. The server refuses a selection whose
          // version has moved, so this is the staleness gate rather than a
          // display value.
          noteVersion={note.version ?? 1}
          noteText={followUpSourceText(note)}
          // Editing the note without saving does not change what is
          // extracted, so the dialog says which text it is reading.
          hasUnsavedEdits={formData.notes.trim() !== (note.notes ?? '').trim()}
          patientId={note.patientId}
          patientName={formData.patientName}
          // Relative timing anchors here, not on today. A note cleared three
          // weeks late would otherwise put a two-week review five weeks out.
          encounterDate={formatClinicTime(note.createdAt, 'yyyy-MM-dd')}
          aiConsented={aiConsentActive === true}
          onTasksCreated={() => setFollowUpTaskEpoch((n) => n + 1)}
          onCreateManually={() => {
            setShowFollowUpReview(false);
            setShowTaskDialog(true);
          }}
        />
      )}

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
      {/* Signing. The last reversible moment in the note's life.
          
          Everything here is a read-back rather than a question. "Are you sure?"
          catches a misclick and nothing else; showing WHO is being signed for
          is what catches the wrong chart, which is the error that actually
          reaches a patient. */}
      <Dialog open={showSignDialog} onOpenChange={(open) => !open && !signing && setShowSignDialog(false)}>
        <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto" onCloseAutoFocus={event => {
          const passage = signPassage.current;
          signPassage.current = null;
          if (!passage) return;
          const field = notesRef.current;
          if (!field || field.value !== signSnapshot.draft || field.value.slice(passage.start, passage.end) !== passage.text) return;
          event.preventDefault();
          field.scrollIntoView?.({block:'center'});
          revealInNote(passage);
        }}>
          <DialogHeader>
            <DialogTitle>{ui("Sign and lock this note")}</DialogTitle>
            <DialogDescription>{ui("Check that this is the right patient and encounter before signing.")}</DialogDescription>
          </DialogHeader>

          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 text-sm rounded-md border border-border bg-muted/40 p-3">
            <dt className="text-muted-foreground">{ui("Patient")}</dt>
            <dd className="font-medium">{chartPatientName || ui('Not named')}</dd>

            <dt className="text-muted-foreground">{ui("Date of birth")}</dt>
            <dd className="font-medium">
              {/* Spelled, never numeric: 03/04 has two readings a month apart,
                  and a DOB is the identifier another clinic matches on. */}
              {patientData.dateOfBirth
                ? formatUiCalendarDate(patientData.dateOfBirth, interfaceLanguage)
                : ui("Not recorded")}
            </dd>

            <dt className="text-muted-foreground">{ui("Note created")}</dt>
            <dd className="font-medium">
              {note?.createdAt ? formatDocumentDate(note.createdAt) : ui("Now")}
            </dd>

            <dt className="text-muted-foreground">{ui("Clinician")}</dt>
            {/* The name the note is signed under, with the account beside it. It
                showed the email alone, so a clinician attesting to a record read
                back an address rather than who is signing. */}
            <dd className="font-medium">
              {user?.user_metadata?.full_name?.trim() || user?.email || ui('Signed in clinician')}
              {user?.user_metadata?.full_name?.trim() && user?.email && (
                <span className="block text-xs font-normal text-muted-foreground" translate="no">{user.email}</span>
              )}
            </dd>

            <dt className="text-muted-foreground">{ui("Note type")}</dt>
            <dd className="font-medium">{note?.templateName || ui('Clinical note')}</dd>
          </dl>

          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
            <p className="font-medium text-amber-800 dark:text-amber-300">{ui("Signing locks this note permanently.")}</p>
            <p className="text-muted-foreground mt-1">{ui("It cannot be edited or deleted afterwards. A correction has to be added as a dated addendum, which stays visible alongside the original.")}</p>
          </div>

          {reviewSummary && (() => {
            const editedNames = note?.aiDraft
              ? editedSectionNames(summarizeReview(note.aiDraft, formData.notes).editedSections)
              : null;
            return (
              <div className="text-sm text-muted-foreground space-y-1" data-testid="review-effort-summary">
                <p>
                  {reviewSummary === 'unavailable'
                    ? ui("Review time is not available for this note")
                    : reviewSummary.totalActiveMs < 60_000
                      ? ui("Reviewed for under a minute across {visits} visit(s) before signing", { visits: reviewSummary.sessionCount })
                      : ui("Reviewed for {minutes} min across {visits} visit(s) before signing", {
                          minutes: Math.round(reviewSummary.totalActiveMs / 60_000),
                          visits: reviewSummary.sessionCount,
                        })}
                </p>
                {editedNames && (
                  editedNames.length > 0 ? (
                    <p>{ui("Sections you edited from the draft: {sections}", { sections: editedNames.map((s) => ui(s)).join(', ') })}</p>
                  ) : (
                    <p>{ui("No sections edited from the draft")}</p>
                  )
                )}
              </div>
            );
          })()}

          {showSignDialog && note?.aiDraft && sourceTranscript.trim() && (
            <TranscriptTrace key={note.id} current={formData.notes} original={note.aiDraft} transcript={sourceTranscript} listen={renderAudioLink} />
          )}
          <MedicationDirectionReview rows={signDirections} onLocate={signing ? undefined : passage => {
            signPassage.current = passage;
            setAttestation(null);
            setShowSignDialog(false);
          }}/>
          {showSignDialog && <RevisionReview check={checkChanges(note?.aiDraft || formData.notes, formData.notes, sourceTranscript)} />}
          {signBlanks > 0 && (
            <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm space-y-2">
              <p className="font-medium text-foreground">
                {ui(signBlanks === 1 ? 'There is 1 unfilled blank (***) in this note.' : 'There are {count} unfilled blanks (***) in this note.', { count: signBlanks })}
              </p>
              <p className="text-muted-foreground">{ui('Fill them in or delete them before signing.')}</p>
              <Button type="button" size="sm" variant="outline" onClick={goToFirstBlank}>{ui('Go to first blank')}</Button>
            </div>
          )}

          <label className="flex items-start gap-2 text-sm cursor-pointer">
            <Checkbox
              id="sign-attestation"
              checked={attested}
              disabled={signing}
              onCheckedChange={(checked) => setAttestation(checked === true ? signSnapshot : null)}
              className="mt-0.5"
            />
            <span>{ui("I have reviewed this note and confirm it is an accurate record of this encounter with this patient.")}</span>
          </label>

          <div className="flex gap-2">
            {/* Disabled until attested: the checkbox is the act, not a formality
                to click past. */}
            <Button type="button" onClick={handleApprove} disabled={!attested || signing || signBlanks > 0}>
              {signing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}{ui("Sign and lock")}</Button>
            <Button type="button" variant="ghost" disabled={signing} onClick={() => setShowSignDialog(false)}>{ui("Keep editing")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showAVSDialog} onOpenChange={setShowAVSDialog}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{ui("After-Visit Summary")}</DialogTitle>
          </DialogHeader>
          {avsLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-primary mr-2" />
              <span className="text-muted-foreground">{ui("Generating patient-friendly summary...")}</span>
            </div>
          ) : (
            <div className="space-y-4">
              {avsError ? (
                <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm space-y-1">
                  <p className="font-medium text-foreground">{ui("The after-visit summary could not be made.")}</p>
                  <p className="text-muted-foreground break-words">{avsError}</p>
                </div>
              ) : (
                <div className="bg-muted p-4 rounded-lg">
                  <pre className="whitespace-pre-wrap text-sm leading-relaxed font-sans">
                    {avsContent}
                  </pre>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setShowAVSDialog(false)}>{ui("Close")}</Button>
                {avsError ? (
                  <Button variant="medical" onClick={() => void generateAVS()}>{ui("Try again")}</Button>
                ) : (
                  <>
                    <Button variant="outline" onClick={() => handleDownloadPdf("after-visit-summary", avsContent)} disabled={!avsContent.trim()}>
                      <FileDown className="w-4 h-4 mr-2" />{ui("Download PDF")}</Button>
                    <Button variant="medical" onClick={printAVS} disabled={!avsContent.trim()}>
                      <Printer className="w-4 h-4 mr-2" />{ui("Print Summary")}</Button>
                  </>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={showPdfFormatDialog} onOpenChange={setShowPdfFormatDialog}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{ui("Choose PDF format")}</DialogTitle>
          </DialogHeader>
          <Label htmlFor="pdf-document-language">{ui('Document language')}</Label>
          <select id="pdf-document-language" value={documentLanguage} disabled={pdfExporting} onChange={event => setDocumentLanguage(event.target.value as Language)} className="rounded border bg-background p-2">
            {UI_LANGUAGES.map(language => <option key={language.code} value={language.code}>{language.label}</option>)}
          </select>
          <p className="text-xs text-muted-foreground">{ui('Document labels change; clinical text stays exactly as recorded.')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {CLINICAL_PDF_TEMPLATES.map((template) => (
              <Button
                key={template.id}
                variant="outline"
                className="h-auto min-h-11 justify-start p-4 whitespace-normal"
                onClick={() => handleDownloadPdf(template.id)}
                disabled={pdfExporting}
              >
                <div className="text-left space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium">{ui(template.label)}</span>
                    <span className="text-[10px] uppercase tracking-wide text-muted-foreground border border-border rounded px-1.5 py-0.5">
                      {ui(template.audience)}
                    </span>
                    {defaultTemplate === template.id && (
                      <span className="text-[10px] uppercase tracking-wide text-primary border border-primary/40 rounded px-1.5 py-0.5">{ui("Default")}</span>
                    )}
                  </div>
                  <div className="text-sm text-muted-foreground leading-relaxed">{ui(template.description)}</div>
                </div>
              </Button>
            ))}
          </div>
          {pdfExportHistory.length > 0 && (
            <div className="space-y-2 border-t border-border pt-4">
              <h3 className="text-sm font-medium text-foreground">{ui("Recent exports")}</h3>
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
      <div className="p-4 md:p-6">
        <div className="max-w-2xl mx-auto space-y-6">
          {!isNew&&note?.id&&note.patientId&&<EncounterDesk patientId={note.patientId} noteId={note.id} signed={isLocked}
            disabled={!isLocked&&(formData.notes!==(note.notes??'')||formData.chiefComplaint!==(note.chiefComplaint??'')||formData.transcript!==(note.transcript??'')||chartPatientId!==note.patientId||linkedVisitId!==(note.appointmentId??'')||JSON.stringify(turns)!==JSON.stringify(note.transcriptTurns??[]))}
            onInsert={text=>{if(!isLocked)setFormData(current=>({...current,notes:[current.notes,text].filter(Boolean).join('\n\n')}));}}
            onInstructions={()=>setInstructionVisit(note.id)} onPacket={()=>document.getElementById('finish-visit-packet')?.scrollIntoView({block:'start'})}
            onTasks={onNavigate && isViewEnabled('tasks') ? () => { void unsavedWork.request(() => onNavigate('tasks')); } : undefined}
            onOpenLetter={onNavigate?kind=>{void unsavedWork.request(()=>onNavigate(kind==='work_note'?'work-note':'referral-letter'));}:undefined}/>}
          {isLocked && (
            <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm">
              <p className="font-medium text-foreground">{ui("This note is signed and cannot be edited.")}</p>
              <p className="text-muted-foreground mt-1">{ui("Clinical text is locked. Record an addendum if the chart needs a correction.")}</p>
            </div>
          )}
          {/* Patient Info Card */}
          <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
            <div className="flex items-center gap-3 mb-2">
              <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                <User className="w-5 h-5 text-accent-foreground" />
              </div>
              <h2 className="font-medium text-foreground">{ui("Patient Information")}</h2>
            </div>

            <div className="space-y-4">
              <MedReconciliationBanner patientId={notePatientId ?? undefined} onNavigate={onNavigate} />

              {pendingDraft && (
                <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 space-y-2">
                  <p className="text-sm font-medium text-foreground">{ui("Unsaved edits from an earlier session")}</p>
                  <p className="text-sm text-muted-foreground">
                    {ui('Edited {date} and never saved.', { date: formatClinicTime(new Date(pendingDraft.updatedAt), 'yyyy-MM-dd HH:mm') })}
                    {draftIsStale(pendingDraft, note?.version ?? null) && <> {ui('The note has been saved elsewhere since. Restoring this draft would overwrite those changes.')}</>}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={handleRestoreDraft}>{ui("Restore them")}</Button>
                    <Button size="sm" variant="outline" onClick={() => void handleDiscardDraft()}>{ui("Discard")}</Button>
                  </div>
                </div>
              )}

              {newNoteDraft.earlier && (
                <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 space-y-2">
                  <p className="text-sm font-medium text-foreground">{ui("You started a note and did not save it")}</p>
                  <p className="text-sm text-muted-foreground">
                    {(() => {
                      const chart = patients.find((patient) => patient.id === newNoteDraft.earlier?.patientId);
                      const date = formatClinicTime(new Date(newNoteDraft.earlier.updatedAt), 'yyyy-MM-dd HH:mm');
                      return chart
                        ? ui('For {name}, last typed {date}.', { name: `${chart.firstName} ${chart.lastName}`, date })
                        : ui('Last typed {date}. No patient is chosen.', { date });
                    })()}
                  </p>
                  <p className="text-sm text-foreground break-words" translate="no">{draftExcerpt(newNoteDraft.earlier)}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={newNoteDraft.discardingEarlier} onClick={handleContinueEarlier}>{ui("Continue this note")}</Button>
                    <Button size="sm" variant="outline" disabled={newNoteDraft.discardingEarlier} onClick={() => void handleDiscardEarlier()}>{ui("Discard")}</Button>
                  </div>
                </div>
              )}

              {!isLocked && shownSaveState !== 'clean' && (
                <p
                  className={
                    shownSaveState === 'failed'
                      ? 'text-sm text-destructive'
                      : 'text-sm text-muted-foreground'
                  }
                >
                  {isNew && shownSaveState === 'saved'
                    ? ui('Kept as you type. It goes on the chart when you save it.')
                    : describeSaveState(shownSaveState, ui)}
                </p>
              )}

              {/* A chart, not a typed name. The old text box is how notes
                  reached the database attached to nobody. */}
              {needsChart && !isLocked ? (
                <div className="space-y-2">
                  <Label htmlFor="note-patient">{ui("Patient")}</Label>
                  {formData.patientName && (
                    <p className="text-xs text-muted-foreground">
                      {ui('Written as “{name}”. Choose the chart it belongs to.', { name: formData.patientName })}
                    </p>
                  )}
                  <Select value={chartPatientId} onValueChange={(patientId) => {
                    if (patientId === chartPatientId) return;
                    // Clear both the selection and its choices in the same render.
                    // The next patient's visit lookup may take time or return none.
                    setVisitOptions([]);
                    setLinkedVisitId("");
                    linkTouchedRef.current = false;
                    setChartPatientId(patientId);
                  }}>
                    <SelectTrigger id="note-patient">
                      <SelectValue placeholder={ui("Choose a patient...")} />
                    </SelectTrigger>
                    <SelectContent>
                      {patients.map((patient) => (
                        <SelectItem key={patient.id} value={patient.id}>
                          {patient.lastName}, {patient.firstName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label>{ui("Patient")}</Label>
                  <p className="text-sm font-medium text-foreground">{chartPatientName}</p>
                </div>
              )}

              {!isLocked && (visitOptions.length > 0 || linkedVisitId) && (
                <div className="space-y-2">
                  <Label htmlFor="note-visit">{ui("Link to visit")}</Label>
                  <Select
                    value={linkedVisitId || NO_VISIT}
                    onValueChange={(value) => {
                      linkTouchedRef.current = true;
                      setLinkedVisitId(value === NO_VISIT ? "" : value);
                    }}
                  >
                    <SelectTrigger id="note-visit">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_VISIT}>{ui("Not linked to a visit")}</SelectItem>
                      {/* A link the note already has stays on the list even when
                          that visit is no longer one that could be chosen. */}
                      {linkedVisitId && !visitOptions.some((visit) => visit.id === linkedVisitId) && (
                        <SelectItem value={linkedVisitId}>{ui("The visit it is linked to")}</SelectItem>
                      )}
                      {visitOptions.map((visit) => (
                        <SelectItem key={visit.id} value={visit.id}>
                          {ui('Visit at {time} ({type})', { time: formatClinicTime(visit.scheduledAt, 'HH:mm'), type: visit.appointmentType })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">{ui("Finish my day counts a visit with a linked note as documented. The link is saved with the note and cannot be changed once it is signed.")}</p>
                </div>
              )}

              {!isLocked && linkedVirtualVisit && (
                <VirtualVisitCard
                  key={linkedVisitId}
                  visit={linkedVirtualVisit}
                  noteLanguage={note?.noteLanguage ?? null}
                  onAdd={(update) => setFormData((prev) => ({ ...prev, notes: update(prev.notes) }))}
                />
              )}

              <div className="space-y-2">
                <Label htmlFor="chiefComplaint">{ui("Chief Complaint")}</Label>
                <Input
                  id="chiefComplaint"
                  value={formData.chiefComplaint}
                  onChange={(e) =>
                    setFormData({ ...formData, chiefComplaint: e.target.value })
                  }
                  placeholder={ui("Primary reason for visit")}
                  disabled={isLocked}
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
                  <h2 className="font-medium text-foreground">{ui("Visit Transcript")}</h2>
                  <p className="text-xs text-muted-foreground">{ui("Edit the raw transcript, then regenerate the SOAP note.")}</p>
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
                    <GitCompare className="w-4 h-4" />{ui("View diff")}</Button>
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
                      {diarizing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}{ui("Identify speakers")}</Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleRegenerateSoap}
                      disabled={regenerating || !formData.transcript.trim()}
                      className="gap-2"
                    >
                      {regenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}{ui("Regenerate SOAP")}</Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setShowRefineDialog(true)}
                      disabled={!formData.notes.trim()}
                      className="gap-2"
                    >
                      <Sparkles className="w-4 h-4" />{ui("Revise")}</Button>
                    {/* Only on a saved draft. A signed note takes an addendum,
                        and the database refuses a supplement on one — this
                        keeps the button from offering what the row would
                        refuse. */}
                    {!isNew && note?.id && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setShowDictationDialog(true)}
                        className="gap-2"
                      >
                        <Mic className="w-4 h-4" />{ui("Dictate an addition")}</Button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Retained recording, when the note was captured by the scribe. */}
            {note?.audioPath && (
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <AudioLines className="w-4 h-4 text-primary" />{ui("Encounter recording")}{note.audioDurationSeconds != null && (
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
                      {retranscribing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}{ui("Re-transcribe")}</Button>
                  )}
                </div>
                {audioUrl ? (
                  <audio ref={audioPlayerRef} controls src={audioUrl} className="w-full" onTimeUpdate={() => {
                    const player = audioPlayerRef.current;
                    if (player && stopPlaybackAt.current !== null && player.currentTime >= stopPlaybackAt.current) {
                      player.pause(); stopPlaybackAt.current = null;
                    }
                  }} />
                ) : (
                  <p className="text-xs text-muted-foreground">{ui("Preparing playback…")}</p>
                )}
                <ListeningIndexPanel
                  noteId={note.id}
                  audioPath={note.audioPath}
                  patientId={note.patientId}
                  aiConsented={aiConsentActive === true}
                  transcript={sourceTranscript}
                  onIndex={setListeningIndex}
                  onSeek={(start, end) => {
                    const player = audioPlayerRef.current;
                    if (!player) return;
                    stopPlaybackAt.current = end;
                    player.currentTime = start;
                    player.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
                    void player.play().catch(() => toast({ title: ui('Playback unavailable'), description: ui('Reload this note to refresh access to the recording.'), variant: 'destructive' }));
                  }}
                />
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
                  {ui(showTurns ? 'Hide speaker view ({count} turns)' : 'Show speaker view ({count} turns)', { count: turns.length })}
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
              placeholder={ui("Paste or edit the visit transcript here...")}
              className="min-h-[180px] resize-y font-mono text-sm"
              disabled={isLocked}
            />
            {formData.status === "rejected" && formData.rejectionReason && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                <div className="font-medium mb-1">{ui("Rejected")}</div>
                <div className="text-destructive/90">{formData.rejectionReason}</div>
              </div>
            )}
            {!isLocked && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button variant="outline" size="sm" onClick={openSignDialog} className="gap-2 border-success/40 text-success hover:text-success dark:text-success">
                  <CheckCircle2 className="w-4 h-4" />{ui("Sign and lock")}</Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => { setRejectDraft(formData.rejectionReason || ""); setShowRejectDialog(true); }}
                  className="gap-2 border-destructive/40 text-destructive hover:text-destructive"
                >
                  <XCircle className="w-4 h-4" />{ui("Reject")}</Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setFormData((p) => ({ ...p, status: "pending_review" }))}
                  className="gap-2"
                >{ui("Mark pending")}</Button>
              </div>
            )}
          </div>

          <Dialog open={showRejectDialog} onOpenChange={setShowRejectDialog}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{ui("Reject note")}</DialogTitle>
              </DialogHeader>
              <div className="space-y-3">
                <Label htmlFor="reject-reason">{ui("Reason")}</Label>
                <Textarea
                  id="reject-reason"
                  value={rejectDraft}
                  onChange={(e) => setRejectDraft(e.target.value)}
                  placeholder={ui("e.g. Missing physical exam; regenerate after adding vitals.")}
                  className="min-h-[100px]"
                />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setShowRejectDialog(false)}>{ui("Cancel")}</Button>
                  <Button variant="destructive" onClick={handleReject}>{ui("Reject note")}</Button>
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
            // Deliberately no house style. The scribe sends it because it is
            // drafting; this note already exists, and a clinician asking to
            // add return precautions has not asked for the rest of it to be
            // rewritten into whatever length they have since set as default.
            //
            // The sections above are the note's own, for the same reason.

            patientId={notePatientId}
            intakeNoteId={note?.id}
            aiConsented={aiConsentActive === true}
            onApply={(revised) => {
              // Held in the form, not written. The clinician still has to save,
              // which keeps a revision on the same footing as anything else
              // they type into the note.
              setPreviousSoap(formData.notes);
              setFormData((prev) => ({ ...prev, notes: revised }));
            }}
          />

          <DictationSupplementDialog
            open={showDictationDialog}
            onOpenChange={setShowDictationDialog}
            noteId={note?.id ?? null}
            patientId={notePatientId}
            note={formData.notes}
            transcript={formData.transcript}
            headings={note?.sections?.map((s) => s.heading) ?? []}
            noteLanguage={note?.noteLanguage ?? null}
            aiConsented={aiConsentActive === true}
            onApply={(revised) => {
              // Held in the form, not written, exactly as a revision is. The
              // clinician still saves.
              setPreviousSoap(formData.notes);
              setFormData((prev) => ({ ...prev, notes: revised }));
              setSupplementEpoch(epoch => epoch + 1);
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
                <h2 className="font-medium text-foreground">{ui("Clinical Notes")}</h2>
              </div>
              {isSupported && !isLocked && (
                <Button
                  variant={isListening ? "destructive" : "outline"}
                  size="sm"
                  onClick={toggleListening}
                  // The server refuses audio for a patient with no consent on
                  // file, so the microphone stays off rather than recording a
                  // dictation that can only fail afterwards.
                  disabled={!isListening && (aiConsentActive !== true || dictationTranscribing)}
                  className="gap-2"
                >
                  {isListening ? (
                    <>
                      <MicOff className="w-4 h-4" />{ui("Stop Dictation")}</>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" />{ui("Dictate")}</>
                  )}
                </Button>
              )}
            </div>

            {isSupported && !isLocked && !isListening && aiConsentActive !== true && (
              <p className="text-xs text-muted-foreground" role="status">
                {!notePatientId
                  ? ui("Choose the patient's chart before dictating.")
                  : aiConsentActive === null
                    ? ui("Checking whether this patient's AI consent is on file…")
                    : ui("Dictation is sent to the AI transcription service, which needs this patient's consent on file. Record it on their chart first.")}
              </p>
            )}

            {dictationTranscribing && (
              <p className="text-sm text-muted-foreground" role="status">{ui("Transcribing recording…")}</p>
            )}

            {dictationError && (
              <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                <span>{dictationError}</span>
                {canRetryDictation && (
                  <Button type="button" size="sm" variant="outline" onClick={retryDictation} disabled={dictationTranscribing}>{ui("Retry transcription")}</Button>
                )}
              </div>
            )}

            {isListening && (
              <div className="bg-destructive/10 border border-destructive/20 rounded-lg p-3 flex items-center gap-3">
                <div className="w-3 h-3 bg-destructive rounded-full animate-pulse" />
                <span className="text-sm text-destructive">{ui("Listening...")} {interimTranscript && <span className="text-muted-foreground">"{interimTranscript}"</span>}
                </span>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="notes">{ui("Notes")}</Label>
                {!isLocked && (
                  <div className="flex items-center gap-2">
                    <span className="hidden sm:inline text-xs text-muted-foreground">{ui("Type .htn then Space to expand")}</span>
                    <Button type="button" size="sm" variant="ghost" className="h-8 gap-1.5" onClick={() => setShowPhrases(true)}>
                      <Zap className="w-3.5 h-3.5" />{ui("Smart phrases")}
                    </Button>
                  </div>
                )}
              </div>
              {!isLocked && !formData.notes.trim() && (
                <div className="rounded-lg border border-dashed bg-muted/30 p-3 space-y-2" role="group" aria-label={ui("Start from a visit template")}>
                  <p className="text-xs text-muted-foreground">{ui("Start from a visit template. Each *** is a blank to fill in before signing.")}</p>
                  <div className="flex flex-wrap gap-2">
                    {templatesForInterface.map((t) => (
                      <Button key={t.id} type="button" size="sm" variant="outline" className="h-8" title={templateLabels[t.id].description}
                        onClick={() => chooseTemplate(templateLabels[t.id].name, t.body)}>
                        {templateLabels[t.id].name}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {!isLocked && notePatientId && linkedVisitId && (
                <NoteIntakeInsert key={`${notePatientId}:${linkedVisitId}`} patientId={notePatientId} appointmentId={linkedVisitId}
                  onInsert={(block) => {
                    setFormData((prev) => ({ ...prev, notes: insertIntoSubjective(prev.notes, block) }));
                    toast({ title: ui('Patient intake added'), description: ui('Added to Subjective as patient-reported.') });
                  }} />
              )}
              <Textarea
                id="notes"
                ref={notesRef}
                // The note's own language, independent of the interface's.
                // Switching the interface to Japanese does not make an
                // English note Japanese, and the browser — spellcheck, a
                // screen reader's voice — should be told which is which.
                // Unset when the note never declared one, rather than
                // guessed from the interface.
                lang={note?.noteLanguage || undefined}
                value={formData.notes}
                onChange={(e) =>
                  !isLocked && setFormData({ ...formData, notes: e.target.value })
                }
                onKeyDown={isLocked?undefined:phraseKeys.onKeyDown}
                placeholder={ui("Enter clinical notes, observations, assessment, and plan...")}
                className="min-h-[300px] resize-y"
                readOnly={isLocked}
              />
              {!isLocked && formData.notes.trim() && (
                <EditorDirectionReview editor={notesRef} draft={formData.notes} source={sourceTranscript}
                  baseline={note?.aiDraft} finding={dictatedFindings} />
              )}
              <SelectionEvidence key={note?.id??notePatientId??'draft'} editor={notesRef}/>
            </div>
          </div>

          {!isLocked && formData.notes.trim() && <SpecialtyReview owner={user?.id} key={(user?.id ?? '') + (note?.id ?? notePatientId ?? 'new')} body={formData.notes} editor={notesRef} template={note?.templateName} transcript={turns.length ? turnsToPrompt(turns) : formData.transcript} />}

          {note?.id && note.aiDraft && <DocumentationPreferencesPanel
            key={note.id}
            noteId={note.id}
            original={note.aiDraft}
            onApply={next => {
              if (isLocked) return;
              setPreviousSoap(formData.notes);
              setNotesText(next);
            }}
            edited={formData.notes}
            language={note.noteLanguage}
            locked={isLocked}
          />}

          {isLocked && note?.id && (
            <div className="bg-card border border-border rounded-xl p-6 space-y-4 shadow-card">
              <h2 className="font-medium text-foreground">{ui("Addenda and history")}</h2>
              <div className="space-y-2">
                <Label htmlFor="addendum-body">{ui("Addendum")}</Label>
                <Textarea
                  id="addendum-body"
                  value={addendumBody}
                  onChange={(e) => setAddendumBody(e.target.value)}
                  placeholder={ui("Correction or clarification. The signed note above stays as it was.")}
                  className="min-h-[100px]"
                />
                <Label htmlFor="addendum-reason">{ui("Reason")}</Label>
                <Input
                  id="addendum-reason"
                  value={addendumReason}
                  onChange={(e) => setAddendumReason(e.target.value)}
                  placeholder={ui("Why this addendum is needed")}
                />
                <Button variant="medical" onClick={handleAddAddendum} disabled={recordBusy}>{ui("Record addendum")}</Button>
              </div>
              {addenda.length > 0 && (
                <div className="space-y-2">
                  {addenda.map((a) => (
                    <div key={a.id} className="rounded-lg border border-border p-3 text-sm">
                      <p className="text-xs text-muted-foreground">
                        {new Date(a.created_at).toLocaleString()} · {a.reason}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap">{a.body}</p>
                    </div>
                  ))}
                </div>
              )}
              {revisions.length > 0 && (
                <div className="space-y-1">
                  <h3 className="text-sm font-medium">{ui("Revisions")}</h3>
                  <ul className="text-xs text-muted-foreground space-y-1">
                    {revisions.map((r) => (
                      <li key={r.id}>
                        v{r.version} · {r.action} · {new Date(r.created_at).toLocaleString()}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {/* Co-signatures already on the record are shown, with who signed and
                  who recorded it. There is no form to add one: during the pilot a
                  note is readable only by its author, who cannot co-sign their own
                  note, so the form could only ever fail — and before migration 0029
                  it could record a co-signature in another physician's name. */}
              {cosignatures.length > 0 && (
                <div className="space-y-2 border-t border-border pt-4">
                  <h3 className="text-sm font-medium">{ui("Co-signature")}</h3>
                  {cosignatures.map((c) => (
                    <p key={c.id} className="text-xs text-muted-foreground">
                      {cosignatureLine(c)}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* AI Treatment Suggestions */}
          {aiClinicalFunctions !== true && !isNew && note && (
            <p role="status" className="rounded-lg border p-4 text-sm text-muted-foreground">
              {aiClinicalFunctions === false
                ? ui("Clinical AI treatment suggestions are disabled for this deployment. You can still edit and review your note.")
                : ui("Clinical AI availability has not been confirmed. Treatment suggestions are unavailable.")}
            </p>
          )}
          {!billing.usesSignedCodingReview && aiClinicalFunctions === true && !isNew && note && formData.notes && (
            <Collapsible open={showTreatmentSuggestions} onOpenChange={setShowTreatmentSuggestions}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" className="w-full justify-between">
                  <span className="flex items-center gap-2">
                    <Lightbulb className="w-4 h-4 text-warning" />{ui("AI Treatment Suggestions")}</span>
                  <span className="text-muted-foreground text-xs">
                    {showTreatmentSuggestions ? ui("Hide") : ui("Show")}
                  </span>
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-4">
                <TreatmentSuggestionsWidget
                  patientId={notePatientId ?? undefined}
                  diagnosis={reviewedTextForRole(formData.notes, note.sections, 'assessment') || ''}
                  patientName={formData.patientName}
                  allergies={patientData.allergies}
                  currentMedications={patientData.medications}
                />
              </CollapsibleContent>
            </Collapsible>
          )}

          {billing.signedBillingEnabled && note?.signedAt && !isNew &&
            <UsSignedReview key={note.id} noteId={note.id} consented={aiConsentActive === true} />}
          {/* AI Coding Suggestions */}
          {!billing.usesSignedCodingReview && aiClinicalFunctions === true && !isNew && note && formData.notes && (
            <AICodingSuggestionsWidget
              patientId={notePatientId ?? undefined}
              // Same gate as the follow-up review above: the note goes to the
              // gateway, so the patient's recorded consent decides whether the
              // widget may ask for anything.
              aiConsented={aiConsentActive === true}
              noteText={formData.notes}
              chiefComplaint={formData.chiefComplaint}
              // The assessment as it stands in the note being coded, not the
              // stored diagnosis, which is the AI draft as it was attached.
              diagnosis={reviewedTextForRole(formData.notes, note.sections, 'assessment') || undefined}
            />
          )}

          {note?.id && notePatientId && <NoteIntakeContext key={`${user?.id}:${note.id}:${notePatientId}`} noteId={note.id} patientId={notePatientId} />}
          {/* Only where there is a transcript to check against — a note typed
              by hand has no source document, and offering the check on one
              would report the clinician's own words as unsupported. */}
          {formData.transcript.trim() && formData.notes.trim() && (
            <NoteGroundingPanel
              renderAudioLink={renderAudioLink}
              /* The stored transcript and the accepted additions are handed
                 over SEPARATELY. The panel still composes them for the model —
                 without the additions everything dictated after the visit is
                 reported as unsupported — but it also needs them apart, or a
                 fact the clinician dictated an hour later is attributed to
                 something the patient said in the room. */
              transcript={turns.length ? turnsToPrompt(turns) : formData.transcript}
              supplements={supplements}
              note={formData.notes}
              chartContext={formatChartContext({
                allergies: patientData.allergies,
                medications: patientData.medications,
              })}
              patientId={notePatientId}
              intakeNoteId={note?.id}
              aiConsented={aiConsentActive === true}
              /* Binds the result to this note. Two visits by the same patient
                 on the same day are two encounters, and a result from one must
                 never survive into the other. */
              encounterId={note?.id ?? null}
              encounterAt={note?.createdAt ?? null}
              clinicianName={user?.user_metadata?.full_name ?? null}
              /* The note's OWN headings, for the same reason CriticalFactsTray
                 uses them: a correction has to target a heading this note has. */
              headings={note?.sections?.map((s) => s.heading) ?? []}
              noteLanguage={note?.noteLanguage ?? null}
              readOnly={isLocked}
              onApplyNote={
                isLocked
                  ? undefined
                  : (next) => setFormData((prev) => ({ ...prev, notes: next }))
              }
              onRevealInNote={revealInNote}
            />
          )}

          {/* The other direction again: this one starts from the encounter
              rather than the note, and reports where each fact that changes
              management ended up. It proposes edits and never makes them, and
              offers no proposal at all once the note is locked. */}
          {formData.transcript.trim() && formData.notes.trim() && (
            <CriticalFactsTray
              transcript={turns.length ? turnsToPrompt(turns) : formData.transcript}
              note={formData.notes}
              patientId={notePatientId}
              aiConsented={aiConsentActive === true}
              /* The note's OWN sections, not a template's: a proposal has to
                 target a heading that exists in this note, and a note written
                 under a template that has since changed still has its own. */
              headings={note?.sections?.map((s) => s.heading) ?? []}
              locked={isLocked}
              onApplyEdit={(next) => setFormData((prev) => ({ ...prev, notes: next }))}
            />
          )}

          {/* Timestamps */}
          {!isNew && note && (
            <div className="text-sm text-muted-foreground text-center space-y-1">
              <p>{ui("Created:")} {note.createdAt.toLocaleString()}</p>
              <p>{ui("Last updated:")} {note.updatedAt.toLocaleString()}</p>
            </div>
          )}

          {!isLocked && (
            <NoteSignBar
              patientName={chartPatientName || null}
              blanks={signBlanks}
              wordCount={formData.notes.trim() ? formData.notes.trim().split(/\s+/).length : 0}
              onSign={openSignDialog}
              onSignNext={onNextReview ? () => { openSignDialog(); setAdvanceAfterSign(true); } : undefined}
              onGoToBlank={goToFirstBlank}
              onSave={() => void handleSave(true)}
            />
          )}
        </div>

        <SmartPhrasesDialog open={showPhrases} onOpenChange={setShowPhrases} onInsert={phraseKeys.insert} />
        <AlertDialog open={pendingTemplate !== null} onOpenChange={(open) => { if (!open) setPendingTemplate(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{ui("This note already has text")}</AlertDialogTitle>
              <AlertDialogDescription>{ui("Add the {template} template below what you wrote, or replace the note with it?", { template: pendingTemplate?.name ?? '' })}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="gap-2">
              <AlertDialogCancel>{ui("Cancel")}</AlertDialogCancel>
              <Button variant="outline" onClick={() => pendingTemplate && putTemplate(pendingTemplate.name, pendingTemplate.body, 'replace')}>{ui("Replace note")}</Button>
              <Button onClick={() => pendingTemplate && putTemplate(pendingTemplate.name, pendingTemplate.body, 'append')}>{ui("Add below")}</Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>

      {/* Tools that read the note, after it: opening a note shows the note. */}
      {!isNew && note?.id && (
        <div className="mx-auto max-w-4xl space-y-4 p-4 pt-0 md:p-6 md:pt-0">
          {/* Any other document the visit calls for, asked for in the clinician's
              own words. A draft on screen: it changes nothing in the note. */}
          {!isNew && note?.id && (
            <WriteFromVisitCard
              key={note.id}
              refreshKey={paperworkEpoch}
              patientId={note.patientId ?? null}
              noteId={note.id}
              note={formData.notes || note.notes || ''}
              transcript={formData.transcript || note.transcript || null}
              noteLanguage={note.noteLanguage ?? null}
              signed={isLocked}
              fileStem={`visit-document-${formatClinicTime(note.createdAt instanceof Date ? note.createdAt : new Date(note.createdAt), 'yyyy-MM-dd')}`}
            />
          )}

          {!isNew && note?.id && (
            <VisitCopilotPanel
              key={`copilot:${note.id}`}
              patientId={note.patientId ?? null}
              note={formData.notes || note.notes || ''}
              transcript={formData.transcript || note.transcript || null}
              signed={isLocked}
            />
          )}

          {/* A signed note or a draft: composeNotePdf watermarks a draft rather
              than refusing it, so there is no reason to hide the packet builder
              until signing — a clinician preparing a referral often wants exactly
              that, clearly marked. */}
          {!isNew && note?.id && (
            <div id="finish-visit-packet"><VisitPacketPanel
              noteId={note.id}
              // Signing and correcting both change what a packet holds; the panel
              // reads its sources again and sets aside a packet built before.
              refreshKey={`${note.signedAt ? new Date(note.signedAt).getTime() : 'draft'}:${noteAddenda.length}`}
            /></div>
          )}

          {!isNew&&note?.id&&note.patientId&&<>
            <ConsultationCalculators key={JSON.stringify([note.id,chartPatientId])} note={formData.notes}
              onInsert={!isLocked&&loadedNoteId===note.id&&chartPatientId===note.patientId&&saveState!=='saving'
                ? text=>setFormData(current=>current.notes.includes(text)?current:{...current,notes:[current.notes.trimEnd(),text].filter(Boolean).join('\n\n')})
                : null}/>
            <ResearchWorkbench scope={`${note.patientId}:${note.id}`} region={workspaceRegion.clinicalRegion ?? 'international'} province={workspaceRegion.province}/>
          </>}
        </div>
      )}
      </div>
    </div>
  );
}
