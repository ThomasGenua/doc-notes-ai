import { confirmAiDraftReview, withScribeConsentLine } from '@/lib/aiDraftReview';
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Mic, MicOff, Wand2, FileText, AlertCircle, Copy, Check, CheckCircle2, Loader2, Sparkles, Radio, Save, Users, AudioLines, RefreshCw, Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import { useLiveSoapDraft } from "@/hooks/useLiveSoapDraft";
import { api, fetchAiBoundary, recordPatientAiConsent } from "@/lib/api/client";
import { useAuth } from "@/hooks/useAuth";
import { TranscriptTurns } from "./TranscriptTurns";
import { complaintFromText, writtenNoteTitle, writtenSubject } from '@/lib/noteTitle';
import { ScribeConsent } from "./ScribeConsent";
import { PhotoNoteImport } from "./PhotoNoteImport";
import type { ConsentKind } from "@/lib/aiConsent";
import { NoteRefineDialog } from "./NoteRefineDialog";
import { emitPilotMetric, newMetricSession, type PilotErrorCode } from "@/lib/pilotMetrics";
import { formatClinicTime } from "@/lib/clinicTime";
import {
  closeRecording,
  fetchOpenRecordings,
  flushSegment,
  openRecording,
  transcribeRecording,
  type RecordingHandle,
} from "@/lib/recordingStore";
import { describeDuration, pickRecoverable, type OpenRecording } from "@/lib/recordingRecovery";
import { extractSoapNote, formatDuration, normalizeTurns, turnsToJson, turnsToPrompt } from "@/lib/scribe";
import {
  SOAP_SECTIONS, orderedSections, sectionsToJson, splitByHeadings, textForRole,
} from "@/lib/noteTemplate";
import { cn } from "@/lib/utils";
import { toDbStatus } from "@/lib/noteStatus";
import { scrubIdentifiers } from "@/lib/errorScrub";
import type { Patient, TranscriptTurn } from "@/types/medical";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const NOTE_LANGUAGE = "en";

interface PatientContext {
  id?: string;
  name?: string;
  age?: number;
  allergies?: string[];
  medications?: string[];
  problems?: string[];
  externalReference?: string;
}

interface VoiceNoteGeneratorProps {
  patients?: Patient[];
  appointmentId?: string;
  encounterId?: string;
  patientContext?: PatientContext;
  onNoteGenerated?: (note: string) => void;
  onAttached?: (noteId: string) => boolean | void | Promise<boolean | void>;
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
  onRecordingBusy?: (busy: boolean) => void;
  /** Publishes live transcript/note context for the contextual AI Assistant. */
  onWorkspaceContext?: (ctx: {
    transcript: string;
    clinicalNote: string;
    patientId: string | null;
    patientName: string | null;
  }) => void;
  /** Opens the lightweight Start Consultation dialog when no encounter is bound. */
  onRequestNewConsultation?: () => void;
}

