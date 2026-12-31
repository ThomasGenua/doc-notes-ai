import { EditorDirectionReview } from './MedicationDirectionReview';
import { LiveVisit } from './LiveVisit';
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Mic, MicOff, Wand2, FileText, AlertCircle, Copy, Check, Loader2, Sparkles, Radio, Save, Undo2, Users, AudioLines, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import { announcePlanRefused, newVisitRefusal } from "@/lib/planAccess";
import { usePreviousVisits } from "@/hooks/usePreviousVisits";
import { formatPreviousVisits } from "@/lib/previousVisits";
import { usePlanStatus } from "@/lib/planStatusStore";
import { useReloadBlocker } from '@/hooks/useReloadBlocker';
import { MicrophoneSetup } from '@/components/medical/MicrophoneSetup';
import { CaptureSourcePicker } from './CaptureSourcePicker';
import { ClinicReadinessCheck } from './ClinicReadinessCheck';
import {PhoneMicrophone} from './PhoneMicrophone';
import {DesktopFieldDictation} from './DesktopFieldDictation';
import {usePhoneMicrophone} from '@/hooks/usePhoneMicrophone';
import { callAudioAvailable, type CaptureMode } from '@/lib/captureSources';
import { DesktopRecoveryPanel } from './DesktopRecoveryPanel';
import { desktopBridge, DesktopRecoveryWriter } from '@/lib/desktop';
import { useDesktop } from '@/hooks/useDesktop';
import { useScribeWorkspace } from '@/hooks/useScribeWorkspace';
import type { ScribeCaptureMode, ScribeWorkspacePayload, VisitContextData } from '@/lib/scribeWorkspace';
import { VisitContextPane } from './VisitContextPane';
import {correctedTurns,MAX_SPEAKER_VERSIONS,sameSpeakerFork,type PreviousSpeakerDraft,type SpeakerFork} from '@/lib/speakerCorrection';
import {SpeakerCorrectionReview} from './SpeakerCorrectionReview';
import { VisitIntakeReview } from './VisitIntakeReview';
import type { IntakeSelection } from '@/lib/connectedWorkflows';
import type { GroundingCheckpoint } from '@/lib/groundingCheckpoint';
import { noteBlocks, preserveLockedSections } from '@/lib/noteRevision';
import { insertPhrase } from '@/lib/scribePhrases';
import { ScribePhrases } from './ScribePhrases';
import { ConsultationReferenceTools } from './ConsultationReferenceTools';
import {SelectionEvidence} from './SelectionEvidence';
import { ProblemVisitSetup } from './ProblemVisitSetup';
import { ProblemNoteEditor } from './ProblemNoteEditor';
import { problemVisitSections, validVisitProblems } from '@/lib/problemVisit';
import {
  canChangeDevice,
  canPause,
  canResume,
  describeInterruption,
  isActiveEncounter,
  patientLocked,
} from '@/lib/recordingState';
import { useLiveSoapDraft } from "@/hooks/useLiveSoapDraft";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { TranscriptTurns } from "./TranscriptTurns";
import { ScribeMoments } from './ScribeMoments';
import { reanchorMarkers, type VisitMarker } from '@/lib/visitMarkers';
import { NoteGroundingPanel } from "./NoteGroundingPanel";
import { ScribeSettings } from "./ScribeSettings";
import { MIXED_LANGUAGE } from '@/lib/languages';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useAiClinicalFunctions } from "@/hooks/useAiClinicalFunctions";
import { useWorkspaceRegion } from '@/hooks/useWorkspaceRegion';
import { usePracticeJurisdiction } from "@/hooks/usePracticeJurisdiction";
import { hasModule, practiceFeatures } from "@/lib/jurisdiction";
import { PersonalDictionary } from './PersonalDictionary';
import { ScribeTemplateEditor } from "./ScribeTemplateEditor";
import { ScribeConsent } from "./ScribeConsent";
import type { ConsentKind } from "@/lib/aiConsent";
import { NoteRefineDialog } from "./NoteRefineDialog";
import { useScribePreferences } from "@/hooks/useScribePreferences";
import { useNoteStylePreferences } from "@/hooks/useNoteStylePreferences";
import { NoteStyleSettings } from "./NoteStyleSettings";
import { applySectionOrder, noteStyleRequestFields } from "@/lib/noteStyle";
import { popUndo, pushUndo } from "@/lib/noteUndo";
import { emitPilotMetric, newMetricSession, type PilotErrorCode } from "@/lib/pilotMetrics";
import { formatClinicTime } from "@/lib/clinicTime";
import { formatChartContext } from "@/lib/chartContext";
import { fetchLinkableVisits, pickVisitToAutoLink, type LinkableVisit } from "@/lib/visitLink";
import { captureModeFor, visitModality } from "@/lib/virtualVisit";
import {
  closeRecording,
  fetchClaimedWithAudio,
  fetchOpenRecordings,
  flushSegment,
  openRecording,
  transcribeRecording,
  type RecordingHandle,
} from "@/lib/recordingStore";
import { pickRecoverable, type OpenRecording } from "@/lib/recordingRecovery";
import {
  consentCovers,
  describeIdentityViolation,
  identityViolation,
  isIdentityRefusal,
  type EncounterConsent,
} from "@/lib/encounterIdentity";
import { extractSoapNote, formatDuration, formatVisitContextForGrounding, gatewayErrorMessage, normalizeTurns, segmentsToAcousticTurns, turnsToJson, turnsToPrompt } from "@/lib/scribe";
import {
  BUILT_IN_SECTIONS, SOAP_SECTIONS, orderedSections, parseSections, sectionsToJson, splitByHeadings,
  textForRole,
  markEmptySections,
} from "@/lib/noteTemplate";
import { languageLabel } from "@/lib/languages";
import { cn } from "@/lib/utils";
import { toDbStatus } from "@/lib/noteStatus";
import { ReportProblemButton } from "./ReportProblemButton";
import type { NoteTemplate, Patient, TemplateSection, TranscriptTurn } from "@/types/medical";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface PatientContext {
  id?: string;
  name?: string;
  age?: number;
  allergies?: string[];
  medications?: string[];
  problems?: string[];
}

/** The clinician's standing choice about earlier visits as background. A preference, not patient data. */
const PREVIOUS_VISITS_PREFERENCE = 'gptdoc-scribe-previous-visits';

interface VoiceNoteGeneratorProps {
  patients?: Patient[];
  appointmentId?: string;
  /**
   * The patient the appointment belongs to, when the encounter came from the
   * schedule. Checked against the encounter's own patient before anything is
   * written.
   *
   * `Index.tsx` today builds both from the same `activeEncounter`, so through
   * that host the two agree by construction and this pre-check cannot fire.
   * That is not a reason to drop it: the check that catches a real
   * disagreement is the database trigger, this states the rule in the shape
   * the screen can act on, and a host that sources the visit's patient from
   * the visit — a refetched appointment, a second tab — gets it for free.
   */
  appointmentPatient?: string | null;
  /**
   * The type of the visit started from the schedule, when the screen that
   * started it knew it. A visit linked here carries its own.
   */
  appointmentType?: string | null;
  patientContext?: PatientContext;
  onNoteGenerated?: (note: string) => void;
  onAttached?: (noteId: string) => void | boolean | Promise<boolean | void>;
  onWorkspaceContext?: (ctx: {
    transcript: string;
    clinicalNote: string;
    patientId: string | null;
    patientName: string | null;
  }) => void;
  onRequestNewConsultation?: () => void;
  /** Opens a saved note, for a visit that was already attached. */
  onOpenNote?: (noteId: string) => void;
  /**
   * Releases the encounter this session was started for.
   *
   * `activeEncounter` in Index is only cleared when a note is approved, so a
   * clinician who attaches without signing and then opens the scribe for a
   * walk-in would arrive bound to the previous patient with no picker and no
   * way out. Before the binding existed the dropdown was that way out, and it
   * was also the bug. This is the deliberate version: offered only before
   * anything has been captured, because after that the transcript already
   * belongs to someone.
   */
  onReleaseEncounter?: () => void;
}

/**
 * Whether every stored segment of a recording is already in the transcript.
 * A recording with no recorded count predates the count and meant "all of it".
 */
function segmentsAllTranscribed(id: string, segments: number, counts: Record<string, number>): boolean {
  const transcribed = counts[id];
  return transcribed === undefined || segments <= transcribed;
}

/** mm:ss, for the two encounter clocks. */
function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function VoiceNoteGenerator({
  patients = [],
  appointmentId: scheduledAppointmentId,
  appointmentPatient,
  appointmentType: scheduledAppointmentType,
  patientContext,
  onNoteGenerated,
  onAttached,
  onOpenNote,
  onReleaseEncounter,
}: VoiceNoteGeneratorProps) {
  const { toast } = useToast();
  const { logAction } = useAuditLog();
  const { user } = useAuth();
  const [transcript, setTranscript] = useState("");
  const [markers,setMarkers] = useState<VisitMarker[]>([]);
  const transcriptEditor = useRef<HTMLTextAreaElement>(null);
  const previewSource = useRef<HTMLParagraphElement>(null);
  const retainedPlayer = useRef<HTMLAudioElement>(null);
  const [transcriptTab,setTranscriptTab] = useState('raw');
  const [intakeSelection, setIntakeSelection] = useState<IntakeSelection | null>(null);
  const [scribeStyleMode, setScribeStyleMode] = useState<ScribeCaptureMode>('ambient');
  const [visitContext, setVisitContext] = useState<VisitContextData>({ scratchpad: '', sources: [] });
  const [generatedNote, setGeneratedNote] = useState("");
  const [originalAiDraft, setOriginalAiDraft] = useState('');
  const [speakerFork,setSpeakerFork]=useState<SpeakerFork|null>(null);
  const [speakerManaged,setSpeakerManaged]=useState(false);
  const [previousSpeakerDrafts,setPreviousSpeakerDrafts]=useState<PreviousSpeakerDraft[]>([]);
  const [lockedSections, setLockedSections] = useState<string[]>([]);
  const [visitProblems, setVisitProblems] = useState<string[] | null>(null);
  const [reviewCheckpoint, setReviewCheckpoint] = useState<GroundingCheckpoint | null>(null);
  const [includedRecordingIds, setIncludedRecordingIds] = useState<string[]>([]);
  const [includedSegments, setIncludedSegments] = useState<Record<string, number>>({});
  const [restoredTemplate, setRestoredTemplate] = useState<{ sections: readonly TemplateSection[]; name: string | null } | null>(null);
  const noteEditorRef = useRef<HTMLTextAreaElement>(null);
  const noteCursorRef = useRef(0);
  const [isGenerating, setIsGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [ambientMode, setAmbientMode] = useState(false);
  /**
   * Billing codes are a clinical-decision function: the note screen shows its
   * coding widget only when this deployment turns those on, and so does this.
   * Ambient mode used to ask for codes on every stop regardless — sending the
   * finished note to the AI service, with a disclosure recorded against the
   * patient — and then read the answer under the wrong names (`icd10`/`cpt`
   * rather than the `icd10_codes`/`cpt_codes` the function returns), so in the
   * pilot nothing was ever shown for a disclosure made every time.
   */
  const aiClinicalFunctions = useAiClinicalFunctions();
  // Coding suggestions come back in the practice's code sets; CPT exists only
  // where the practice bills it.
  const workspaceRegion = useWorkspaceRegion();
  const { code: jurisdictionCode, jurisdiction, loading: jurisdictionLoading, failed: jurisdictionFailed } = usePracticeJurisdiction();
  const billsCpt = hasModule(jurisdictionCode, "cpt_procedure_coding");
  const [codes, setCodes] = useState<{ icd10: any[]; cpt: any[] } | null>(null);
  const [isCoding, setIsCoding] = useState(false);
  const [isAttaching, setIsAttaching] = useState(false);
  const attachingRef = useRef(false);
  const [attachedId, setAttachedId] = useState<string | null>(null);
  const [selectedPatientId, setSelectedPatientId] = useState("");
  /**
   * The browser's own speech service, for live words while recording.
   *
   * Off for every visit until the clinician turns it on: in Chrome and Edge it
   * sends the microphone to the browser vendor, which the AI consent recorded
   * for this platform does not cover. Reset with the visit, never remembered.
   */
  const [livePreview, setLivePreview] = useState(false);

  /**
   * The one patient this session belongs to.
   *
   * There used to be two answers and they were used in different places.
   * `patientContext` is the patient the encounter was started for on the daily
   * schedule; `selectedPatientId` was a dropdown that stayed live alongside it
   * and could be pointed anywhere. The note was stored against the dropdown,
   * while transcription, coding, refinement, the retained audio, the chart
   * context handed to the model and the grounding check all used the context.
   *
   * A clinician who started from the schedule and then touched that dropdown
   * filed a note to one chart that had been drafted from another patient's
   * allergies, medications and problems, under that other patient's AI
   * consent, still carrying the first patient's appointment. Nothing on the
   * screen said so.
   *
   * So there is one value, derived once, and everything downstream reads it.
   * When the encounter came from the schedule it is fixed: the way to correct
   * a wrong patient is to go back and start the right visit, not to redirect a
   * recording that is already running.
   */
  const boundPatient = patients.find((patient) => patient.id === selectedPatientId);
  const encounterPatientId = patientContext?.id ?? boundPatient?.id ?? null;
  const encounterPatientName =
    patientContext?.name ??
    (boundPatient ? `${boundPatient.firstName} ${boundPatient.lastName}` : null);
  /** True once the encounter is bound and cannot be pointed at someone else. */
  const patientIsFixed = Boolean(patientContext?.id);
  /**
   * The patient on the appointment being documented.
   *
   * Passed in rather than inferred, so that the encounter's patient and the
   * visit's patient stay two separate values here even where the host happens
   * to derive them from one. Inferring it would make the check unable to
   * disagree by construction rather than merely unlikely to.
   */
  const appointmentPatientId = appointmentPatient ?? null;

  /**
   * The visit a scribe session is for when it was not started from the schedule.
   *
   * A note written through the sidebar scribe used to carry no visit, so Finish
   * my day flagged it "Encounter link unresolved" beside a visit it said had no
   * note. When the chosen patient has exactly one visit under way today, that is
   * the visit — said on screen and undoable before anything is recorded. The
   * microphone waits for the answer: the visit is part of what a session is
   * scoped to, and it must not change under a recording.
   */
  const [visitLink, setVisitLink] = useState<{ forPatient: string; visit: LinkableVisit | null; declined: boolean } | null>(null);
  const [visitLinkChecking, setVisitLinkChecking] = useState(false);
  useEffect(() => {
    setVisitLink(null);
    if (scheduledAppointmentId || !user?.id || !encounterPatientId) { setVisitLinkChecking(false); return; }
    let cancelled = false;
    setVisitLinkChecking(true);
    void fetchLinkableVisits({ physicianId: user.id, patientId: encounterPatientId, when: new Date() })
      .then((visits) => { if (!cancelled) setVisitLink({ forPatient: encounterPatientId, visit: pickVisitToAutoLink(visits), declined: false }); })
      .catch(() => { if (!cancelled) setVisitLink({ forPatient: encounterPatientId, visit: null, declined: false }); })
      .finally(() => { if (!cancelled) setVisitLinkChecking(false); });
    return () => { cancelled = true; };
  }, [scheduledAppointmentId, user?.id, encounterPatientId]);
  const autoVisit = visitLink && visitLink.forPatient === encounterPatientId && !visitLink.declined ? visitLink.visit : null;
  /** The visit every part of the session is scoped to: the scheduled one, else the one linked here. */
  const appointmentId: string | undefined = scheduledAppointmentId ?? autoVisit?.id;
  /** Video, phone, or neither: the kind of visit being documented. */
  const visitKind = visitModality(scheduledAppointmentId ? scheduledAppointmentType : autoVisit?.appointmentType);
  useEffect(() => { setIntakeSelection(null); }, [encounterPatientId, appointmentId]);

  /**
   * The durable copy of what is being captured.
   *
   * Audio used to live only in two refs inside the dictation hook until the
   * note was attached, so a closed tab, a crash or a stray navigation lost the
   * encounter outright — and it is the one artefact that cannot be produced
   * again, because the patient has gone home.
   */
  const recordingRef = useRef<RecordingHandle | null>(null);
  /** A recording from a previous session that was never closed. */
  const [recoverable, setRecoverable] = useState<OpenRecording | null>(null);
  /**
   * Recordings this session has already dealt with.
   *
   * Closing one is a write, and the lookup that offers them is a read. Between
   * the two, a refetch can still see the old status and put the prompt back —
   * asking a clinician a second time about a recording they just discarded,
   * with a button that would file it into the note they are writing.
   */
  const settledRecordingsRef = useRef<Set<string>>(new Set());
  const [recovering, setRecovering] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  // Recovery only puts text in memory. Keep its durable sources open until a
  // note insert has actually succeeded, including if this tab is closed.
  const recoveredSourcesRef = useRef(new Map<string, OpenRecording>());
  const [hasRecoveredSources, setHasRecoveredSources] = useState(false);
  const [recoveryRefresh, setRecoveryRefresh] = useState(0);
  const recoveryOperationRef = useRef<symbol | null>(null);
  const recoveryIdentity = JSON.stringify([user?.id, encounterPatientId, appointmentId]);
  const recoveryIdentityRef = useRef(recoveryIdentity);
  recoveryIdentityRef.current = recoveryIdentity;
  useEffect(() => {
    recoveryOperationRef.current = null;
    setLivePreview(false);
    // Which recordings are in the text belongs to one encounter.
    setIncludedRecordingIds([]);
    setIncludedSegments({});
    setRecovering(false);
    setDiscarding(false);
    setRecoverable(null);
    // Only suppress recovered sources while their text is held by this
    // encounter. Unlike a discarded source, they are still open on the server.
    for (const id of recoveredSourcesRef.current.keys()) settledRecordingsRef.current.delete(id);
    recoveredSourcesRef.current.clear();
    setHasRecoveredSources(false);
    return () => { recoveryOperationRef.current = null; };
  }, [recoveryIdentity]);
  const [turns, setTurns] = useState<TranscriptTurn[]>([]);
  const [isDiarizing, setIsDiarizing] = useState(false);
  /** True while the visible note came from a mid-encounter draft rather than a final pass. */
  const [isDraft, setIsDraft] = useState(false);
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  /**
   * True when the model returned a note that carries none of the headings it
   * was asked for. The text is still shown — it is what the model wrote about
   * this encounter — but it is not split into sections, because presenting a
   * set of tidy empty headings would read as a note that had been written and
   * found nothing to say.
   */
  const [structureIgnored, setStructureIgnored] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  const [shortcutRecording,setShortcutRecording]=useState(false);
  const [fieldBusy,setFieldBusy]=useState(false);
  /**
   * Previous versions of the note, most recent last.
   *
   * NoteDetailView could already take back an applied revision and the
   * scribe could not, so the same action was reversible in one screen and
   * final in the other. In component state only: this is unsaved text a
   * clinician is still editing, and persisting it would put note text
   * somewhere new for the sake of a button.
   */
  const [noteHistory, setNoteHistory] = useState<string[]>([]);
  /**
   * Consent, and who gave it.
   *
   * This was a boolean, and a boolean cannot express the thing that matters:
   * consent is obtained from a person, for a recording of that person, and it
   * is written to their chart. Choosing Ada, ticking consent, then moving the
   * picker to Ben before recording left the box ticked — so Ben's encounter
   * proceeded under a consent Ben never gave, while Ada's chart held the
   * record of giving it.
   *
   * Holding the patient alongside it makes coverage derived rather than reset
   * by an event. A reset has to be wired to every path that can change the
   * patient — the picker, releasing a bound encounter, a chart archived
   * underneath the session — and the one that gets forgotten fails silently,
   * in the direction of proceeding.
   */
  const [consent, setConsent] = useState<EncounterConsent | null>(null);
  /**
   * A refusal that stays on the screen.
   *
   * An identity mismatch is not a failure that a retry can fix — the visit and
   * the note name different people — so it is not a toast that disappears
   * while the clinician is still deciding what to do about it.
   */
  const [identityError, setIdentityError] = useState<string | null>(null);
  const aiConsentKindRef = useRef<ConsentKind>('cross-border');
  const wasListeningRef = useRef(false);
  const pendingAmbientRef = useRef(false);

  /**
   * One id per scribe session, created lazily at the first recording and kept
   * through draft and attach, so documentation time per encounter can be
   * computed from the events' own timestamps. Cleared on Clear, because that
   * is the clinician saying "next encounter".
   */
  const metricSessionRef = useRef<string | null>(null);
  const metricSession = () => (metricSessionRef.current ??= newMetricSession());

  const { preferences, update: updatePreferences } = useScribePreferences();
  const ui = useUiTranslation();
  const mixedNeedsNoteLanguage = preferences.encounterLanguage === MIXED_LANGUAGE && !preferences.noteLanguage;
  const { save: saveNoteStyle, loading: styleLoading, error: styleError, ...noteStyle } =
    useNoteStylePreferences();
  // Destructured so the generation callback depends on two strings rather than
  // on an object that is rebuilt every render — which would re-create the
  // callback on every keystroke of the transcript.
  const { length: noteStyleLength, format: noteStyleFormat } = noteStyle;

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === preferences.templateId) ?? null,
    [templates, preferences.templateId],
  );

  /**
   * The shape asked for and parsed against.
   *
   * Three inputs, in order of authority: a selected template defines its own
   * sections; without one, the clinician's chosen organisation picks a built-in
   * shape; and their stored heading order is applied to whichever won. Order is
   * applied last because it is the only one of the three that survives a
   * template change — see `applySectionOrder`.
   */
  const baseSections: readonly TemplateSection[] = useMemo(
    () =>
      visitProblems?.length && validVisitProblems(visitProblems) ? problemVisitSections(visitProblems) : restoredTemplate ? restoredTemplate.sections : activeTemplate?.sections?.length
        ? activeTemplate.sections
        : (BUILT_IN_SECTIONS[noteStyle.organization] ?? SOAP_SECTIONS),
    [activeTemplate, noteStyle.organization, restoredTemplate, visitProblems],
  );

  const activeSections: readonly TemplateSection[] = useMemo(
    () => restoredTemplate || visitProblems !== null ? baseSections : applySectionOrder(baseSections, noteStyle.sectionOrder),
    [baseSections, noteStyle.sectionOrder, restoredTemplate, visitProblems],
  );
  const problemAgendaInvalid = visitProblems !== null && !validVisitProblems(visitProblems);

  const workspacePayload = useMemo<ScribeWorkspacePayload>(() => ({ transcript, note: generatedNote, aiDraft: originalAiDraft, turns,
    preferences, sections: activeSections, problemVisit: visitProblems, templateName: visitProblems !== null ? 'Per-problem visit' : restoredTemplate?.name ?? activeTemplate?.name ?? null,
    isDraft, lockedSections, includedRecordingIds, includedSegments, review: reviewCheckpoint, intakeSelection,
    ...(scribeStyleMode !== 'ambient' ? { captureMode: scribeStyleMode } : {}),
    ...(visitContext.scratchpad.trim() || visitContext.sources.length ? { visitContext } : {}),
    ...(markers.length ? {markers}:{}),
    ...(speakerManaged?{speakerFork}:{}),...(previousSpeakerDrafts.length?{previousSpeakerDrafts}:{}) }),
  [markers, transcript, generatedNote, originalAiDraft, turns, preferences, activeSections, restoredTemplate, activeTemplate, isDraft, lockedSections, includedRecordingIds, includedSegments, reviewCheckpoint, visitProblems, intakeSelection, scribeStyleMode, visitContext, speakerFork, speakerManaged, previousSpeakerDrafts]);
  const workspace = useScribeWorkspace(encounterPatientId, appointmentId, user?.id ?? null, workspacePayload, value => {
    setMarkers(value.markers??[]); setTranscriptTab('raw');
    setTranscript(value.transcript); setGeneratedNote(value.note); setOriginalAiDraft(value.aiDraft); setTurns(value.turns);
    setIntakeSelection(value.intakeSelection ?? null);
    setScribeStyleMode(value.captureMode ?? 'ambient');
    setVisitContext(value.visitContext ?? { scratchpad: '', sources: [] });
    setSpeakerFork(value.speakerFork??null);setSpeakerManaged(value.speakerFork!==undefined||!!value.previousSpeakerDrafts?.length);setPreviousSpeakerDrafts(value.previousSpeakerDrafts??[]);
    updatePreferences(value.preferences); setRestoredTemplate({ sections: value.sections, name: value.templateName });
    setVisitProblems(value.problemVisit ?? null);
    setIsDraft(value.isDraft); setLockedSections(value.lockedSections); setIncludedRecordingIds(value.includedRecordingIds);
    setIncludedSegments(value.includedSegments ?? {});
    setReviewCheckpoint(value.review);
    setNoteHistory([]); setCodes(null); setAttachedId(null); setConsent(null);
    setStructureIgnored(Object.keys(splitByHeadings(value.note, value.sections.map(s => s.heading)).sections).length === 0);
    // Not marked settled here: only the segments counted in `includedSegments`
    // are known to be in the text, and the lookup below decides per recording
    // whether anything after them is still waiting to be transcribed.
    setRecoveryRefresh(previous => previous + 1);
  });

  // Keyed on the id, not the user object. A provider that returns a fresh
  // object each render — which is easy to write and hard to notice — would
  // otherwise re-run this on every render, and each run sets a new array, which
  // causes the next render. That is an infinite fetch loop against the
  // database, not merely a wasted effect.
  const { requiresVisitRecordingConsent, usesSignedCodingReview } = practiceFeatures(jurisdictionCode);
  const recordingVisitId = requiresVisitRecordingConsent ? workspace.captureId ?? undefined : undefined;
  const visitReady = !jurisdictionLoading && !jurisdictionFailed && (!requiresVisitRecordingConsent || Boolean(recordingVisitId));
  const aiConsented = visitReady && consentCovers(consent, encounterPatientId) &&
    (!requiresVisitRecordingConsent || consent?.recordingVisitId === recordingVisitId);
  const physicianId = user?.id ?? null;

  /**
   * Extracted from the mount effect so the template editor can refresh the
   * list after a change. Without this a clinician creates a template and it is
   * absent from the picker until they reload — which reads as the save having
   * failed.
   */
  const reloadTemplates = useCallback(async () => {
    if (!physicianId) return;
    const { data, error } = await supabase
      .from("note_templates")
      .select("id, name, template_type, is_default, sections")
      .eq("physician_id", physicianId)
      // An archived template is one the clinician retired. Offering it as a
      // choice would make archiving cosmetic.
      .is("archived_at", null);
    if (error || !data) return;
    setTemplates(
      data.map((t: any) => ({
        id: t.id,
        name: t.name,
        templateType: t.template_type,
        isDefault: t.is_default,
        sections: parseSections(t.sections) ?? undefined,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    );
  }, [physicianId]);

  useEffect(() => {
    void reloadTemplates();
  }, [reloadTemplates]);

  /**
   * Writes one segment of the encounter somewhere it will survive this tab.
   *
   * The recording row is opened on the first segment rather than when the
   * microphone does, so a tap of Record that captures nothing leaves no row
   * behind to prompt about later.
   */
  const desktop = useDesktop();
  const localWriter = useRef<DesktopRecoveryWriter | null>(null);
  const [localRecoveryRefresh, setLocalRecoveryRefresh] = useState(0);
  const [localRecoveryBusy, setLocalRecoveryBusy] = useState(false);
  const handleFlushSegment = useCallback(
    async (chunks: Int16Array[], durationSeconds: number): Promise<boolean> => {
      if (!user || !encounterPatientId || recoveryIdentityRef.current !== recoveryIdentity) return false;
      const bridge = desktopBridge();
      if (bridge) {
        // Native capture has a distinct, encrypted recovery queue. Never claim
        // a local acknowledgement is a server upload or silently mix the two.
        if (!desktop.ready || !workspace.captureId) return false;
        if (!localWriter.current || localWriter.current.patientId !== encounterPatientId || localWriter.current.ownerId !== user.id || localWriter.current.visitId !== workspace.captureId || localWriter.current.appointmentId !== (appointmentId ?? null)) {
          localWriter.current = new DesktopRecoveryWriter(user.id, encounterPatientId, bridge, workspace.captureId, appointmentId ?? null);
        }
        try { await localWriter.current.write(chunks); setLocalRecoveryRefresh(n => n + 1); return true; }
        catch { return false; }
      }
      let handle = recordingRef.current;
      if (!handle) {
        const opened = await openRecording({
          physicianId: user.id,
          patientId: encounterPatientId,
          appointmentId: appointmentId ?? null,
        });
        if (opened.error || !opened.data || recoveryIdentityRef.current !== recoveryIdentity) return false;
        handle = opened.data;
        recordingRef.current = handle;
      }
      // The flush queue has at most one reserved, unconfirmed batch. Coverage
      // of completed transcript text must not depend on its PUT acknowledgement.
      handle = { ...handle, pendingSegment: true };
      recordingRef.current = handle;
      const flushed = await flushSegment({
        recordingId: handle.id,
        chunks,
        priorKeys: handle.segmentKeys,
        durationSeconds: handle.durationSeconds + durationSeconds,
      });
      if (flushed.error || !flushed.data || recoveryIdentityRef.current !== recoveryIdentity) return false;
      const next: RecordingHandle = {
        id: handle.id,
        segmentKeys: flushed.data.keys,
        durationSeconds: handle.durationSeconds + durationSeconds,
        pendingSegment: false,
      };
      recordingRef.current = next;
      return true;
    },
    [appointmentId, encounterPatientId, user, desktop.ready, workspace.captureId, recoveryIdentity],
  );

  /**
   * The microphone the clinician chose for this workstation.
   *
   * Held here rather than inside the hook so the picker and the recorder agree
   * on one value: the screen names the device the encounter is actually opened
   * with, which is the whole point of letting it be chosen.
   */
  const [microphoneId, setMicrophoneId] = useState<string | null>(null);
  // The patient's last signed visits, offered as background for this note.
  // The choice is the clinician's and is kept for the next visit: it says
  // nothing about any patient.
  const previous = usePreviousVisits(encounterPatientId);
  const [usePrevious, setUsePrevious] = useState(() => {
    try { return window.localStorage.getItem(PREVIOUS_VISITS_PREFERENCE) !== 'off'; } catch { return true; }
  });
  const previousVisits = useMemo(() => (usePrevious ? previous.visits : []), [usePrevious, previous.visits]);
  // What the account's plan would refuse a new recording for, if anything.
  // Null while the plan is not known: the server decides, not a guess here.
  const planRefusal = newVisitRefusal(usePlanStatus().status);
  const [captureMode, setCaptureMode] = useState<CaptureMode>(() => captureModeFor(visitKind, callAudioAvailable()));
  const [callConsent, setCallConsent] = useState(false);
  const phone=usePhoneMicrophone(encounterPatientId,workspace.captureId,user?.id??null);
  useEffect(() => { setCallConsent(false); }, [encounterPatientId]);

  const {
    sourceLevels,
    isListening,
    transcript: liveTranscript,
    interimTranscript,
    previewTranscript,
    isSupported,
    isTranscribing,
    mode,
    browserSupported,
    audio,
    audioTooLarge,
    canRetryTranscription,
    retryTranscription,
    maxRetainedMinutes,
    flushFailed,
    isSavingRecovery,
    retryRecoverySave,
    clearRecoveryAudio,
    error: dictationError,
    toggleListening,
    stopListening,
    clearTranscript,
    clearAudio,
    discardFailedRecording,
    recordingState,
    isRecording,
    interruption,
    lowInput,
    capturedSeconds,
    currentCaptureId,
    elapsedSeconds,
    previewUnavailableForDevice,
    pauseListening,
    resumeListening,
  } = useVoiceDictation({
    remoteMicrophone:phone.selected?phone.acquire:undefined,
    captureMode,
    retainAudio: true,
    patientId: encounterPatientId,
    onFlushSegment: handleFlushSegment,
    language: preferences.encounterLanguage,
    aiConsent: aiConsented,
    deviceId: microphoneId,
    onAcousticSegments: useCallback((segments: Array<{ start: number; end: number; text: string; speakerId?: string }>) => {
      const nextTurns = segmentsToAcousticTurns(segments);
      if (nextTurns.length > 0) setTurns((prev) => [...prev, ...nextTurns]);
    }, []),
    browserPreview: livePreview&&!phone.selected,
    onLifecycle: (event, reason) => {
      emitPilotMetric(user?.id, event, {
        sessionId: metricSession(),
        errorCode:
          event === 'recording_failed'
            ? ((reason ?? 'other') as PilotErrorCode)
            : event === 'transcription_failed'
              ? 'transcription_failed'
              : null,
      });
    },
  });
  // Keep provisional speech out of the saved transcript and all generation inputs.
  const provisional = isListening ? (previewTranscript ?? '') + (interimTranscript ?? '') : '';
  useEffect(() => {
    if (workspace.status === 'conflict' && isRecording) pauseListening();
  }, [workspace.status, isRecording, pauseListening]);
  useEffect(() => {
    if (!desktop.available) return;
    const locked = () => pauseListening();
    window.addEventListener('gptdoc:desktop-lock', locked);
    void desktopBridge()?.recordingState(isRecording).catch(() => { if (isRecording) pauseListening(); });
    return () => window.removeEventListener('gptdoc:desktop-lock', locked);
  }, [desktop.available, isRecording, pauseListening]);
  useEffect(() => () => { void desktopBridge()?.recordingState(false).catch(() => undefined); }, []);

  /**
   * Splits the note on the headings that were actually asked for.
   *
   * This used to be a fixed SUBJECTIVE/OBJECTIVE/ASSESSMENT/PLAN regex, which
   * is why a template could never change the shape of anything: whatever the
   * model produced, only those four names were looked for.
   */
  const split = useMemo(
    () => splitByHeadings(generatedNote, activeSections.map((s) => s.heading)),
    [generatedNote, activeSections],
  );

  // Object URL for the retained recording, revoked when it is replaced so a
  // long clinic session does not leak a blob per encounter.
  const audioUrl = useMemo(() => (audio ? URL.createObjectURL(audio.blob) : null), [audio]);

  /**
   * Whether anything has been captured for this encounter yet.
   *
   * Before the first word there is nothing to misattribute and the patient can
   * still be corrected freely. After it, the transcript and the retained audio
   * belong to whoever was in the room, and repointing the session would file
   * their words to someone else's chart.
   */
  const sessionStarted = Boolean(markers.length || patientLocked(recordingState) || transcript.trim() || generatedNote || audio || flushFailed || isSavingRecovery || recovering || discarding || isAttaching);
  useReloadBlocker(() => isGenerating || isDiarizing || isTranscribing || isSavingRecovery || recovering || discarding || isAttaching || localRecoveryBusy);
  /**
   * The audio source follows the kind of visit until anything is captured: a
   * linked video visit listens to the call from the start. Once a session is
   * under way the source is whatever the clinician recorded with.
   */
  const presetFor = useRef(visitKind);
  useEffect(() => {
    if (presetFor.current === visitKind) return;
    presetFor.current = visitKind;
    if (sessionStarted) return;
    setCaptureMode(captureModeFor(visitKind, callAudioAvailable()));
    setCallConsent(false);
  }, [visitKind, sessionStarted]);
  useEffect(() => {
    if (!audioUrl) return;
    return () => URL.revokeObjectURL(audioUrl);
  }, [audioUrl]);

  /**
   * Uploads the recording so the note can be checked against what was said.
   *
   * A failed upload does not fail the attach: the transcript and the note are
   * the clinical record, and losing the audio is a degradation rather than a
   * reason to discard a completed note. The caller is told either way.
   */
  const uploadAudio = useCallback(async (): Promise<{ path: string; seconds: number } | null> => {
    if (!audio || !user) return null;
    const path = `${user.id}/encounter-audio/${crypto.randomUUID()}.wav`;
    const { data, error } = await supabase.storage
      .from("patient-documents")
      .upload(path, audio.blob, { contentType: "audio/wav" });
    if (error) {
      console.error("audio upload failed", error);
      return null;
    }
    // The standalone API server mints its own key and returns it; the path we
    // asked for is not necessarily the one the object landed at.
    return { path: data?.path ?? path, seconds: Math.round(audio.durationSeconds) };
  }, [audio, user]);

  /**
   * Looks for an encounter that was being recorded when something ended the
   * session. Read-only: nothing is transcribed or discarded until the
   * clinician says which.
   */
  useEffect(() => {
    if (!user || !encounterPatientId) return;
    let cancelled = false;
    void (async () => {
      const { data, error } = await fetchOpenRecordings(user.id);
      if (cancelled || error || !data) return;
      for (const source of data) {
        // Held for cleanup only when every segment is in the transcript. A
        // later capture appends to the same recording, so a row taken over from
        // another device can hold audio that was flushed and never transcribed;
        // that part stays open and is offered for recovery instead.
        if (source.patient_id === encounterPatientId && includedRecordingIds.includes(source.id) &&
          segmentsAllTranscribed(source.id, source.segment_keys.length, includedSegments)) {
          recoveredSourcesRef.current.set(source.id, source);
        }
      }
      setHasRecoveredSources(recoveredSourcesRef.current.size > 0);
      // Not the recording this session is writing to (the recorder already holds
      // its own retry), and not one whose text is already in the transcript.
      const next = pickRecoverable(
        data.filter(row => row.id !== recordingRef.current?.id && !recoveredSourcesRef.current.has(row.id)),
        encounterPatientId,
      );
      setRecoverable(next && settledRecordingsRef.current.has(next.id) ? null : next);
    })();
    return () => { cancelled = true; };
  }, [encounterPatientId, user, recoveryRefresh, includedRecordingIds, includedSegments]);

  // Claimed recordings that still hold audio: an attach claims them in the same
  // transaction as the note, so a lost acknowledgement or a tab closed during
  // cleanup leaves the objects behind with nothing else looking for them.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      const { data } = await fetchClaimedWithAudio(user.id);
      for (const row of data ?? []) {
        if (cancelled) return;
        // Never one this session is still working through.
        if (recoveredSourcesRef.current.has(row.id) || recordingRef.current?.id === row.id) continue;
        await closeRecording({ recordingId: row.id, status: 'claimed', segmentKeys: row.segment_keys });
      }
    })().catch(() => undefined);
    return () => { cancelled = true; };
  }, [user]);

  const handleRecover = async () => {
    if (!recoverable || recoverable.patient_id !== encounterPatientId || !aiConsented ||
      recoveryOperationRef.current || attachingRef.current || isActiveEncounter(recordingState)) return;
    const source = recoverable;
    const identity = recoveryIdentity;
    const operation = Symbol('recover');
    recoveryOperationRef.current = operation;
    setRecovering(true);
    try {
      // A recording taken over part-way through has its first segments in the
      // text already; only what came after them is transcribed again.
      const done = includedRecordingIds.includes(source.id) ? Math.min(includedSegments[source.id] ?? 0, source.segment_keys.length) : 0;
      const { data, error, skipped } = await transcribeRecording({
        recordingId: source.id,
        segmentKeys: source.segment_keys,
        startIndex: done,
        patientId: encounterPatientId,
        language: preferences.encounterLanguage,
      });
      // A late response must never put one encounter's speech in another's
      // text box, or mutate an unmounted/newly cleared session.
      if (recoveryOperationRef.current !== operation || recoveryIdentityRef.current !== identity) return;
      if (error || !data?.trim()) {
        toast({
          title: ui("Could not recover the recording"),
          description: ui("Recovery could not be verified. No partial transcript was used. Keep any original recording and retry."),
          variant: "destructive",
        });
        return;
      }
      recoveredSourcesRef.current.set(source.id, source);
      setIncludedRecordingIds(previous => [...new Set([...previous, source.id])]);
      setIncludedSegments(previous => ({ ...previous, [source.id]: source.segment_keys.length }));
      setHasRecoveredSources(true);
      setTranscript((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${data}` : data));
      settledRecordingsRef.current.add(source.id);
      setRecoverable(null);
      // A quiet part is not a failure, but it is named: the transcript has
      // nothing from it, and nobody should have to assume that was deliberate.
      toast({
        title: ui("Recording recovered"),
        description: skipped.length
          ? ui("The transcript is in the box below. Part {parts} had no speech and was left out.", { parts: skipped.map(part => part + done).join(", ") })
          : ui("The transcript is in the box below."),
      });
    } catch {
      if (recoveryOperationRef.current === operation && recoveryIdentityRef.current === identity) {
        toast({ title: ui("Could not recover the recording"),
          description: ui("Recovery could not be verified. No partial transcript was used. Keep any original recording and retry."), variant: "destructive" });
      }
    } finally {
      if (recoveryOperationRef.current === operation) {
        recoveryOperationRef.current = null;
        setRecovering(false);
      }
    }
  };

  const handleDiscardRecoverable = async () => {
    if (!recoverable || recoverable.patient_id !== encounterPatientId || recoveryOperationRef.current || attachingRef.current) return;
    const source = recoverable;
    const identity = recoveryIdentity;
    const operation = Symbol('discard');
    recoveryOperationRef.current = operation;
    setDiscarding(true);
    try {
      const { error } = await closeRecording({
        recordingId: source.id, status: 'discarded', segmentKeys: source.segment_keys,
      });
      if (error) throw error;
      if (recoveryOperationRef.current !== operation || recoveryIdentityRef.current !== identity) return;
      settledRecordingsRef.current.add(source.id);
      setRecoverable(null);
    } catch {
      if (recoveryOperationRef.current === operation && recoveryIdentityRef.current === identity) {
        toast({ title: ui("Could not discard the recording"), variant: "destructive" });
      }
    } finally {
      if (recoveryOperationRef.current === operation) {
        recoveryOperationRef.current = null;
        setDiscarding(false);
      }
    }
  };

  const handleRetryRecoverySave = async () => {
    if (recoveryOperationRef.current || attachingRef.current || attachedId || isActiveEncounter(recordingState)) return;
    const operation = Symbol('retry-save');
    recoveryOperationRef.current = operation;
    try { await retryRecoverySave(); }
    finally {
      if (recoveryOperationRef.current === operation) recoveryOperationRef.current = null;
    }
  };

  /**
   * Moving this session off the patient it was started for.
   *
   * Three things have to happen together, and doing any one of them alone
   * leaves the encounter half-reassigned:
   *
   *   the audio captured so far is abandoned, because it is that patient's
   *   voice and must not follow the session to anyone else;
   *   consent is withdrawn, which happens on its own — it names a patient, so
   *   changing the patient stops it covering them;
   *   and it is written to the audit log, because a clinician deliberately
   *   moving an encounter between charts is exactly the event a reviewer
   *   needs to be able to find afterwards.
   */
  const handleReleaseEncounter = async () => {
    const open = recordingRef.current;
    if (open) {
      const closed = await closeRecording({
        recordingId: open.id,
        status: 'discarded',
        segmentKeys: open.segmentKeys,
      });
      if (closed.error) {
        // Refused rather than released. Going ahead would leave that patient's
        // audio in storage with the session already pointed elsewhere.
        toast({
          title: ui("Could not release this encounter"),
          description: ui('The recording could not be discarded: {reason}', { reason: closed.error.message }),
          variant: "destructive",
        });
        return;
      }
      recordingRef.current = null;
    }
    discardFailedRecording();
    clearAudio();
    setIdentityError(null);
    await logAction({
      action: 'update',
      tableName: 'encounter_recordings',
      recordId: open?.id ?? 'none',
      patientId: encounterPatientId ?? undefined,
      patientName: encounterPatientName ?? undefined,
      newValues: { released: true, reason: 'clinician said this is a different patient' },
    });
    onReleaseEncounter?.();
  };

  /**
   * The recordings an attach may close, and so delete the audio of.
   *
   * Only those whose every segment is in the transcript. A capture that failed
   * to transcribe, or a later one flushed to the same recording and never
   * transcribed, leaves audio nobody has read; closing it would delete the only
   * copy of part of the consultation. Those stay open and stay recoverable.
   */
  const attachedRecordingSources = (sourcePatientId: string | null) => {
    const open = recordingRef.current;
    const sources = [...recoveredSourcesRef.current.values()]
      // The live handle is the fresher description of its own recording.
      .filter(source => source.patient_id === sourcePatientId && source.id !== open?.id)
      .map(source => ({ id: source.id, segmentKeys: source.segment_keys }));
    if (open && open.segmentKeys.length <= (includedSegments[open.id] ?? 0)) sources.push(open);
    return sources;
  };
  /** Whether audio is being kept because it was never transcribed. */
  const untranscribedAudioKept = () => {
    const open = recordingRef.current;
    return Boolean(open && open.segmentKeys.length > (includedSegments[open.id] ?? 0));
  };

  const cleanupAttachedRecordings = async (sources: { id: string; segmentKeys: string[] }[]) => {
    clearRecoveryAudio();
    let cleanupFailed = false;
    for (const source of sources) {
      try {
        const closed = await closeRecording({ recordingId: source.id, status: 'claimed', segmentKeys: source.segmentKeys });
        if (closed.error) { cleanupFailed = true; continue; }
        recoveredSourcesRef.current.delete(source.id);
        if (recordingRef.current?.id === source.id) recordingRef.current = null;
      } catch { cleanupFailed = true; }
    }
    setHasRecoveredSources(recoveredSourcesRef.current.size > 0);
    return cleanupFailed;
  };

  const handleRetryWorkspaceClose = async () => {
    if (!workspace.pendingClose || attachingRef.current) return;
    const sources = attachedRecordingSources(encounterPatientId);
    attachingRef.current = true; setIsAttaching(true);
    try {
      const completed = await workspace.close(workspace.pendingClose);
      if (completed?.note_id) {
        setAttachedId(completed.note_id);
        const cleanupFailed = await cleanupAttachedRecordings(sources);
        toast({ title: ui('Attached to encounter'), ...(cleanupFailed ? {
          description: ui('The note is saved, but recording cleanup is incomplete. Recovery entries may still be listed. Do not attach again.'),
          variant: 'destructive' as const,
        } : {}) });
        onAttached?.(completed.note_id);
      }
    } catch (error) {
      toast({ title: ui('Save not confirmed'), description: error instanceof Error ? error.message : '', variant: 'destructive' });
    } finally { attachingRef.current = false; setIsAttaching(false); }
  };

  const handleAttach = async () => {
    if (speakerFork || !user || !generatedNote || attachingRef.current || attachedId || recoveryOperationRef.current ||
      isActiveEncounter(recordingState) || isTranscribing || isSavingRecovery) return;
    const patientId = encounterPatientId;
    const patientName = encounterPatientName;
    if (markers.some(m=>!m.reviewed) && !window.confirm(ui('Attaching closes your bookmarks. Continue with unreviewed items?'))) return;
    // Checked before anything is written, and again by the database after.
    // This one gives the clinician a reason; the trigger is what makes the
    // rule true when the application is not the thing writing.
    const violation = identityViolation({
      encounterPatientId: patientId,
      appointmentPatientId: appointmentPatientId ?? null,
    });
    if (violation || !patientName) {
      setIdentityError(violation ? describeIdentityViolation(violation) : null);
      if (!violation) {
        toast({
          title: ui("Select a patient"),
          description: ui("A note has to be attached to a named patient on the chart."),
          variant: "destructive",
        });
      }
      return;
    }
    setIdentityError(null);
    attachingRef.current = true;
    setIsAttaching(true);
    try {
      await workspace.save();
      // Only sections the template tagged with a role feed the structured
      // fields. An untagged section is kept in full but claims nothing —
      // guessing that "Impression" means assessment is how the wrong text ends
      // up on a claim.
      const subjective = textForRole(activeSections, split, "subjective");
      const assessment = textForRole(activeSections, split, "assessment");
      const plan = textForRole(activeSections, split, "plan");
      const icdSummary = codes?.icd10?.length
        ? `\n\nICD-10: ${codes.icd10.map((c: any) => `${c.code} ${c.description}`).join("; ")}`
        : "";
      const cptSummary = codes?.cpt?.length
        ? `\nCPT: ${codes.cpt.map((c: any) => `${c.code} ${c.description}`).join("; ")}`
        : "";

      const uploaded = await uploadAudio();

      // Snapshot the sources, but do not delete anything before the note is
      // durably saved. Upload success alone is not a saved clinical record.
      const sources = attachedRecordingSources(patientId);

      const completed = await workspace.close('attach', {
        physician_id: user.id,
        patient_id: patientId,
        appointment_id: appointmentId ?? null,
        patient_name: patientName,
        status: toDbStatus("pending_review"),
        chief_complaint: subjective.split("\n")[0]?.slice(0, 200) ?? null,
        notes: generatedNote,
        diagnosis: (assessment + icdSummary + cptSummary).trim() || null,
        treatment_plan: plan || null,
        // Retained so the note can be reviewed, re-generated, or corrected
        // against its source instead of being taken on trust.
        transcript: transcript.trim() || null,
        transcript_turns: turns.length ? turnsToJson(turns) : null,
        audio_path: uploaded?.path ?? null,
        audio_duration_seconds: uploaded?.seconds ?? null,
        // Null when the model ignored the structure: storing headings with no
        // text under them would record a set of empty sections as though the
        // note had been written that way. The full text is in `notes` either
        // way, so nothing is lost.
        sections: structureIgnored ? null : sectionsToJson(orderedSections(activeSections, split, true)),
        template_name: visitProblems !== null ? 'Per-problem visit' : restoredTemplate?.name ?? activeTemplate?.name ?? null,
        // Stored on the note, not only as a preference: a reader who cannot
        // tell which language the encounter was held in cannot judge the note
        // against its transcript.
        encounter_language: preferences.encounterLanguage,
        note_language: preferences.noteLanguage,
        // The model's output exactly as attached, before any human edit.
        // Preserved for accountability — "what did the AI write and what did
        // the clinician change" — and it is what the acceptance ratio diffs
        // against at approval, so the metric event can carry only a number.
        ai_draft: originalAiDraft,
      });
      if (!completed?.note_id) throw new Error('The note save was not confirmed.');
      const data = { id: completed.note_id };
      setAttachedId(data.id);
      // A completed clinical record ends this in-memory retry session. A
      // subsequent recovery retry must not append to a recording we now close.
      // Cleanup is not the save: failure must never invite a second note.
      const keptUntranscribed = untranscribedAudioKept();
      const cleanupFailed = await cleanupAttachedRecordings(sources);
      emitPilotMetric(user.id, 'note_attached', {
        sessionId: metricSession(),
        noteId: data.id,
        chars: generatedNote.length,
      });
      toast({
        title: ui("Attached to encounter"),
        description: cleanupFailed
          ? ui("The note is saved, but recording cleanup is incomplete. Recovery entries may still be listed. Do not attach again.")
          : keptUntranscribed
          ? ui("The note is saved. Some recorded audio was never transcribed, so it has been kept and is still offered for recovery.")
          : audio && !uploaded
          ? ui("The note and transcript are saved. The recording could not be stored.")
          : uploaded ? ui("The note, transcript and recording are saved.") : ui("The note and transcript are saved."),
        variant: cleanupFailed || (audio && !uploaded) ? "destructive" : undefined,
      });
      onAttached?.(data.id);
    } catch (e) {
      console.error("attach error", e);
      // The thrown value, not a message extracted from it. A refused insert
      // throws the API client's plain `{ message }` rather than an `Error`, so
      // narrowing to `e instanceof Error` first threw away the only text that
      // says which refusal this was.
      if (isIdentityRefusal(e)) {
        // Not a failure to retry. The visit and the note name different
        // people, and pressing the button again cannot change that — so this
        // stays on the screen rather than passing as a toast.
        setIdentityError(
          describeIdentityViolation('appointment-belongs-to-another-patient'),
        );
        return;
      }
      toast({
        title: ui("Could not attach"),
        description: e instanceof Error ? e.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      attachingRef.current = false;
      setIsAttaching(false);
    }
  };

  // Append live transcript
  useEffect(() => {
    if (liveTranscript) {
      const handle = recordingRef.current;
      if (handle) {
        setIncludedRecordingIds(previous => [...new Set([...previous, handle.id])]);
        // Captured segments represented by this completed text, including a
        // batch whose upload acknowledgement has not arrived yet.
        const covered = handle.segmentKeys.length + (handle.pendingSegment ? 1 : 0);
        setIncludedSegments(previous => ({ ...previous, [handle.id]: Math.max(previous[handle.id] ?? 0, covered) }));
      }
      setTranscript(prev => prev + (prev && !prev.endsWith(' ') ? ' ' : '') + liveTranscript);
      clearTranscript();
    }
  }, [liveTranscript, clearTranscript]);

  // Coverage means words in the completed transcript, not confirmed storage.
  // A frozen batch is counted even if its PUT reply was lost; this never marks
  // its audio durable. A failed transcription still cannot advance coverage.
  useEffect(() => {
    const handle = recordingRef.current;
    if (!handle || !includedRecordingIds.includes(handle.id) || isActiveEncounter(recordingState) || isTranscribing || canRetryTranscription || isSavingRecovery) return;
    const covered = handle.segmentKeys.length + (handle.pendingSegment ? 1 : 0);
    setIncludedSegments(previous => (previous[handle.id] ?? -1) >= covered ? previous
      : { ...previous, [handle.id]: covered });
  }, [recordingState, isTranscribing, canRetryTranscription, includedRecordingIds, isSavingRecovery, flushFailed]);

  /**
   * Splits the transcript into speaker turns. Returns them rather than only
   * setting state so the ambient pipeline can feed them straight into
   * generation without waiting for a render.
   */
  // Why the last attempt found nothing. Read by the button straight after the
  // call returns; the automatic pass after recording never reads it.
  const diarizeFailureRef = useRef<string | null>(null);
  const runDiarization = useCallback(async (text: string): Promise<TranscriptTurn[]> => {
    diarizeFailureRef.current = null;
    if (!aiConsented) {
      diarizeFailureRef.current = ui("Record the patient's consent before sending a transcript to the AI service.");
      return [];
    }
    if (text.trim().length < 20) {
      diarizeFailureRef.current = ui("The transcript is too short to tell speakers apart.");
      return [];
    }
    setIsDiarizing(true);
    try {
      const { data, error } = await supabase.functions.invoke('diarize-transcript', {
        body: { transcript: text, patientId: encounterPatientId, aiConsent: true },
      });
      if (error) throw error;
      // Named identities are supplied by the clinician, not guessed by the model.
      const parsed = normalizeTurns(data).map(({ speaker, text }) => ({ speaker, text }));
      if (!parsed.length) diarizeFailureRef.current = ui("The service returned no speaker turns for this transcript.");
      setTurns(parsed);
      return parsed;
    } catch (e) {
      // Diarization is an aid, not a prerequisite — the note is still generated
      // from the flat transcript if speaker splitting fails. The reason is kept
      // for the button: a consent refusal is not "the transcript may be too
      // short", and saying so sends the clinician to fix the wrong thing.
      console.warn('diarization failed', e);
      diarizeFailureRef.current = gatewayErrorMessage(e, ui("The service is unavailable."));
      return [];
    } finally {
      setIsDiarizing(false);
    }
  }, [encounterPatientId, aiConsented, ui]);

  const handleDiarize = async () => {
    if (generatedNote || isDiarizing || isGenerating || isAttaching || isTranscribing || encounterActive || !aiConsented) return;
    const found = await runDiarization(transcript);
    if (found.length === 0) {
      toast({
        title: ui("Could not identify speakers"),
        description: diarizeFailureRef.current ?? ui("The service is unavailable."),
        variant: "destructive",
      });
    }
  };

  const handleGenerateNote = useCallback(async (textOverride?: string, turnsOverride?: TranscriptTurn[],comparisonOnly=false) => {
    // Regeneration is distinct from reviewed AI revisions. It must not replace locks.
    if ((lockedSections.length||speakerFork) && !comparisonOnly) return;
    if (problemAgendaInvalid) { toast({ title: ui('Add a problem before generating a note.'), variant: 'destructive' }); return; }
    if (mixedNeedsNoteLanguage) {
      toast({ title: ui('Choose a note language'), variant: 'destructive' });
      return;
    }
    if (!aiConsented) {
      toast({
        title: ui("Consent required"),
        description: ui("Record the patient's consent before sending a transcript to the AI service."),
        variant: "destructive",
      });
      return;
    }
    const text = (textOverride ?? transcript).trim();
    if (!text) {
      toast({
        title: ui("No transcript"),
        description: ui("Please record or enter a transcript first."),
        variant: "destructive",
      });
      return;
    }

    setIsGenerating(true);
    try {
      // Speaker-attributed text makes a materially better note: the same
      // sentence is history-taking from the clinician and a symptom report
      // from the patient, and a flat transcript leaves that to be guessed.
      const effectiveTurns = turnsOverride ?? turns;
      const promptText = effectiveTurns.length ? turnsToPrompt(effectiveTurns) : text;

      const { data, error } = await supabase.functions.invoke('voice-to-note', {
        body: {
          transcript: promptText,
          intakeSelection,
          appointmentId,
          patientContext,
          // Names the patient when there is no visit context, which is every
          // encounter started by picking a patient here; the server refuses
          // an encounter that names nobody.
          patientId: encounterPatientId,
          // Background from the patient's last signed visits, when the
          // clinician has left that on. The server labels it as background.
          ...(previousVisits.length ? { previousVisits } : {}),
          ...(scribeStyleMode !== 'ambient' ? { captureMode: scribeStyleMode } : {}),
          ...(visitContext.scratchpad.trim() || visitContext.sources.length ? { visitContext } : {}),
          aiConsent: true,
          // Sent as data, not as prompt text: the server renders the wording
          // and rejects a malformed template rather than quietly falling back
          // to SOAP, which would hand back a plausible note that ignored the
          // template without saying so.
          sections: activeSections.map((s) => ({ heading: s.heading, instruction: s.instruction })),
          noteLanguage: preferences.noteLanguage,
          // Length and format only. The organisation and the heading order are
          // already expressed in `sections` above, and sending them twice would
          // let the two disagree about the same note.
          ...noteStyleRequestFields({ length: noteStyleLength, format: noteStyleFormat }),
        },
      });

      if (error) throw error;

      const rawNote = extractSoapNote(data);
      // Sections nothing was said for become *** blanks so the draft cannot be signed with them silently empty.
      const soapNote = rawNote ? markEmptySections(rawNote, activeSections.map((s) => s.heading)) : rawNote;
      // A comparison is read-only: never replace the clinician's original, locks, edits or history.
      if(comparisonOnly)return soapNote||undefined;
      if (soapNote) {
        const parsed = splitByHeadings(soapNote, activeSections.map((s) => s.heading));
        const ignored = Object.keys(parsed.sections).length === 0;
        setStructureIgnored(ignored);
        setGeneratedNote(soapNote);
        setOriginalAiDraft(soapNote);
        setIsDraft(false);
        setAttachedId(null);
        // A fresh generation is not something to undo back into: the previous
        // versions belonged to a note this one replaced.
        setNoteHistory([]);
        onNoteGenerated?.(soapNote);
        emitPilotMetric(user?.id, 'note_drafted', {
          sessionId: metricSession(),
          chars: soapNote.length,
        });
        toast({
          title: ignored ? ui("Note generated without its sections") : ui("Note generated"),
          description: ignored
            ? ui("The model did not use the {template} headings. The text is shown as written: check it before attaching.", { template: activeTemplate?.name ?? "SOAP" })
            : preferences.noteLanguage
              ? ui("Structured as {template}, in {language}.", { template: activeTemplate?.name ?? "SOAP", language: languageLabel(preferences.noteLanguage) })
              : ui("Structured as {template}.", { template: activeTemplate?.name ?? "SOAP" }),
          variant: ignored ? "destructive" : undefined,
        });
        // Coding suggestions in ambient mode, where the deployment allows them.
        if (ambientMode && aiClinicalFunctions === true && !usesSignedCodingReview) {
          setIsCoding(true);
          try {
            const { data: cd } = await supabase.functions.invoke('ai-coding-suggestions', {
              // Consent for this patient was already checked above (the
              // aiConsented gate on handleGenerateNote) before the note this
              // reads was generated, so this reflects an already-verified
              // fact rather than asserting a new one.
              body: { noteText: soapNote, patientId: encounterPatientId, aiConsent: true },
            });
            if (cd?.icd10_codes || cd?.cpt_codes) setCodes({ icd10: cd.icd10_codes ?? [], cpt: cd.cpt_codes ?? [] });
          } catch (e) {
            console.error('coding error', e);
          } finally {
            setIsCoding(false);
          }
        }
      }
    } catch (error) {
      console.error('Error generating note:', error);
      toast({
        title: ui("Generation Failed"),
        description: ui("Could not generate SOAP note. Please try again."),
        variant: "destructive",
      });
    } finally {
      setIsGenerating(false);
    }
    // activeSections and the note language are real dependencies: frozen from
    // the first render they would keep generating against whatever template
    // was selected when the screen opened, including the SOAP default that is
    // in place before the templates have loaded.
  }, [
    aiConsented, ambientMode, aiClinicalFunctions, usesSignedCodingReview, onNoteGenerated, patientContext, previousVisits, scribeStyleMode, visitContext, toast, transcript, turns, intakeSelection, appointmentId,
    activeSections, activeTemplate, preferences.noteLanguage, noteStyleLength, noteStyleFormat, mixedNeedsNoteLanguage, ui,
    // The patient and the clinician: the coding call is made for one and the
    // pilot metric is attributed to the other. Frozen from the first render,
    // both are whatever they were before the encounter was bound — which is
    // nobody.
    encounterPatientId, user?.id, problemAgendaInvalid, lockedSections, speakerFork,
  ]);

  /**
   * Mid-encounter drafts. Marked as provisional so a clinician does not mistake
   * a partial note for the finished one; the pass that runs on stop replaces it
   * and clears the badge.
   */
  const { isDrafting, reset: resetDraft } = useLiveSoapDraft({
    transcript,
    active: isRecording && ambientMode && !mixedNeedsNoteLanguage && !problemAgendaInvalid && lockedSections.length === 0 && !intakeSelection,
    patientContext,
    patientId: encounterPatientId,
    previousVisits,
    sections: activeSections.map((s) => ({ heading: s.heading, instruction: s.instruction })),
    noteLanguage: preferences.noteLanguage,
    // Same style as the final pass, so the draft a clinician watches build is
    // not replaced by a note that reads differently for no visible reason.
    ...noteStyleRequestFields(noteStyle),
    onDraft: useCallback((soapNote: string) => {
      setGeneratedNote(soapNote);
      setOriginalAiDraft(soapNote);
      setIsDraft(true);
      setAttachedId(null);
    }, []),
  });

  // Ambient mode: when recording stops, diarize then generate.
  //
  // The trigger is deferred until transcription has settled because on the
  // server path the transcript arrives after recording ends — firing on the
  // recording state alone would generate a note from an empty transcript.
  // Keyed on the encounter being over, not on capture having stopped. Pausing
  // also clears isListening, and generating a note from half a consultation
  // because the clinician stepped out to take a call would be worse than not
  // generating one at all.
  const encounterActive = isActiveEncounter(recordingState);
  useEffect(() => {
    if (wasListeningRef.current && !encounterActive && ambientMode) {
      pendingAmbientRef.current = true;
      resetDraft();
    }
    wasListeningRef.current = encounterActive;
  }, [encounterActive, ambientMode, resetDraft]);

  useEffect(() => {
    if (!pendingAmbientRef.current || encounterActive || isListening || isTranscribing) return;
    // liveTranscript is drained into `transcript` by the effect above. While it
    // still holds text that hand-off has not happened yet, and generating here
    // would use a transcript missing its final words.
    if (liveTranscript) return;
    if (!transcript.trim()) return;
    pendingAmbientRef.current = false;
    void (async () => {
      const parsed = await runDiarization(transcript);
      await handleGenerateNote(transcript, parsed);
    })();
  }, [encounterActive, isListening, isTranscribing, liveTranscript, transcript, runDiarization, handleGenerateNote]);

  /**
   * Replaces the draft on screen with a revision the clinician accepted.
   *
   * Shared by the refinement dialog and by a correction made from the review
   * panel, because both have the same consequence and getting one of them
   * wrong is invisible: a revision replaces an attached note's text ON SCREEN
   * only — it does not rewrite the stored row. Clearing `attachedId` is what
   * forces the note to be attached again deliberately rather than silently
   * diverging from what is in the chart.
   */
  const applyRevisedNote = useCallback(
    (revised: string) => {
      try { revised = preserveLockedSections(generatedNote, revised, activeSections.map(s => s.heading), lockedSections); }
      catch (error) { toast({ title: ui('Locked sections were kept'), description: error instanceof Error ? error.message : '', variant: 'destructive' }); return; }
      // The text being replaced goes on the undo stack before it is gone. Both
      // callers reach this now — the refinement dialog and a correction made
      // from the review panel — so an accepted revision is takeable back
      // whichever screen produced it.
      setNoteHistory((prev) => pushUndo(prev, generatedNote, revised));
      setGeneratedNote(revised);
      setAttachedId(null);
      setStructureIgnored(
        Object.keys(splitByHeadings(revised, activeSections.map((s) => s.heading)).sections)
          .length === 0,
      );
      onNoteGenerated?.(revised);
    },
    [activeSections, generatedNote, onNoteGenerated, lockedSections, toast, ui],
  );

  const handleCopy = async () => {
    await navigator.clipboard.writeText(generatedNote);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast({ title: ui("Copied to clipboard") });
  };

  const handleCopyTranscript = async () => {
    if (!desktop.available || !desktop.ready || !encounterPatientId || !aiConsented ||
      encounterActive || isGenerating || isDiarizing || isTranscribing || isSavingRecovery ||
      recovering || discarding || isAttaching || localRecoveryBusy || !transcript.trim()) return;
    try {
      await navigator.clipboard.writeText(transcript);
      toast({
        title: ui('Transcript copied to clipboard'),
        description: ui('Switch to the target app and paste it into the intended field.'),
      });
    } catch {
      toast({
        title: ui('Could not copy transcript'),
        description: ui('No text was copied. Check clipboard access and try again.'),
        variant: 'destructive',
      });
    }
  };

  const handleClear = async () => {
    if (attachingRef.current || recoveryOperationRef.current || isActiveEncounter(recordingState) || isSavingRecovery) return;
    if ((transcript || generatedNote || markers.length) && !attachedId && !window.confirm(ui('Discard this unfinished visit workspace? Retained recording recovery is kept separately.'))) return;
    try { if (workspace.status !== 'closed' && !workspace.localOnly) await workspace.close('discard'); }
    catch (error) { toast({ title: ui('Could not clear saved workspace'), description: error instanceof Error ? error.message : '', variant: 'destructive' }); return; }
    // Clear discards the editor contents, not the server recovery copy. A new
    // capture must get a new recording row instead of appending to this one.
    recordingRef.current = null;
    recoveredSourcesRef.current.clear();
    settledRecordingsRef.current.clear();
    setHasRecoveredSources(false);
    localWriter.current = null;
    setLocalRecoveryRefresh(n => n + 1);
    setRecoveryRefresh(value => value + 1);
    metricSessionRef.current = null;
    if (requiresVisitRecordingConsent) setConsent(null);
    setLivePreview(false);
    setTranscript("");
    setMarkers([]); setTranscriptTab('raw');
    setIntakeSelection(null);
    setScribeStyleMode('ambient');
    setVisitContext({ scratchpad: '', sources: [] });
    setGeneratedNote("");
    setSpeakerFork(null);setSpeakerManaged(false);setPreviousSpeakerDrafts([]);
    setOriginalAiDraft('');
    setCodes(null);
    setAttachedId(null);
    setTurns([]);
    setIsDraft(false);
    setStructureIgnored(false);
    // Clear means the next encounter. Leaving previous versions behind would
    // let a clinician undo a note from the last patient into this one.
    setNoteHistory([]);
    setLockedSections([]); setIncludedRecordingIds([]); setIncludedSegments({}); setRestoredTemplate(null); setReviewCheckpoint(null);
    setVisitProblems(null);
    workspace.resetAfterClear();
    clearAudio();
    resetDraft();
  };

  if (!isSupported) {
    return (
      <Card className="border-warning bg-warning dark:bg-warning/10">
        <CardContent className="p-6">
          <div className="flex items-center gap-3 text-warning">
            <AlertCircle className="w-5 h-5" />
            <p>{ui("Voice dictation is not supported in this browser. Please use Chrome or Edge.")}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const busy = isGenerating || isDiarizing || isTranscribing || isSavingRecovery || recovering || discarding || isAttaching || localRecoveryBusy;
  const savingSpeakerVersion=previousSpeakerDrafts.length>(workspace.row?.payload?.previousSpeakerDrafts?.length??0);
  const canInsertCalculation = !!encounterPatientId && !!generatedNote.trim() && !busy && !encounterActive && !isDraft && !attachedId
    && !speakerFork && !savingSpeakerVersion && !lockedSections.length && visitProblems === null && (workspace.writable || workspace.localOnly)
    && !workspace.pendingClose && (!desktop.available || desktop.ready);

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <ReportProblemButton screen="scribe" sessionId={metricSessionRef.current} noteId={workspace.row?.note_id ?? null} />
      </div>
      <ClinicReadinessCheck deviceId={microphoneId} mode={captureMode} enabled={!encounterActive && !busy && (!desktop.available || desktop.ready)} />
      <ConsultationReferenceTools region={workspaceRegion.clinicalRegion ?? 'international'} province={workspaceRegion.province} key={JSON.stringify([user?.id,encounterPatientId,appointmentId,workspace.captureId])} note={generatedNote}
        chart={user&&encounterPatientId?{physicianId:user.id,patientId:encounterPatientId,label:encounterPatientName||''}:undefined}
        onInsert={canInsertCalculation ? text=>{if(!generatedNote.includes(text))applyRevisedNote(generatedNote.trimEnd()+'\n\n'+text);} : null}/>
      {encounterPatientId && <div className="space-y-2 rounded border p-3 text-sm">
        <p role="status">{ui('Visit workspace')}: {({ idle: ui('Ready to autosave'), loading: ui('Loading saved visit…'), resume: ui('An unfinished visit is available'), unsaved: ui('Unsaved changes'), saving: ui('Saving…'), saved: ui('Visit saved on server'), failed: ui('Visit save not confirmed'), conflict: ui('Another device changed this visit'), closed: ui('Visit workspace closed'), unavailable: ui('Saved visits unavailable') })[workspace.status]}</p>
        <p className="text-xs text-muted-foreground">{ui('Autosave keeps your working visit in GPTDoc. It does not sign or file a chart note.')}</p>
        {workspace.localOnly ? (
          <>
            <p className="text-xs text-muted-foreground">{ui('Saved visits are not available right now, so this visit is not being saved to the server and cannot be resumed on another device. You can keep recording and transcribing; attaching the note is paused until this reconnects.')}</p>
            <Button size="sm" variant="outline" onClick={() => void workspace.load()}>{ui('Retry saved visits')}</Button>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">{ui('Saved text and reviewed-section locks can be resumed on another device. Microphone capture and unsent audio do not transfer. Stop recording and wait for saves before switching devices.')}</p>
        )}
        {workspace.error && !identityError && <p role="alert" className="text-destructive">{workspace.error}</p>}
        {workspace.status === 'closed' && workspace.row?.note_id && onOpenNote && <>
          <p>{ui('Already attached: this visit was saved as a note.')}</p>
          <Button size="sm" onClick={() => onOpenNote(workspace.row!.note_id!)}>{ui('Open the note')}</Button>
        </>}
        {workspace.status === 'conflict' && isActiveEncounter(recordingState) && <Button size="sm" onClick={stopListening}>{ui('Stop recording')}</Button>}
        {workspace.pendingClose && !isAttaching && <Button size="sm" variant="outline" onClick={() => void handleRetryWorkspaceClose()}>{ui('Retry unconfirmed workspace action')}</Button>}
        {(workspace.status === 'resume' || workspace.status === 'conflict') && <Button size="sm" disabled={isActiveEncounter(recordingState) || isTranscribing || isSavingRecovery || flushFailed} onClick={() => {
          if (window.confirm(ui('Confirm patient {patient}. Load the latest saved visit and take over editing here? Unsaved local text will be replaced.', { patient: encounterPatientName ?? '' }))) void workspace.takeover();
        }}>{ui('Confirm patient and resume here')}</Button>}
        {workspace.status === 'conflict' && flushFailed && !isActiveEncounter(recordingState) && <Button size="sm" disabled={isSavingRecovery} onClick={() => void handleRetryRecoverySave()}>{ui('Retry recovery save')}</Button>}
        {workspace.status === 'failed' && <Button size="sm" variant="outline" onClick={() => void (workspace.writable ? workspace.save() : workspace.load()).catch(() => undefined)}>{ui('Retry workspace save')}</Button>}
        {workspace.status === 'closed' && <Button size="sm" variant="outline" onClick={() => void handleClear()}>{ui('Start another visit')}</Button>}
      </div>}
      {/* Left enabled when the saved-visit service is unreachable: recording is
          the one thing that cannot be redone, and it does not need the service. */}
      <p className="text-sm"><a className="underline" href="/mobile-transfer" target="_blank" rel="noreferrer">{ui('Use the standalone phone recorder')}</a></p>
      <DesktopRecoveryPanel patientId={encounterPatientId} consented={aiConsented}
        appointmentId={appointmentId ?? null} visitId={workspace.row?.id ?? null} language={preferences.encounterLanguage}
        disabled={busy || encounterActive || Boolean(transcript || generatedNote || liveTranscript) || (!workspace.writable && !workspace.recoveryPending)}
        refresh={localRecoveryRefresh} currentRecordingId={localWriter.current?.recordingId}
        onRestore={workspace.recoverDesktop} onWorkingChange={setLocalRecoveryBusy} importPending={workspace.recoveryPending} />
      {speakerFork&&<SpeakerCorrectionReview key={JSON.stringify([user?.id,encounterPatientId,workspace.captureId])} original={generatedNote} turns={turns} fork={speakerFork}
        canApply={workspace.status==='saved'&&!workspace.dirty&&workspace.row?.payload?.note===generatedNote&&sameSpeakerFork(workspace.row.payload.speakerFork,speakerFork)}
        disabled={!workspace.writable||workspace.localOnly||!!workspace.pendingClose||busy||encounterActive} onChange={setSpeakerFork}
        onSuggest={aiConsented?(t)=>handleGenerateNote(transcript,t,true):undefined}
        onCancel={()=>{if(window.confirm(ui('Discard only the pending speaker correction?')))setSpeakerFork(null);}}
        onApply={()=>{
          if(!speakerFork.changes.length||previousSpeakerDrafts.length>=MAX_SPEAKER_VERSIONS||attachedId)return;
          const revised=speakerFork.edited??generatedNote,newTurns=correctedTurns(turns,speakerFork.changes.map(c=>({...c,participant:c.participant?.trim()||undefined})));
          const history=[...previousSpeakerDrafts,{note:generatedNote,changes:speakerFork.changes.map(({index})=>({index,speaker:turns[index].speaker,participant:turns[index].participant}))}];
          if(new TextEncoder().encode(JSON.stringify({...workspacePayload,turns:newTurns,note:revised,speakerFork:null,previousSpeakerDrafts:history,lockedSections:[],review:null})).length>1350000){
            toast({title:ui('Workspace size limit. The original has not been replaced.'),variant:'destructive'});return;
          }
          setPreviousSpeakerDrafts(history);setSpeakerFork(null);setTurns(newTurns);setGeneratedNote(revised);
          setLockedSections([]);setReviewCheckpoint(null);setCodes(null);setNoteHistory([]);setStructureIgnored(!Object.keys(splitByHeadings(revised,activeSections.map(s=>s.heading)).sections).length);onNoteGenerated?.(revised);
        }}/>}
      {previousSpeakerDrafts.length>0&&<details className="rounded border p-3"><summary>{ui('Previous speaker versions (read only)')}</summary>{previousSpeakerDrafts.map((d,i)=><div key={i}><p>{ui('Version')} {i+1}</p><pre className="whitespace-pre-wrap">{d.note}</pre></div>)}</details>}
      <fieldset data-scribe-recording tabIndex={-1} disabled={savingSpeakerVersion||!!speakerFork || localRecoveryBusy || (desktop.available && !desktop.ready) || (!!encounterPatientId && !workspace.localOnly && (!workspace.writable || !!workspace.pendingClose))} className="space-y-4 min-w-0">
      {/* Recording Section */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2">
            <Mic className="w-5 h-5" />{ui("Voice-to-Note Generator")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {encounterPatientId && <VisitIntakeReview key={`${user?.id}:${encounterPatientId}:${appointmentId}`} patientId={encounterPatientId} appointmentId={appointmentId} selection={intakeSelection} disabled={busy || Boolean(generatedNote)} onSelect={setIntakeSelection} />}
          {/* Patient Context */}
          {patientContext?.name && (
            <div className="p-3 bg-muted rounded-lg text-sm">
              <span className="font-medium">{ui("Encounter:")}</span> {patientContext.name}
              {patientContext.age && ` (${ui('{age} years old', { age: patientContext.age })})`}
              {scheduledAppointmentId && <> · {ui('Started from the daily schedule')}</>}
            </div>
          )}

          {encounterPatientId && (previous.visits.length > 0 || previous.withheld === 'directive') && (
            <div className="rounded-lg border border-border p-3 text-sm">
              {previous.withheld === 'directive' ? (
                <p className="text-muted-foreground">{ui("Previous visits are not used as background for this note: a consent directive is in force for this patient.")}</p>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="scribe-previous-visits" className="cursor-pointer font-medium">
                      {ui("Use the last signed visits as background ({dates})", { dates: previous.visits.map((visit) => visit.date).join(", ") })}
                    </Label>
                    <Switch
                      id="scribe-previous-visits"
                      checked={usePrevious}
                      disabled={encounterActive || isGenerating}
                      onCheckedChange={(on) => {
                        setUsePrevious(on);
                        try { window.localStorage.setItem(PREVIOUS_VISITS_PREFERENCE, on ? 'on' : 'off'); } catch { /* the choice lasts for this visit only */ }
                      }}
                    />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{ui("Only their assessment and plan are sent with this visit. The note is told to use them to understand what is said today, never to record them as today's findings.")}</p>
                </>
              )}
            </div>
          )}

          {identityError && (
            <div
              role="alert"
              className="rounded-lg border border-destructive bg-destructive/10 p-3 space-y-1"
            >
              <p className="text-sm font-medium text-foreground">{ui("This encounter is for two different patients")}</p>
              <p className="text-sm text-muted-foreground">{identityError}</p>
            </div>
          )}

          {hasRecoveredSources && !attachedId && <p role="status" className="rounded-lg border p-3 text-sm">
            {ui("Recovered text is not saved yet. Attach the note to save it. The source recording remains available within the recovery window.")}
          </p>}
          {recoverable && recoverable.patient_id === encounterPatientId && (
            <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 space-y-2">
              <p className="text-sm font-medium text-foreground">{ui("An unfinished recording is waiting")}</p>
              <p className="text-sm text-muted-foreground">
                {ui('Started {date}. Audio duration: {duration}. It was never turned into a note.', {
                  date: formatClinicTime(new Date(recoverable.started_at), 'yyyy-MM-dd HH:mm'),
                  duration: formatClock(recoverable.duration_seconds),
                })}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void handleRecover()} disabled={busy || !aiConsented || encounterActive}>
                  {recovering ? ui("Transcribing…") : ui("Recover it")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleDiscardRecoverable()}
                  disabled={busy}
                >{ui("Discard")}</Button>
              </div>
              {!aiConsented && <p className="text-xs">{ui("Record consent before sending this recording for recovery transcription.")}</p>}
            </div>
          )}

          {/* Capture stopped without anybody asking. Never resumed
              automatically and never finished automatically: both would be
              guesses about a consultation still happening in the room. */}
          {interruption && recordingState === 'interrupted' && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <div className="space-y-1">
                <span className="block font-medium">{ui(describeInterruption(interruption))}</span>
                <span className="block text-xs">
                  {ui('The {duration} recorded so far is kept and saved. Resume to carry on with this patient, or finish to transcribe what there is.', { duration: formatClock(capturedSeconds) })}
                </span>
              </div>
            </div>
          )}

          {/* Deliberately not an error, and deliberately not the same banner:
              the recording is running and everything captured is being kept.
              A quiet room is not a broken microphone. */}
          {lowInput && isRecording && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0 text-warning" />
              <span>{ui("Very little sound is reaching the microphone. Recording is still running — check the right microphone is selected and that it is not muted.")}</span>
            </div>
          )}

          {flushFailed && !attachedId && (
            <div role="alert" className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 space-y-2">
              <p className="text-sm text-foreground">{isListening
                ? ui("This recording is not being saved. It is still being captured, but if this tab closes now the audio will be lost.")
                : ui("Some recovery audio is only in this tab. Keep it open and retry saving before leaving.")}</p>
              {!encounterActive && <Button size="sm" variant="outline" disabled={busy} onClick={() => void handleRetryRecoverySave()}>
                {ui("Retry recovery save")}
              </Button>}
            </div>
          )}

          {/* No control at all once the encounter is bound. A dropdown here
              could point a running recording at a different chart, and the
              note would be filed there while the model kept drafting from the
              first patient's. */}
          {patientIsFixed ? (
            <div className="space-y-2">
              <Label>{ui("Patient")}</Label>
              <p className="text-sm font-medium text-foreground">{encounterPatientName}</p>
              {onReleaseEncounter && !sessionStarted ? (
                <>
                  <p className="text-xs text-muted-foreground">{ui("Fixed for this encounter. Nothing has been recorded yet, so you can still change it if this is the wrong visit.")}</p>
                  <Button variant="outline" size="sm" onClick={() => void handleReleaseEncounter()}>{ui("This is a different patient")}</Button>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">{ui("Fixed for this encounter. To document a different patient, start their visit from the schedule.")}</p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="scribe-patient">{ui("Patient")}</Label>
              <Select
                value={selectedPatientId}
                onValueChange={setSelectedPatientId}
                disabled={sessionStarted}
              >
                <SelectTrigger id="scribe-patient">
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
              <p className="text-xs text-muted-foreground">
                {sessionStarted
                  ? ui("Fixed for this encounter — the transcript already belongs to this patient.")
                  : ui("Choose the patient before recording. This cannot be changed once the encounter starts.")}
              </p>
            </div>
          )}

          {autoVisit && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
              <span>{ui("Linked to today's visit at {time}.", { time: formatClinicTime(autoVisit.scheduledAt, 'HH:mm') })}</span>
              {!sessionStarted && (
                <Button type="button" size="sm" variant="outline" onClick={() => setVisitLink(current => current && { ...current, declined: true })}>{ui("Do not link")}</Button>
              )}
            </div>
          )}
          {visitLinkChecking && <p role="status" className="text-xs text-muted-foreground">{ui("Checking today's visits…")}</p>}

          {/* Chosen before the encounter, and locked once one is under way: a
              microphone that changed mid-consultation would record the rest of
              it from somewhere nobody selected. Changing it while paused is
              deliberate and allowed — that is what the pause is for. */}
          <MicrophoneSetup
            showTest={false}
            deviceId={microphoneId}
            onDeviceChange={setMicrophoneId}
            canChange={canChangeDevice(recordingState) && !busy&&!phone.selected}
            lockedReason={ui('The microphone cannot be changed while recording. Pause first.')}
          />
          <CaptureSourcePicker mode={captureMode} onChange={mode => { setCaptureMode(mode); setCallConsent(false); }}
            confirmed={callConsent} onConfirm={setCallConsent} visit={visitKind}
            disabled={encounterActive || busy || sessionStarted || phone.selected}
            recording={isRecording} levels={sourceLevels} />
          {captureMode==='microphone'&&<PhoneMicrophone phone={phone} patientName={encounterPatientName??''} disabled={!canChangeDevice(recordingState)||busy||!visitReady||(requiresVisitRecordingConsent&&!aiConsented)||!encounterPatientId||!workspace.captureId||Boolean(desktop.available&&!desktop.ready)}/>}

          {/* Consent is not obtainable before the patient is known. Ticked with
              no patient, ScribeConsent returns early and records nothing, so
              the session would proceed on a consent that exists only in
              component state and against no chart at all. */}
          <ScribeConsent
            recordingVisitId={recordingVisitId}
            patientId={encounterPatientId}
            consented={aiConsented}
            disabled={isListening || busy || !encounterPatientId || !visitReady}
            onConsented={(value, kind) => {
              aiConsentKindRef.current = kind;
              // Recorded against the patient it was given for, so moving the
              // encounter to anyone else withdraws it by construction.
              setConsent(value && encounterPatientId ? { patientId: encounterPatientId, kind, recordingVisitId } : null);
            }}
          />

          {desktop.ready && aiConsented && user && encounterPatientId && !encounterActive && !busy && !shortcutRecording && !phone.selected &&
            <DesktopFieldDictation key={user.id+':'+encounterPatientId} patientId={encounterPatientId} deviceId={microphoneId} language={preferences.encounterLanguage} onBusy={setFieldBusy}/>}
          {/* Shape and language. Locked while recording: changing the spoken
              language mid-encounter would apply to the next segment only, so
              the transcript would be half hinted and half detected. */}
          <ScribeSettings
            templates={templates}
            templateId={preferences.templateId}
            encounterLanguage={preferences.encounterLanguage}
            noteLanguage={preferences.noteLanguage}
            problemVisit={visitProblems !== null}
            onChange={patch => { setRestoredTemplate(null); updatePreferences(patch); }}
            disabled={encounterActive || busy || lockedSections.length > 0 || (visitProblems !== null && !!generatedNote)}
          />
          <ProblemVisitSetup problems={visitProblems} patientId={encounterPatientId} onChange={names => { setVisitProblems(names); setRestoredTemplate(null); }}
            disabled={encounterActive || busy || !!generatedNote || !!attachedId} />
          <VisitContextPane
            key={JSON.stringify([user?.id,encounterPatientId,appointmentId,workspace.captureId])}
            patientId={encounterPatientId}
            captureMode={scribeStyleMode}
            onCaptureModeChange={setScribeStyleMode}
            context={visitContext}
            onContextChange={setVisitContext}
            disabled={encounterActive || busy || !!attachedId}
          />

          {/* Authorship beside selection. A clinician could already pick a
              template but had nowhere in the pilot to write one, so the choice
              was real and the authorship was not. Hidden while recording for
              the same reason the pickers are: changing the shape mid-encounter
              would apply to the next generation only. */}
          {physicianId && !isListening && !busy && (
            <div className="flex flex-wrap items-center gap-2">
              <ScribeTemplateEditor region={workspaceRegion.region} physicianId={physicianId} onChanged={reloadTemplates} />
              {/* House style sits beside template authorship because they are
                  the same decision seen twice: what the note contains, and how
                  it reads. Hidden while recording for the same reason the
                  pickers are — a change mid-encounter would apply to the next
                  generation only. */}
              <NoteStyleSettings
                physicianId={user?.id}
                style={noteStyle}
                // The shape before the clinician's order is applied. Handing it
                // the ordered list would make "use the order this shape
                // defines" a no-op on screen — clearing the order would leave
                // the panel showing the order it was clearing.
                sections={baseSections}
                templateName={activeTemplate?.name ?? null}
                noteLanguage={preferences.noteLanguage}
                onSave={saveNoteStyle}
                disabled={styleLoading || lockedSections.length > 0 || visitProblems !== null}
              />
              {styleError && (
                <p className="text-xs text-destructive">{ui("Your saved note style could not be read, so notes are being written in the default style.")}</p>
              )}
            </div>
          )}

          {/* Ambient Mode Toggle */}
          <div className="flex items-center justify-between rounded-lg border border-primary/20 bg-primary/5 p-3 gap-3">
            <div className="flex items-start gap-3">
              <Radio className={`w-5 h-5 mt-0.5 ${ambientMode ? "text-primary" : "text-muted-foreground"}`} />
              <div>
                <Label htmlFor="scribe-ambient-mode" className="text-sm font-medium cursor-pointer">{ui("Ambient scribe mode")}</Label>
                <p className="text-xs text-muted-foreground">{aiClinicalFunctions === true && !usesSignedCodingReview
                    ? (billsCpt
                      ? ui("Drafts the note as you talk, then identifies speakers and suggests ICD/CPT codes when you stop.")
                      : ui("Drafts the note as you talk, then identifies speakers and suggests {system} diagnosis codes when you stop.", { system: jurisdiction.diagnosisSystem }))
                    : ui("Drafts the note as you talk, then identifies speakers when you stop.")}</p>
              </div>
            </div>
            <Switch id="scribe-ambient-mode" checked={ambientMode} onCheckedChange={setAmbientMode} />
          </div>

          {/* Recording Controls. Full-width on a phone so the stop control
              is a thumb target, not a desktop button sitting in the corner
              of a card. Sticky while recording so it stays on screen as the
              transcript grows. */}
          <div
            className={cn(
              "flex items-center gap-3 flex-wrap",
              isListening && "sticky bottom-0 z-10 -mx-2 px-2 py-3 bg-card/95 backdrop-blur border-t border-border sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:mx-0",
            )}
          >
            <Button
              variant={encounterActive ? "destructive" : "medical"}
              size="lg"
              onClick={() => {
                // Asked before the visit, not after it: the server would refuse
                // the transcription once the recording is over and waiting.
                if (!encounterActive && planRefusal) {
                  announcePlanRefused({ code: planRefusal, acted: true, asked: true });
                  return;
                }
                if (!encounterActive && (!aiConsented || (captureMode === 'telehealth' && !callConsent))) {
                  toast({
                    title: ui("Consent required"),
                    description: ui("Record the patient's consent before recording the encounter."),
                    variant: "destructive",
                  });
                  return;
                }
                toggleListening();
              }}
              disabled={
                fieldBusy || shortcutRecording || (!encounterActive && (!aiConsented || !encounterPatientId || (captureMode === 'telehealth' && !callConsent) || visitLinkChecking)) ||
                recordingState === 'starting' ||
                recordingState === 'finishing' || recovering || discarding || isAttaching ||
                (!encounterActive && (isTranscribing || isSavingRecovery || flushFailed))
              }
              className="gap-2 w-full min-h-11 sm:w-auto"
            >
              {encounterActive ? (
                <>
                  <MicOff className="w-5 h-5" />{ui("Finish Recording")}</>
              ) : (
                <>
                  <Mic className="w-5 h-5" />{ui("Start Recording")}</>
              )}
            </Button>

            {/* Pause genuinely stops capturing and releases the microphone, so
                it is offered as its own control rather than as a second meaning
                for Stop. */}
            {canPause(recordingState) && (
              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={pauseListening}
                className="gap-2 min-h-11"
              >
                <Pause className="w-5 h-5" />{ui("Pause")}</Button>
            )}

            {canResume(recordingState) && (
              <Button
                type="button"
                variant="medical"
                size="lg"
                onClick={() => void resumeListening()}
                className="gap-2 min-h-11"
              >
                <Play className="w-5 h-5" />{ui("Resume")}</Button>
            )}

            {/* The one place that may say "Recording", and only in the one
                state where audio is genuinely being captured. Every other
                state says what is actually happening instead. */}
            {isRecording && (
              <div className="flex items-center gap-2 text-destructive">
                <div className="w-3 h-3 bg-destructive rounded-full animate-pulse" />
                <span className="text-sm font-medium">{ui("Recording…")}</span>
              </div>
            )}

            {recordingState === 'starting' && (
              <span className="text-sm text-muted-foreground">{ui("Opening the microphone…")}</span>
            )}
            {recordingState === 'pausing' && (
              <span className="text-sm text-muted-foreground">{ui("Pausing — saving audio…")}</span>
            )}
            {recordingState === 'paused' && (
              <span className="text-sm font-medium text-warning">{ui("Paused — not recording")}</span>
            )}
            {recordingState === 'interrupted' && (
              <span className="text-sm font-medium text-destructive">{ui("Stopped — not recording")}</span>
            )}

            {encounterActive && (
              <span className="text-xs text-muted-foreground tabular-nums">
                {ui('{duration} captured', { duration: formatClock(capturedSeconds) })}
                {/* Shown separately because they answer different questions:
                    how long the visit has taken, and how much audio exists. */}
                {Math.round(elapsedSeconds - capturedSeconds) > 2 && (
                  <> · {ui('{duration} elapsed', { duration: formatClock(elapsedSeconds) })}</>
                )}
              </span>
            )}

            {isDrafting && (
              <Badge variant="secondary" className="gap-1">
                <Loader2 className="w-3 h-3 animate-spin" />{ui("Drafting note…")}</Badge>
            )}

            {isTranscribing && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />{ui("Transcribing recording…")}</div>
            )}
            {isSavingRecovery && <p role="status" className="text-sm text-muted-foreground">{ui("Saving recovery audio…")}</p>}
          </div>

          <p className="text-xs text-muted-foreground md:hidden">{ui("Recording uses this phone's microphone. It needs a tap on Start and a secure page (HTTPS). Safari will not grant the mic to a background tab.")}</p>

          {previewUnavailableForDevice && (
            <p className="text-xs text-muted-foreground">{ui("Live words are not shown when a specific microphone is chosen: the browser's preview can only listen to the system default, so it would be showing a different microphone than the one being recorded. The recording and the transcript are unaffected.")}</p>
          )}

          {mode === 'server' && browserSupported && (
            <div className="flex items-start justify-between gap-3 rounded-lg border p-3">
              <div className="space-y-1">
                <Label htmlFor="scribe-live-preview" className="text-sm font-medium">{ui("Show live words while recording")}</Label>
                <p className="text-xs text-muted-foreground">{ui("When on, your browser's own speech service also receives the audio so words can appear as you speak (Chrome sends it to Google, Edge to Microsoft). That is separate from this app's AI service and is not covered by the AI consent recorded for this patient. It turns off again for each new visit.")}</p>
              </div>
              {/* Turning it off is always allowed and stops the audio at once;
                  turning it on waits for a moment when nothing is being captured. */}
              <Switch id="scribe-live-preview" checked={livePreview} onCheckedChange={setLivePreview}
                disabled={!livePreview && !canChangeDevice(recordingState)} />
            </div>
          )}

          {mode === 'server' && !encounterActive && (
            <p className="text-xs text-muted-foreground">
              {browserSupported && livePreview
                ? ui("Words appear as you speak, then the recording is transcribed for the note when you stop.")
                : ui("Audio is recorded and transcribed when you stop.")}
            </p>
          )}

          {dictationError && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <div className="space-y-2">
                <span className="block">{dictationError}</span>
                {/* The encounter is already over — it cannot be recorded a
                    second time. So a failed upload has to offer the recording
                    back rather than just reporting that it failed. */}
                {canRetryTranscription && (
                  <>
                    <span className="block text-xs">{ui("The recording is still here. Nothing has been lost.")}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={retryTranscription}
                      disabled={isTranscribing}
                    >{ui("Retry transcription")}</Button>
                  </>
                )}
              </div>
            </div>
          )}

          {audioTooLarge && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0 text-warning" />
              <span>
                {ui('That recording was longer than {minutes} minutes and was not kept. The transcript is unaffected.', { minutes: maxRetainedMinutes })}
              </span>
            </div>
          )}

          {/* Live preview. Not the transcript — the recording is transcribed
              server-side when the clinician stops, and that text replaces this.
              Shown so a long consultation does not look like nothing is being
              captured, and labelled so it is not mistaken for the note's
              source. */}
          {isListening && (previewTranscript || interimTranscript) && (
            <div className="p-3 bg-primary/5 border border-primary/20 rounded-lg space-y-1">
              <p className="text-xs text-muted-foreground">{ui("Live preview — the recording is transcribed when you stop")}</p>
              <p ref={previewSource} className="text-sm text-muted-foreground italic">{provisional}</p>
            </div>
          )}

          {/* Retained recording */}
          {audioUrl && audio && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                <AudioLines className="w-4 h-4 text-primary" />{ui("Recording")}<span className="text-xs font-normal text-muted-foreground">
                  {formatDuration(audio.durationSeconds)}
                </span>
              </div>
              <audio ref={retainedPlayer} controls src={audioUrl} className="w-full" />
              <p className="text-xs text-muted-foreground">{ui("Saved with the note when you attach it, so the note can be checked against what was said.")}</p>
            </div>
          )}

          <PersonalDictionary disabled={encounterActive || busy} />
          {!attachedId && (isListening || !!transcript) && <LiveVisit
            key={JSON.stringify(['live',user?.id,encounterPatientId,appointmentId,workspace.captureId,activeTemplate?.name])}
            text={provisional || transcript}
            template={activeTemplate?.name}
            canadian={workspaceRegion.clinicalRegion==='CA'}
            locate={(start,end)=>{
              if (provisional) {
                const node = previewSource.current?.firstChild;
                if (!node || node.textContent !== provisional) return;
                const range = document.createRange();
                range.setStart(node, start);
                range.setEnd(node, end);
                const selection = window.getSelection();
                selection?.removeAllRanges();
                selection?.addRange(range);
                previewSource.current?.scrollIntoView?.({ block: 'nearest' });
                return;
              }
              setTranscriptTab('raw');
              requestAnimationFrame(()=>{
                const editor=transcriptEditor.current;
                if(!editor || editor.value!==transcript)return;
                editor.focus();
                editor.setSelectionRange(start,end);
                editor.scrollTop=Math.max(0,editor.scrollHeight*start/transcript.length-editor.clientHeight/2);
              });
            }}/>}
          {!attachedId && <ScribeMoments
            key={JSON.stringify(['bookmarks',user?.id,encounterPatientId,appointmentId,workspace.captureId])}
            raw={transcriptEditor} text={transcript} audio={audio} player={retainedPlayer}
            active={encounterActive} markers={markers} change={setMarkers}
            disabled={busy || !!speakerFork || !!workspace.pendingClose}
            live={isRecording && currentCaptureId ? {capture:currentCaptureId,second:Math.floor(capturedSeconds)}:null}
            show={({start,end})=>{
              setTranscriptTab('raw');
              requestAnimationFrame(()=>{
                const editor=transcriptEditor.current;
                if(!editor || editor.value!==transcript) return;
                editor.focus();
                editor.setSelectionRange(start,end);
                editor.scrollTop = Math.max(0,editor.scrollHeight * start / Math.max(1,transcript.length) - editor.clientHeight/2);
              });
            }}
          />}
          {/* Transcript */}
          <Tabs value={transcriptTab} onValueChange={setTranscriptTab} className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Label>{ui("Transcript")}</Label>
              <div className="flex items-center gap-2">
                {desktop.available && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleCopyTranscript()}
                    disabled={!desktop.ready || !encounterPatientId || !aiConsented || encounterActive || busy || !transcript.trim()}
                    className="gap-1 h-8"
                  >
                    <Copy className="w-3 h-3" />{ui('Copy transcript for another app')}
                  </Button>
                )}
                <TabsList className="h-8">
                  <TabsTrigger value="raw" className="text-xs">{ui("Raw")}</TabsTrigger>
                  <TabsTrigger value="speakers" className="text-xs gap-1">
                    <Users className="w-3 h-3" />{ui("Speakers")}{turns.length > 0 && <span className="text-muted-foreground">({turns.length})</span>}
                  </TabsTrigger>
                </TabsList>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleDiarize}
                  disabled={!transcript.trim() || busy || encounterActive || !aiConsented || !!generatedNote}
                  className="gap-1 h-8"
                >
                  {isDiarizing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Users className="w-3 h-3" />}{ui("Identify speakers")}</Button>
              </div>
            </div>
            {desktop.available && (
              <p className="text-xs text-muted-foreground">
                {ui('Review the transcript before copying. The clipboard may be visible to other apps or clipboard managers. This does not paste or type into another app; switch to the intended field and paste manually.')}
              </p>
            )}

            <TabsContent value="raw" className="mt-0">
              <Textarea
                id="transcript"
                ref={transcriptEditor}
                value={transcript}
                disabled={isAttaching || isDiarizing || isGenerating}
                onChange={(e) => {
                  const next = e.target.value;
                  setMarkers(previous=>reanchorMarkers(previous,transcript,next));
                  setTranscript(next);
                  // Turns describe the text they were derived from; once it is
                  // edited they no longer do.
                  if (turns.length) setTurns([]);
                }}
                placeholder={ui("Speak or type the encounter notes here...")}
                className="min-h-[150px]"
              />
            </TabsContent>

            <TabsContent value="speakers" className="mt-0">
              {generatedNote && turns.length > 0 && !attachedId && <><Button size="sm" variant="outline"
                disabled={busy||encounterActive||workspace.localOnly||!workspace.writable||previousSpeakerDrafts.length>=MAX_SPEAKER_VERSIONS}
                onClick={()=>{setSpeakerManaged(true);setSpeakerFork({changes:[]});}}>{ui('Correct participant attribution')}</Button>
                {previousSpeakerDrafts.length>=MAX_SPEAKER_VERSIONS&&<p>{ui('Speaker version limit reached. Previous edits have been kept.')}</p>}</>}
              {turns.length > 0 ? (
                <div className="rounded-lg border border-border p-4 max-h-[300px] overflow-y-auto">
                  <TranscriptTurns turns={turns} onSpeakerChange={!generatedNote && !busy && !encounterActive
                    ? (index, speaker) => setTurns(previous => previous.map((turn, i) => i === index ? { ...turn, speaker } : turn))
                    : undefined} onParticipantChange={!generatedNote && !busy && !encounterActive
                      ? (index, participant) => setTurns(previous => previous.map((turn, i) => i === index ? { ...turn, participant: participant.trim() || undefined } : turn)) : undefined} />
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  {isDiarizing
                    ? ui("Identifying speakers…")
                    : ui("No speaker turns yet. Use \"Identify speakers\", or turn on ambient mode to do it automatically.")}
                </div>
              )}
            </TabsContent>
          </Tabs>

          {/* Actions */}
          <div className="flex items-center gap-3">
            <Button
              variant="medical"
              onClick={() => handleGenerateNote()}
              disabled={!transcript.trim() || busy || !aiConsented || lockedSections.length > 0 || problemAgendaInvalid}
              className="gap-2"
            >
              {isGenerating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wand2 className="w-4 h-4" />
              )}
              {/* Named after the shape it will actually produce. "Generate SOAP
                  Note" was accurate while SOAP was the only option and became a
                  quiet lie the moment templates could change it. */}
              {ui('Generate {template} Note', { template: activeTemplate?.name ?? 'SOAP' })}
            </Button>
            <Button variant="outline" onClick={handleClear} disabled={busy || encounterActive}>{ui("Clear")}</Button>
          </div>
        </CardContent>
      </Card>

      {/* Generated Note */}
      {generatedNote && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <CardTitle className="flex items-center gap-2">
                <FileText className="w-5 h-5" />{ui("Generated SOAP Note")}{isDraft && (
                  <Badge variant="secondary" className="gap-1 font-normal">
                    <Radio className="w-3 h-3" />{ui("Live draft")}</Badge>
                )}
              </CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="medical"
                  size="sm"
                  onClick={handleAttach}
                  disabled={busy || encounterActive || !!attachedId || !user || isDraft || !encounterPatientId || workspace.localOnly}
                  title={workspace.localOnly ? ui('Attaching is paused until saved visits reconnect') : undefined}
                  className="gap-1"
                >
                  {isAttaching ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : attachedId ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  {attachedId ? ui("Attached") : ui("Attach to encounter")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRefineOpen(true)}
                  disabled={isDraft || busy || !aiConsented}
                  className="gap-1"
                  title={isDraft ? ui("Finalise the note before revising it") : !aiConsented ? ui("Record the patient's consent before sending a transcript to the AI service.") : undefined}
                >
                  <Sparkles className="w-4 h-4" />{ui("Revise")}</Button>
                {noteHistory.length > 0 && (
                  // Only after a revision has been applied. A permanently
                  // visible Undo with nothing to undo is a button that lies.
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1"
                    disabled={lockedSections.length > 0}
                    onClick={() => {
                      const { previous, rest } = popUndo(noteHistory);
                      if (previous === null) return;
                      setNoteHistory(rest);
                      setGeneratedNote(previous);
                      // Same reasoning as applying one: the note on screen has
                      // diverged from any row it was attached to, so it has to
                      // be attached again deliberately.
                      setAttachedId(null);
                      setStructureIgnored(
                        Object.keys(
                          splitByHeadings(previous, activeSections.map((s) => s.heading)).sections,
                        ).length === 0,
                      );
                      onNoteGenerated?.(previous);
                    }}
                  >
                    <Undo2 className="w-4 h-4" />{ui("Undo revision")}</Button>
                )}
                <Button variant="outline" size="sm" onClick={handleCopy}>
                  {copied ? (
                    <>
                      <Check className="w-4 h-4 mr-1" />{ui("Copied")}</>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 mr-1" />{ui("Copy")}</>
                  )}
                </Button>
              </div>
            </div>
            {isDraft && (
              <p className="text-xs text-muted-foreground">{ui("Drafted from the encounter so far. Stop recording to finalise it before attaching.")}</p>
            )}
            <p className="text-xs text-muted-foreground">{ui('Attach saves an unsigned note in GPTDoc. It does not sign it or file it in your EMR.')}</p>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* A toast disappears; this does not. The clinician needs to know
                the note in front of them is unstructured text for as long as
                it is on screen, not for four seconds after it arrived. */}
            {structureIgnored && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-destructive" />
                <p>
                  {ui('The model did not use the {template} headings, so this note has not been split into sections. It is shown exactly as written — read it before attaching, and regenerate if it is not usable.', { template: activeTemplate?.name ?? 'SOAP' })}
                </p>
              </div>
            )}
            <div className="space-y-2">
              <p className="text-xs">{ui('Lock sections after reviewing them. Locked text is preserved during edits and AI revisions; unlock explicitly to change it.')}</p>
              {visitProblems !== null && <ProblemNoteEditor note={generatedNote} headings={activeSections.map(s => s.heading)} locks={lockedSections}
                disabled={busy || encounterActive || isDraft || !!attachedId} onChange={applyRevisedNote}
                onLock={(heading, locked) => setLockedSections(previous => locked ? [...previous, heading] : previous.filter(value => value !== heading))} />}
              {visitProblems === null && noteBlocks(generatedNote, activeSections.map(s => s.heading))?.map(block => <label key={block.heading} className="inline-flex gap-1 mr-3 text-xs">
                <input type="checkbox" disabled={busy || encounterActive || isDraft} checked={lockedSections.includes(block.heading)} onChange={e => setLockedSections(previous => e.target.checked ? [...previous, block.heading] : previous.filter(h => h !== block.heading))} />{block.heading}
              </label>)}
              <Textarea ref={noteEditorRef} aria-label={ui('Edit generated note')} value={generatedNote} disabled={busy || encounterActive || isDraft || !!attachedId}
                onSelect={e => { noteCursorRef.current = e.currentTarget.selectionStart; }}
                onChange={e => applyRevisedNote(e.target.value)} className="min-h-64 font-mono text-sm" />
              {!attachedId && !isDraft && !busy && !encounterActive && <EditorDirectionReview
                editor={noteEditorRef} draft={generatedNote} baseline={originalAiDraft}
                source={previousSpeakerDrafts.length && turns.length ? turnsToPrompt(turns) : transcript}
              />}
              <SelectionEvidence key={JSON.stringify([encounterPatientId,workspace.captureId])} editor={noteEditorRef}/>
              <ScribePhrases key={encounterPatientId??'no-chart'} patientId={encounterPatientId} deviceId={microphoneId} onCommandBusy={setShortcutRecording}
                anchor={()=>({text:noteEditorRef.current?.value??generatedNote,cursor:noteCursorRef.current})} disabled={fieldBusy || busy || encounterActive || isDraft || !!attachedId} onInsert={(shortcut, expansion) => {
                const inserted = insertPhrase(generatedNote, Math.min(noteCursorRef.current, generatedNote.length), shortcut, expansion);
                const editor=noteEditorRef.current;
                applyRevisedNote(inserted.text); noteCursorRef.current = inserted.cursor;
                requestAnimationFrame(()=>{if(editor&&noteEditorRef.current===editor&&editor.value===inserted.text&&!editor.disabled){
                  editor.focus();editor.setSelectionRange(inserted.cursor,inserted.cursor);
                }});
              }} />
            </div>
            <NoteRefineDialog
              open={refineOpen}
              onOpenChange={setRefineOpen}
              note={generatedNote}
              transcript={transcript}
              sections={activeSections}
              noteLanguage={preferences.noteLanguage}
              {...noteStyleRequestFields(noteStyle)}
              patientId={encounterPatientId}
              intakeSelection={intakeSelection}
              appointmentId={appointmentId}
              aiConsented={aiConsented}
              onApply={applyRevisedNote}
              lockedSections={lockedSections}
            />
          </CardContent>
        </Card>
      )}

      {/* Immediately under the note, and above the coding suggestions: whether
          the note says something that was never said is a question to settle
          before anything downstream is built on it. */}
      {generatedNote && transcript.trim() && (
        <NoteGroundingPanel
          key={previousSpeakerDrafts.length}
          transcript={previousSpeakerDrafts.length&&turns.length?turnsToPrompt(turns):transcript}
          note={generatedNote}
          // The earlier visits were in front of the generator, so they are in
          // front of the check: a line that came from one is shown as chart
          // material, not as something nobody said.
          chartContext={[formatChartContext(patientContext), formatPreviousVisits(previousVisits), formatVisitContextForGrounding(visitContext)].filter(Boolean).join('\n')}
          patientId={encounterPatientId}
          intakeSelection={intakeSelection}
          appointmentId={appointmentId}
          aiConsented={aiConsented}
          /* The encounter, not the note: nothing is stored yet at this point in
             the scribe, and the appointment is what distinguishes two visits by
             the same patient on the same day. */
          encounterId={appointmentId ?? null}
          headings={activeSections.map((s) => s.heading)}
          noteLanguage={preferences.noteLanguage}
          onApplyNote={applyRevisedNote}
          initialCheckpoint={reviewCheckpoint}
          onCheckpoint={setReviewCheckpoint}
          /* No onRevealInNote here on purpose. The scribe shows the draft in a
             read-only block rather than a text field, so there is no cursor to
             put anywhere — and a "Show in note" button that scrolled without
             marking anything would be a promise the screen cannot keep. */
        />
      )}

      {(isCoding || codes) && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="w-4 h-4 text-primary" />{ui("AI coding suggestions")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {isCoding && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />{billsCpt
                  ? ui("Analyzing for ICD-10 and CPT codes…")
                  : ui("Analyzing for {system} codes…", { system: jurisdiction.diagnosisSystem })}</div>
            )}
            {codes && (
              <>
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-2">{billsCpt ? ui("ICD-10") : jurisdiction.diagnosisSystem}</div>
                  <div className="flex flex-wrap gap-2">
                    {codes.icd10.length === 0 ? (
                      <span className="text-sm text-muted-foreground">{ui("None suggested.")}</span>
                    ) : codes.icd10.map((c: any, i: number) => (
                      <Badge key={i} variant="secondary" className="font-mono">
                        {c.code} — {c.description}
                      </Badge>
                    ))}
                  </div>
                </div>
                {billsCpt ? (
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-2">{ui("CPT")}</div>
                  <div className="flex flex-wrap gap-2">
                    {codes.cpt.length === 0 ? (
                      <span className="text-sm text-muted-foreground">{ui("None suggested.")}</span>
                    ) : codes.cpt.map((c: any, i: number) => (
                      <Badge key={i} variant="outline" className="font-mono">
                        {c.code} — {c.description}
                      </Badge>
                    ))}
                  </div>
                </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {ui("Procedure and fee codes are not suggested. No verified fee schedule is available to the AI, and a guessed fee code would end up on a claim.")}
                  </p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}
      </fieldset>
    </div>
  );
}