export function VoiceNoteGenerator({
  patients = [],
  appointmentId,
  encounterId,
  patientContext,
  onNoteGenerated,
  onAttached,
  onReleaseEncounter,
  onRecordingBusy,
  onWorkspaceContext,
  onRequestNewConsultation,
}: VoiceNoteGeneratorProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [transcript, setTranscript] = useState("");
  const [generatedNote, setGeneratedNote] = useState("");
  const [imageDraft, setImageDraft] = useState<{ soap: string; subject: string; chiefComplaint?: string } | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [ambientMode] = useState(true); // Ambient recording/transcription is the default V1 workflow.
  const [recordingCountdown, setRecordingCountdown] = useState<number | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [showSpeakerEditor, setShowSpeakerEditor] = useState(false);
  /** Clinician must approve the speaker draft before generating SOAP and OHIP diagnostic suggestions. */
  const [speakerDraftApproved, setSpeakerDraftApproved] = useState(false);
  const [awaitingSpeakerApproval, setAwaitingSpeakerApproval] = useState(false);
  const [generationStatus, setGenerationStatus] = useState<string | null>(null);
  const [showNotePreview, setShowNotePreview] = useState(false);
  const [isAttaching, setIsAttaching] = useState(false);
  const [attachedId, setAttachedId] = useState<string | null>(null);
  const [attachmentLinkPending, setAttachmentLinkPending] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState("");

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

  useEffect(() => {
    onWorkspaceContext?.({
      transcript,
      clinicalNote: generatedNote,
      patientId: encounterPatientId,
      patientName: encounterPatientName,
    });
  }, [transcript, generatedNote, encounterPatientId, encounterPatientName, onWorkspaceContext]);

  /**
   * The durable copy of what is being captured.
   *
   * Audio used to live only in two refs inside the dictation hook until the
   * note was attached, so a closed tab, a crash or a stray navigation lost the
   * encounter outright — and it is the one artefact that cannot be produced
   * again, because the patient has gone home.
   */
  const [recording, setRecording] = useState<RecordingHandle | null>(null);
  const recordingRef = useRef<RecordingHandle | null>(null);
  recordingRef.current = recording;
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
  const [turns, setTurns] = useState<TranscriptTurn[]>([]);
  const [isDiarizing, setIsDiarizing] = useState(false);
  /** True while the visible note came from a mid-encounter draft rather than a final pass. */
  const [isDraft, setIsDraft] = useState(false);
  /**
   * True when the model returned a note that carries none of the headings it
   * was asked for. The text is still shown — it is what the model wrote about
   * this encounter — but it is not split into sections, because presenting a
   * set of tidy empty headings would read as a note that had been written and
   * found nothing to say.
   */
  const [structureIgnored, setStructureIgnored] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  const [aiConsented, setAiConsented] = useState(false);
  const [consentConfirmation, setConsentConfirmation] = useState<{ at: string; version: string } | null>(null);
  const [photoConsent, setPhotoConsent] = useState<typeof consentConfirmation>(null);
  const draftConsent = imageDraft ? photoConsent : consentConfirmation;
  const [consentSession, setConsentSession] = useState(0);
  useEffect(() => {
    setAiConsented(false);
    setConsentConfirmation(null);
    setPhotoConsent(null);
    if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    countdownTimerRef.current = null;
    setRecordingCountdown(null);
  }, [encounterPatientId, appointmentId, encounterId]);
  const consentScope = `${encounterPatientId ?? 'nameless'}:${appointmentId ?? ''}:${encounterId ?? ''}:${consentSession}`;
  const consentScopeRef = useRef(consentScope);
  consentScopeRef.current = consentScope;
  const aiConsentKindRef = useRef<ConsentKind>('cross-border');
  const wasListeningRef = useRef(false);
  const wasTranscribingRef = useRef(false);
  const pendingAmbientRef = useRef(false);

  /**
   * One id per scribe session, created lazily at the first recording and kept
   * through draft and attach, so documentation time per encounter can be
   * computed from the events' own timestamps. Cleared on Clear, because that
   * is the clinician saying "next encounter".
   */
  const metricSessionRef = useRef<string | null>(null);
  const metricSession = () => (metricSessionRef.current ??= newMetricSession());

  /** One consistent clinical format across every encounter. */
  const activeSections = SOAP_SECTIONS;

  /**
   * Writes one segment of the encounter somewhere it will survive this tab.
   *
   * The recording row is opened on the first segment rather than when the
   * microphone does, so a tap of Record that captures nothing leaves no row
   * behind to prompt about later.
   */
  const handleFlushSegment = useCallback(
    async (chunks: Int16Array[], durationSeconds: number): Promise<boolean> => {
      if (!user || !encounterPatientId) return false;
      let handle = recordingRef.current;
      if (!handle) {
        const opened = await openRecording({
          physicianId: user.id,
          patientId: encounterPatientId,
          appointmentId: appointmentId ?? null,
        });
        if (opened.error || !opened.data) return false;
        handle = opened.data;
        recordingRef.current = handle;
        setRecording(handle);
      }
      const flushed = await flushSegment({
        recordingId: handle.id,
        chunks,
        priorKeys: handle.segmentKeys,
        durationSeconds: handle.durationSeconds + durationSeconds,
      });
      if (flushed.error || !flushed.data) return false;
      const next: RecordingHandle = {
        id: handle.id,
        segmentKeys: flushed.data.keys,
        durationSeconds: handle.durationSeconds + durationSeconds,
      };
      recordingRef.current = next;
      setRecording(next);
      return true;
    },
    [appointmentId, encounterPatientId, user],
  );

  const {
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
    error: dictationError,
    toggleListening,
    clearTranscript,
    clearAudio,
  } = useVoiceDictation({
    retainAudio: false,
    patientId: encounterPatientId,
    onFlushSegment: handleFlushSegment,
    // Let the transcription provider detect the spoken language. Notes are
    // normalized to English separately when they are generated.
    language: null,
    aiConsent: aiConsented,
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

  /**
   * Deletes encounter audio from object storage / DB as soon as transcription
   * finishes (success or failure). Scribed audio is never kept with the note.
   */
  const discardEncounterAudio = useCallback(async (status: 'claimed' | 'discarded' = 'discarded') => {
    const open = recordingRef.current;
    clearAudio();
    if (!open) return;
    const closed = await closeRecording({
      recordingId: open.id,
      status,
      segmentKeys: open.segmentKeys,
    });
    if (closed.error) {
      toast({ title: 'Encounter audio could not be removed', variant: 'destructive' });
      return;
    }
    recordingRef.current = null;
    setRecording(null);
  }, [clearAudio, toast]);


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
  const recordingBusy = isListening || isTranscribing || recordingCountdown !== null;
  const sessionStarted = Boolean(recordingBusy || recovering || canRetryTranscription || transcript.trim() || audio);
  useEffect(() => {
    onRecordingBusy?.(recordingBusy);
    return () => onRecordingBusy?.(false);
  }, [onRecordingBusy, recordingBusy]);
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
      const next = pickRecoverable(data, encounterPatientId);
      setRecoverable(next && settledRecordingsRef.current.has(next.id) ? null : next);
    })();
    return () => { cancelled = true; };
  }, [encounterPatientId, user]);

  const handleRecover = async () => {
    if (!recoverable) return;
    setRecovering(true);
    const { data, error } = await transcribeRecording({
      segmentKeys: recoverable.segment_keys,
      patientId: encounterPatientId,
      language: null,
    });
    setRecovering(false);
    if (error || data === null) {
      toast({
        title: "Could not recover the recording",
        description: `${error?.message ?? "The audio could not be read."} The recording has been kept.`,
        variant: "destructive",
      });
      return;
    }
    // Appended, never replacing: whatever is already in the box was typed or
    // dictated by the clinician, and overwriting it would trade one loss for
    // another.
    setTranscript((prev) => (prev.trim() ? `${prev.trim()}\n\n${data}` : data));
    const closed = await closeRecording({
      recordingId: recoverable.id,
      status: 'claimed',
      segmentKeys: recoverable.segment_keys,
    });
    if (closed.error) {
      toast({
        title: "Recovered, but the recording could not be closed",
        description: "The transcript is here. The audio was not removed from storage.",
        variant: "destructive",
      });
    }
    settledRecordingsRef.current.add(recoverable.id);
    setRecoverable(null);
    toast({ title: "Recording recovered", description: "The transcript is in the box below." });
  };

  const handleDiscardRecoverable = async () => {
    if (!recoverable) return;
    const { error } = await closeRecording({
      recordingId: recoverable.id,
      status: 'discarded',
      segmentKeys: recoverable.segment_keys,
    });
    if (error) {
      toast({
        title: "Could not discard the recording",
        description: error.message,
        variant: "destructive",
      });
      return;
    }
    settledRecordingsRef.current.add(recoverable.id);
    setRecoverable(null);
  };

  const handleAttach = async () => {
    if (!user || !generatedNote) return;
    const patientId = encounterPatientId;
    const patientName = encounterPatientName;
    if (!patientId || !patientName) {
      toast({
        title: "Select a patient",
        description: "A note has to be attached to a named patient on the chart.",
        variant: "destructive",
      });
      return;
    }
    if (!draftConsent) {
      toast({ title: "Confirm consent for this encounter before saving", variant: "destructive" });
      return;
    }
    setIsAttaching(true);
    try {
      // Only sections the template tagged with a role feed the structured
      // fields. An untagged section is kept in full but claims nothing —
      // guessing that "Impression" means assessment is how the wrong text ends
      // up on a claim.
      const subjective = textForRole(activeSections, split, "subjective");
      const assessment = textForRole(activeSections, split, "assessment");
      const plan = textForRole(activeSections, split, "plan");
      // Encounter audio must already be gone after transcription; discard again
      // in case a mid-session crash left segments behind.
      await discardEncounterAudio('claimed');

      const { data, error } = await api.from("patient_notes").insert({
        physician_id: user.id,
        patient_id: patientId,
        appointment_id: appointmentId ?? null,
        patient_name: patientName ?? 'Consultation',
        ai_consent_confirmed_at: draftConsent.at,
        ai_consent_notice_version: draftConsent.version,
        status: toDbStatus(imageDraft ? "draft" : "pending_review"),
        ...(imageDraft && { note_source: 'image/upload' }),
        chief_complaint: (imageDraft
          ? writtenNoteTitle(generatedNote, transcript, imageDraft)
          : complaintFromText(subjective)) ?? null,
        notes: generatedNote,
        diagnosis: assessment.trim() || null,
        treatment_plan: plan || null,
        // Retained so the note can be reviewed, re-generated, or corrected
        // against its source instead of being taken on trust.
        transcript: transcript.trim() || null,
        transcript_turns: turns.length ? turnsToJson(turns) : null,
        // Policy: never persist scribed audio with the note.
        audio_path: null,
        audio_duration_seconds: null,
        // Null when the model ignored the structure: storing headings with no
        // text under them would record a set of empty sections as though the
        // note had been written that way. The full text is in `notes` either
        // way, so nothing is lost.
        sections: structureIgnored ? null : sectionsToJson(orderedSections(activeSections, split)),
        template_name: "SOAP",
        // Stored on the note, not only as a preference: a reader who cannot
        // tell which language the encounter was held in cannot judge the note
        // against its transcript.
        encounter_language: null,
        note_language: NOTE_LANGUAGE,
        // The model's output exactly as attached, before any human edit.
        // Preserved for accountability — "what did the AI write and what did
        // the clinician change" — and it is what the acceptance ratio diffs
        // against at approval, so the metric event can carry only a number.
        ai_draft: imageDraft?.soap ?? generatedNote,
      }).select("id").single();
      if (error) throw error;
      setAttachedId(data.id);
      const linked = (await onAttached?.(data.id)) !== false;
      setAttachmentLinkPending(!linked);
      emitPilotMetric(user.id, 'note_attached', {
        sessionId: metricSession(),
        noteId: data.id,
        chars: generatedNote.length,
      });
      toast({
        title: linked ? "Attached to encounter" : "Note saved; OSCAR link needs attention",
        description: !linked
          ? "The GPTDoc note is safe. Retry the OSCAR consultation link below before leaving this consultation."
          : imageDraft ? "Written note saved as a draft for clinician review." : "SOAP note saved with transcript. Encounter audio was discarded after transcription.",
        variant: !linked ? "destructive" : undefined,
      });
    } catch (e) {
      toast({ title: "Could not attach", description: e instanceof Error ? e.message : "Try again.", variant: "destructive" });
    } finally {
      setIsAttaching(false);
    }
  };

  const retryAttachmentLink = async () => {
    if (!attachedId || !onAttached) return;
    setIsAttaching(true);
    try {
      const linked = (await onAttached(attachedId)) !== false;
      setAttachmentLinkPending(!linked);
      toast({
        title: linked ? "OSCAR consultation linked" : "OSCAR link still needs attention",
        description: linked
          ? "The saved GPTDoc note is now associated with this OSCAR consultation."
          : "The note remains safe in GPTDoc. Check the connection and try again.",
        variant: linked ? undefined : "destructive",
      });
    } catch (error) {
      setAttachmentLinkPending(true);
      toast({
        title: "OSCAR link still needs attention",
        description: error instanceof Error ? error.message : "The note remains safe in GPTDoc. Try again.",
        variant: "destructive",
      });
    } finally {
      setIsAttaching(false);
    }
  };

  // Append live transcript
  useEffect(() => {
    if (liveTranscript) {
      setTranscript(prev => prev + (prev && !prev.endsWith(' ') ? ' ' : '') + liveTranscript);
      clearTranscript();
    }
  }, [liveTranscript, clearTranscript]);

  /**
   * Splits the transcript into speaker turns. Returns them rather than only
   * setting state so the ambient pipeline can feed them straight into
   * generation without waiting for a render.
   */
  const runDiarization = useCallback(async (text: string): Promise<TranscriptTurn[]> => {
    if (text.trim().length < 20) return [];
    setIsDiarizing(true);
    try {
      const knownNames = [encounterPatientName].filter(Boolean) as string[];
      const { data, error } = await api.functions.invoke('diarize-transcript', {
        body: { transcript: scrubIdentifiers(text, knownNames), patientId: encounterPatientId, aiConsent: true },
      });
      if (error) throw error;
      const parsed = normalizeTurns(data);
      setTurns(parsed);
      return parsed;
    } catch {
      // Diarization is an aid, not a prerequisite — the note is still generated
      // from the flat transcript if speaker splitting fails.
      return [];
    } finally {
      setIsDiarizing(false);
    }
  }, [encounterPatientId, encounterPatientName]);

  const handleDiarize = async () => {
    const found = await runDiarization(transcript);
    if (found.length === 0) {
      toast({
        title: "Could not identify speakers",
        description: "The transcript may be too short or the service is unavailable.",
        variant: "destructive",
      });
    }
  };

  const handleGenerateNote = useCallback(async (
    textOverride?: string,
    turnsOverride?: TranscriptTurn[],
    opts?: { approved?: boolean },
  ) => {
    const generationScope = consentScopeRef.current;
    const text = (textOverride ?? transcript).trim();
    if (!text) {
      toast({
        title: "No notes yet",
        description: "Record the consultation or type notes before generating a clinical note.",
        variant: "destructive",
      });
      return;
    }
    // opts.approved covers the Approve click path: setState has not flushed yet
    // when generation starts in the same turn.
    if (!speakerDraftApproved && !opts?.approved) {
      toast({
        title: "Approve the speaker draft first",
        description: "Review Speaker 1 / Speaker 2 labels, then Approve before generating a SOAP note and OHIP diagnostic suggestions.",
        variant: "destructive",
      });
      return;
    }
    // Recording requires the data-residency acknowledgement. Manual notes may proceed with an
    // explicit confirmation that content will be sent to GPTDoc AI for structuring.
    if (!aiConsented) {
      const ok = window.confirm(
        "Confirm that the patient was informed and gave express consent to AI scribe use. This sends your typed notes to GPTDoc's AI for structuring.",
      );
      if (!ok) return;
      const { data: boundary } = await fetchAiBoundary();
      if (generationScope !== consentScopeRef.current) return;
      if (!boundary) {
        toast({ title: "Could not load the current consent notice", variant: "destructive" });
        return;
      }
      if (encounterPatientId) {
        const { error: consentError } = await recordPatientAiConsent(encounterPatientId, "granted", boundary);
        if (generationScope !== consentScopeRef.current) return;
        if (consentError) {
          toast({ title: "Could not record AI consent", variant: "destructive" });
          return;
        }
      }
      setConsentConfirmation({ at: new Date().toISOString(), version: boundary.consentNoticeVersion });
      aiConsentKindRef.current = boundary.consentKind;
      setAiConsented(true);
    }

    setIsGenerating(true);
    try {
      // Speaker-attributed text makes a materially better note: the same
      // sentence is history-taking from the clinician and a symptom report
      // from the patient, and a flat transcript leaves that to be guessed.
      const effectiveTurns = turnsOverride ?? turns;
      const promptText = effectiveTurns.length ? turnsToPrompt(effectiveTurns) : text;
      const knownNames = [encounterPatientName, patientContext?.name].filter(Boolean) as string[];
      const scrubbedPrompt = scrubIdentifiers(promptText, knownNames);
      const scrubbedContext = patientContext
        ? { ...patientContext, name: patientContext.name ? '<name>' : patientContext.name }
        : patientContext;

      setGenerationStatus('Generating SOAP note and OHIP diagnostic suggestions…');
      const { data, error } = await api.functions.invoke('voice-to-note', {
        body: {
          transcript: scrubbedPrompt,
          patientContext: scrubbedContext,
          aiConsent: true,
        },
      });

      if (error) throw error;

      if (generationScope !== consentScopeRef.current) return;
      const extractedNote = extractSoapNote(data);
      if (!extractedNote) throw new Error('Empty note response');
      const soapNote = extractedNote ? withScribeConsentLine(extractedNote, generatedNote) : "";
      if (soapNote) {
        const parsed = splitByHeadings(soapNote, activeSections.map((s) => s.heading));
        const ignored = Object.keys(parsed.sections).length === 0;
        setStructureIgnored(ignored);
        setGeneratedNote(soapNote);
        setIsDraft(false);
        setAttachedId(null);
        setAttachmentLinkPending(false);
        onNoteGenerated?.(soapNote);
        emitPilotMetric(user?.id, 'note_drafted', {
          sessionId: metricSession(),
          chars: soapNote.length,
        });
        toast({
          title: ignored ? "Note generated without its sections" : "Note generated",
          description: ignored
            ? "The model did not use the SOAP headings. The text is shown as written — check it before attaching."
            : "Structured clinical documentation ready for review.",
          variant: ignored ? "destructive" : undefined,
        });
      }
    } catch {
      toast({
        title: "Generation Failed",
        description: "Could not generate the clinical note. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsGenerating(false);
      setGenerationStatus(null);
    }
  }, [
    aiConsented, generatedNote, ambientMode, onNoteGenerated, patientContext, toast, transcript, turns, speakerDraftApproved, encounterPatientName,
    // The patient and the clinician: the coding call is made for one and the
    // pilot metric is attributed to the other. Frozen from the first render,
    // both are whatever they were before the encounter was bound — which is
    // nobody.
    encounterPatientId, user?.id,
  ]);

  /**
   * Mid-encounter drafts. Marked as provisional so a clinician does not mistake
   * a partial note for the finished one; the pass that runs on stop replaces it
   * and clears the badge.
   */
  const { isDrafting, reset: resetDraft } = useLiveSoapDraft({
    transcript,
    // Live SOAP drafts are blocked until the clinician approves the speaker draft.
    active: false,
    patientContext,
    onDraft: useCallback((soapNote: string) => {
      setGeneratedNote(withScribeConsentLine(soapNote));
      setIsDraft(true);
      setAttachedId(null);
      setAttachmentLinkPending(false);
    }, []),
  });

  // Ambient mode: when recording stops, diarize then generate.
  //
  // The trigger is deferred until transcription has settled because on the
  // server path the transcript arrives after recording ends — firing on the
  // recording state alone would generate a note from an empty transcript.
  useEffect(() => {
    if (wasListeningRef.current && !isListening && ambientMode) {
      pendingAmbientRef.current = true;
      resetDraft();
    }
    wasListeningRef.current = isListening;
  }, [isListening, ambientMode, resetDraft]);

  useEffect(() => {
    if (!pendingAmbientRef.current || isListening || isTranscribing) return;
    // liveTranscript is drained into `transcript` by the effect above. While it
    // still holds text that hand-off has not happened yet, and generating here
    // would use a transcript missing its final words.
    if (liveTranscript) return;
    if (!transcript.trim()) return;
    pendingAmbientRef.current = false;
    void (async () => {
      // Discard audio as soon as transcription has produced text.
      await discardEncounterAudio('claimed');
      const parsed = await runDiarization(transcript);
      if (parsed.length === 0) {
        // Still require explicit approval of the flat transcript before SOAP.
        setTurns([]);
      }
      setShowSpeakerEditor(true);
      setSpeakerDraftApproved(false);
      setAwaitingSpeakerApproval(true);
      setGenerationStatus('Review and approve the speaker labels to generate a SOAP draft with OHIP diagnostic suggestions.');
      toast({
        title: "Speaker draft ready",
        description: "Approve the speaker labels to generate a SOAP note with OHIP diagnostic suggestions.",
      });
    })();
  }, [isListening, isTranscribing, liveTranscript, transcript, runDiarization, discardEncounterAudio, toast]);

  const handleCopy = async () => {
    if (!confirmAiDraftReview(true, false)) return;
    try {
      await navigator.clipboard.writeText(generatedNote);
    } catch {
      toast({ title: "Could not copy the note", description: "Try again or copy from the note preview.", variant: "destructive" });
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast({ title: "Copied to clipboard" });
  };

  const handleApproveSpeakerDraft = async () => {
    if (!transcript.trim()) {
      toast({
        title: "Nothing to approve",
        description: "Record or type a transcript first.",
        variant: "destructive",
      });
      return;
    }
    setSpeakerDraftApproved(true);
    setAwaitingSpeakerApproval(false);
    setGenerationStatus(null);
    toast({ title: "Speaker draft approved" });
    await handleGenerateNote(undefined, undefined, { approved: true });
  };

  const handleClear = () => {
    metricSessionRef.current = null;
    setAiConsented(false);
    setConsentConfirmation(null);
    setPhotoConsent(null);
    setConsentSession(value => value + 1);
    setTranscript("");
    setGeneratedNote("");
    setImageDraft(null);
    setAttachedId(null);
    setAttachmentLinkPending(false);
    setTurns([]);
    setIsDraft(false);
    setStructureIgnored(false);
    setSpeakerDraftApproved(false);
    setAwaitingSpeakerApproval(false);
    setGenerationStatus(null);
    void discardEncounterAudio('discarded');
    resetDraft();
  };

  const clearCountdown = useCallback(() => {
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setRecordingCountdown(null);
  }, []);

  const startRecordingWithCountdown = useCallback(() => {
    if (!aiConsented) {
      toast({
        title: "Consent required",
        description: "Confirm the Canadian data-residency acknowledgement before starting the microphone.",
        variant: "destructive",
      });
      return;
    }
    if (!encounterPatientId) {
      toast({
        title: "Start a consultation first",
        description: "Enter a patient reference before recording.",
        variant: "destructive",
      });
      return;
    }
    if (isListening || recordingCountdown !== null) return;
    setRecordingCountdown(3);
    let remaining = 3;
    countdownTimerRef.current = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearCountdown();
        toggleListening();
      } else {
        setRecordingCountdown(remaining);
      }
    }, 1000);
  }, [aiConsented, clearCountdown, encounterPatientId, isListening, recordingCountdown, toast, toggleListening]);

  useEffect(() => () => {
    if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
  }, []);

  const busy = isGenerating || isDiarizing || isTranscribing;

  return (
    <div className="space-y-4">
      {/* Recording Section */}
      {imageDraft ? <div className="flex items-center justify-between rounded-xl border bg-card p-4">
        <p className="text-sm font-medium">Photo draft · {encounterPatientName}</p>
        <Button variant="outline" size="sm" onClick={handleClear} disabled={isAttaching}>Clear</Button>
      </div> : <Card>
        <CardContent className="space-y-3 p-4 md:p-5">
          {recoverable && (
            <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 space-y-2">
              <p className="text-sm font-medium text-foreground">
                An unfinished recording is waiting
              </p>
              <p className="text-sm text-muted-foreground">
                Started {formatClinicTime(new Date(recoverable.started_at), "MMM d 'at' h:mm a")},
                {' '}{describeDuration(recoverable.duration_seconds)} of audio. It was never
                turned into a note.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void handleRecover()} disabled={recovering}>
                  {recovering ? 'Transcribing…' : 'Recover it'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleDiscardRecoverable()}
                  disabled={recovering}
                >
                  Discard
                </Button>
              </div>
            </div>
          )}

          {flushFailed && isListening && (
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3">
              <p className="text-sm text-foreground">
                This recording is not being saved. It is still being captured, but if this tab
                closes now the audio will be lost.
              </p>
            </div>
          )}

          {/* No control at all once the encounter is bound. A dropdown here
              could point a running recording at a different chart, and the
              note would be filed there while the model kept drafting from the
              first patient's. */}
          {patientIsFixed ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-mint-wash/60 px-3 py-3">
              <p className="min-w-0 text-sm">
                <span className="text-muted-foreground">Patient</span>{" "}
                <span className="font-medium text-foreground">{encounterPatientName}</span>
                {patientContext?.age ? ` (${patientContext.age}y)` : ""}
                {patientContext?.externalReference ? (
                  <span className="text-muted-foreground"> · Ref {patientContext.externalReference}</span>
                ) : null}
              </p>
              {onReleaseEncounter && !sessionStarted ? (
                  <Button variant="ghost" size="sm" onClick={onReleaseEncounter}>
                    This is a different patient
                  </Button>
              ) : (
                <Badge variant="outline" className="font-normal">Patient locked</Badge>
              )}
            </div>
          ) : (
            <div className="space-y-3 rounded-2xl border border-mint-ink/25 bg-mint-wash/30 p-4">
              <div>
                <Label>Patient / reference</Label>
                <p className="mt-1 text-sm text-muted-foreground">
                  Enter a patient number, name, or reference to start. You do not need a pre-created patient record.
                </p>
              </div>
              {onRequestNewConsultation ? (
                <Button
                  type="button"
                  variant="medical"
                  className="gap-2"
                  onClick={onRequestNewConsultation}
                  disabled={sessionStarted}
                >
                  <Stethoscope className="h-4 w-4" />
                  Start Consultation
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Start a consultation from Today to begin recording.
                </p>
              )}
            </div>
          )}

          {/* Consent is not obtainable before the patient is known. Ticked with
              no patient, ScribeConsent returns early and records nothing, so
              the session would proceed on a consent that exists only in
              component state and against no chart at all. */}
          <ScribeConsent
            key={consentScope}
            patientId={encounterPatientId}
            consented={aiConsented}
            disabled={isListening || busy || !encounterPatientId}
            onConsented={(value, kind, version) => {
              setConsentConfirmation(value ? { at: new Date().toISOString(), version } : null);
              setAiConsented(value);
              aiConsentKindRef.current = kind;
            }}
          />

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="secondary">SOAP</Badge>
            <span>English note</span>
            <span aria-hidden="true">·</span>
            <span>Spoken language detected automatically</span>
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
              variant={isListening ? "destructive" : "medical"}
              size="lg"
              onClick={() => {
                if (isListening) {
                  toggleListening();
                  return;
                }
                if (recordingCountdown !== null) {
                  clearCountdown();
                  return;
                }
                startRecordingWithCountdown();
              }}
              disabled={!isListening && recordingCountdown === null && (!aiConsented || !encounterPatientId || !isSupported || busy || recovering)}
              className="gap-2 w-full min-h-11 sm:w-auto"
            >
              {isListening ? (
                <>
                  <MicOff className="w-5 h-5" />
                  Stop Recording
                </>
              ) : recordingCountdown !== null ? (
                <>Cancel ({recordingCountdown})</>
              ) : (
                <>
                  <Mic className="w-5 h-5" />
                  Start Recording
                </>
              )}
            </Button>

            {!isSupported && <p className="text-sm text-muted-foreground">Microphone capture is unavailable. You can type the transcript below.</p>}
            <PhotoNoteImport key={consentScope} patientId={encounterPatientId}
              disabled={!encounterPatientId || sessionStarted || !!generatedNote || busy}
              canRead={!!photoConsent}
              consentNotice={<ScribeConsent purpose="written-note" patientId={encounterPatientId} consented={!!photoConsent}
                onConsented={(value, _kind, version, confirmedAt) => setPhotoConsent(value ? { at: confirmedAt ?? new Date().toISOString(), version } : null)} />}
              onDraft={(draft, reviewedText, chiefComplaint) => {
                setImageDraft({ soap: draft, subject: writtenSubject(draft, reviewedText), chiefComplaint });
                setTranscript(reviewedText);
                setGeneratedNote(draft);
                setStructureIgnored(Object.keys(splitByHeadings(draft, activeSections.map(section => section.heading)).sections).length === 0);
                onNoteGenerated?.(draft);
                emitPilotMetric(user?.id, 'note_drafted', { sessionId: metricSession(), chars: draft.length });
              }} />
            {recordingCountdown !== null && (
              <div className="flex items-center gap-2 text-primary">
                <span className="text-2xl font-semibold tabular-nums">{recordingCountdown}</span>
                <span className="text-sm font-medium">Starting…</span>
              </div>
            )}

            {isListening && (
              <div className="flex items-center gap-2 text-destructive">
                <div className="size-3 rounded-full bg-destructive" />
                <span className="text-sm font-medium">Recording</span>
              </div>
            )}

            {isDrafting && (
              <Badge variant="secondary" className="gap-1">
                <Loader2 className="w-3 h-3 animate-spin" />
                Drafting note…
              </Badge>
            )}

            {isTranscribing && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />
                Transcribing recording…
              </div>
            )}
          </div>


          <p className="text-xs text-muted-foreground md:hidden">
            Recording uses this phone&apos;s microphone. It needs a tap on Start
            and a secure page (HTTPS). Safari will not grant the mic to a background tab.
          </p>

          {mode === 'server' && !isListening && (
            <p className="text-xs text-muted-foreground">
              {browserSupported
                ? 'Words appear as you speak, then the recording is transcribed for the note when you stop.'
                : 'Audio is recorded and transcribed when you stop.'}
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
                    <span className="block text-xs">
                      The recording is still here. Nothing has been lost.
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={retryTranscription}
                      disabled={isTranscribing}
                    >
                      Retry transcription
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}

          {audioTooLarge && (
            <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0 text-warning" />
              <span>
                That recording was longer than {maxRetainedMinutes} minutes and was not kept. The transcript
                is unaffected.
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
              <p className="text-xs text-muted-foreground">
                Live preview — the recording is transcribed when you stop
              </p>
              <p className="text-sm text-muted-foreground italic">
                {previewTranscript}
                {interimTranscript}
              </p>
            </div>
          )}

          {/* Retained recording */}
          {audioUrl && audio && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                <AudioLines className="w-4 h-4 text-primary" />
                Recording
                <span className="text-xs font-normal text-muted-foreground">
                  {formatDuration(audio.durationSeconds)}
                </span>
              </div>
              <audio controls src={audioUrl} className="w-full" />
              <p className="text-xs text-muted-foreground">
                Audio is discarded as soon as transcription succeeds and is never saved with the note.
              </p>
            </div>
          )}

          {/* Transcript */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Label htmlFor="transcript">Transcript</Label>
              <div className="flex items-center gap-2">
                {turns.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={() => setShowSpeakerEditor((v) => !v)}
                  >
                    {showSpeakerEditor ? "Hide speaker labels" : "Edit speaker labels"}
                  </Button>
                )}
              </div>
            </div>
            <Textarea
              id="transcript"
              disabled={!encounterPatientId || busy || isListening}
              value={transcript}
              onChange={(e) => {
                setTranscript(e.target.value);
                if (turns.length) setTurns([]);
                setSpeakerDraftApproved(false);
                if (generatedNote) setIsDraft(true);
              }}
              placeholder="Record the consultation or type your notes here. GPTDoc can turn your transcript or notes into structured clinical documentation."
              className="min-h-[160px] font-sans leading-7 md:text-base md:leading-7"
            />
            {showSpeakerEditor && turns.length > 0 && (
              <div className="rounded-lg border border-border p-4 max-h-[300px] overflow-y-auto">
                <TranscriptTurns
                  turns={turns}
                  onSpeakerChange={(index, speaker) => {
                    setTurns((prev) => prev.map((turn, i) => (i === index ? { ...turn, speaker } : turn)));
                    setSpeakerDraftApproved(false);
                    if (generatedNote) setIsDraft(true);
                  }}
                />
              </div>
            )}
            {!showSpeakerEditor && turns.length > 0 && (
              <div className="rounded-lg border border-border/60 bg-muted/20 p-3 max-h-[220px] overflow-y-auto">
                <TranscriptTurns turns={turns} showDisclaimer={false} />
              </div>
            )}
          </div>

          {generationStatus && (
            <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              {generationStatus}
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-3">
            {(awaitingSpeakerApproval || (transcript.trim() && !speakerDraftApproved)) && (
              <Button
                variant="medical"
                onClick={() => void handleApproveSpeakerDraft()}
                disabled={!transcript.trim() || busy || speakerDraftApproved}
                className="gap-2"
              >
                <CheckCircle2 className="w-4 h-4" />
                Approve speaker draft
              </Button>
            )}
            <Button
              variant={speakerDraftApproved ? "medical" : "outline"}
              onClick={() => handleGenerateNote()}
              disabled={!transcript.trim() || busy || !speakerDraftApproved}
              className="gap-2"
              title={!speakerDraftApproved ? "Approve the speaker draft before generating a SOAP note with OHIP diagnostic suggestions" : undefined}
            >
              {isGenerating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wand2 className="w-4 h-4" />
              )}
              Generate SOAP + OHIP suggestions
            </Button>
            <Button variant="outline" onClick={handleClear} disabled={recordingBusy || isDiarizing || isAttaching || recovering}>
              Clear
            </Button>
          </div>
          {speakerDraftApproved && (
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-success" />
              Speaker draft approved. SOAP generation is available.
            </p>
          )}
        </CardContent>
      </Card>}

      {/* Generated Note */}
      {(generatedNote || imageDraft) && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <CardTitle className="flex items-center gap-2">
                <FileText className="w-5 h-5" />
                Clinical Note
                {isDraft && (
                  <Badge variant="secondary" className="gap-1 font-normal">
                    <Radio className="w-3 h-3" />
                    Draft · regenerate before saving
                  </Badge>
                )}
              </CardTitle>
              <div className="flex items-center gap-2 flex-wrap justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowNotePreview(true)}
                >
                  View Note
                </Button>
                <Button
                  variant="medical"
                  size="sm"
                  onClick={handleAttach}
                  disabled={isAttaching || !!attachedId || !generatedNote.trim() || !user || isDraft || !encounterPatientId || !draftConsent}
                  className="gap-1"
                >
                  {isAttaching ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : attachedId ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  {attachedId ? "Saved" : "Save consultation"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRefineOpen(true)}
                  disabled={isDraft || busy}
                  className="gap-1"
                  title={isDraft ? "Finalise the note before revising it" : undefined}
                >
                  <Sparkles className="w-4 h-4" />
                  Revise
                </Button>
                <Button variant="outline" size="sm" onClick={handleCopy}>
                  {copied ? (
                    <>
                      <Check className="w-4 h-4 mr-1" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 mr-1" />
                      Copy
                    </>
                  )}
                </Button>
              </div>
            </div>
            {isDraft && (
              <p className="text-xs text-muted-foreground">
                Drafted from the encounter so far. Stop recording to finalise it before attaching.
              </p>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {attachmentLinkPending && attachedId && (
              <div role="alert" className="flex flex-col gap-3 rounded-lg border border-sun-ink/30 bg-sun-wash p-3 text-sm text-sun-ink sm:flex-row sm:items-center">
                <p className="min-w-0 flex-1">The note is saved in GPTDoc. Optional EMR linking is not configured for this consultation.</p>
                <Button type="button" size="sm" variant="outline" disabled={isAttaching} onClick={() => void retryAttachmentLink()}>
                  {isAttaching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                  Retry EMR link
                </Button>
              </div>
            )}
            {/* A toast disappears; this does not. The clinician needs to know
                the note in front of them is unstructured text for as long as
                it is on screen, not for four seconds after it arrived. */}
            {structureIgnored && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-destructive" />
                <p>
                  The model did not use the{" "}
                  <span className="font-medium">SOAP</span> headings, so
                  this note has not been split into sections. It is shown exactly as written — read
                  it before attaching, and regenerate if it is not usable.
                </p>
              </div>
            )}
            <p className="text-sm text-muted-foreground">{imageDraft ? 'Review and edit this draft before saving.' : 'Suggested codes - verify before billing'}</p>
            <Textarea aria-label="Generated clinical note" value={generatedNote}
              className="min-h-[240px] font-sans leading-7 md:text-base md:leading-7"
              onChange={(event) => {
                const text = event.target.value;
                setGeneratedNote(text);
                setAttachedId(null);
                setAttachmentLinkPending(false);
                setStructureIgnored(Object.keys(splitByHeadings(text, activeSections.map(section => section.heading)).sections).length === 0);
                onNoteGenerated?.(text);
              }} />
            <NoteRefineDialog
              fromImage={!!imageDraft}
              open={refineOpen}
              onOpenChange={setRefineOpen}
              note={generatedNote}
              transcript={transcript}
              patientId={encounterPatientId}
              onApply={(revised) => {
                // A revision replaces an attached note's text on screen only —
                // it does not rewrite the stored row, so the note has to be
                // attached again deliberately rather than silently diverging
                // from what is in the chart.
                setGeneratedNote(imageDraft ? revised : withScribeConsentLine(revised, generatedNote));
                setAttachedId(null);
                setAttachmentLinkPending(false);
                setStructureIgnored(
                  Object.keys(
                    splitByHeadings(revised, activeSections.map((s) => s.heading)).sections,
                  ).length === 0,
                );
                onNoteGenerated?.(revised);
              }}
            />
          </CardContent>
        </Card>
      )}

      <Dialog open={showNotePreview} onOpenChange={setShowNotePreview}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Clinical Note</DialogTitle>
            <DialogDescription>Full note preview. Suggested codes - verify before billing.</DialogDescription>
          </DialogHeader>
          <pre className="whitespace-pre-wrap rounded-lg border border-border bg-muted/30 p-4 text-sm leading-relaxed">{generatedNote}</pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}
