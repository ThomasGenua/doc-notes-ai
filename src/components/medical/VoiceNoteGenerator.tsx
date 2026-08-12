import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Mic, MicOff, Wand2, FileText, AlertCircle, Copy, Check, Loader2, Sparkles, Radio, Save, Users, AudioLines } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import { useLiveSoapDraft } from "@/hooks/useLiveSoapDraft";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { TranscriptTurns } from "./TranscriptTurns";
import { NoteGroundingPanel } from "./NoteGroundingPanel";
import { formatChartContext } from "@/lib/chartContext";
import { extractSoapNote, formatDuration, normalizeTurns, turnsToJson, turnsToPrompt } from "@/lib/scribe";
import type { TranscriptTurn } from "@/types/medical";

interface PatientContext {
  id?: string;
  name?: string;
  age?: number;
  allergies?: string[];
  medications?: string[];
  problems?: string[];
}

interface VoiceNoteGeneratorProps {
  patientContext?: PatientContext;
  onNoteGenerated?: (note: string) => void;
  onAttached?: (noteId: string) => void;
}

export function VoiceNoteGenerator({ patientContext, onNoteGenerated, onAttached }: VoiceNoteGeneratorProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [transcript, setTranscript] = useState("");
  const [generatedNote, setGeneratedNote] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [ambientMode, setAmbientMode] = useState(false);
  const [codes, setCodes] = useState<{ icd10: any[]; cpt: any[] } | null>(null);
  const [isCoding, setIsCoding] = useState(false);
  const [isAttaching, setIsAttaching] = useState(false);
  const [attachedId, setAttachedId] = useState<string | null>(null);
  const [turns, setTurns] = useState<TranscriptTurn[]>([]);
  const [isDiarizing, setIsDiarizing] = useState(false);
  /** True while the visible note came from a mid-encounter draft rather than a final pass. */
  const [isDraft, setIsDraft] = useState(false);
  const wasListeningRef = useRef(false);
  const pendingAmbientRef = useRef(false);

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
    maxRetainedMinutes,
    error: dictationError,
    toggleListening,
    clearTranscript,
    clearAudio,
  } = useVoiceDictation({ retainAudio: true, patientId: patientContext?.id ?? null });

  // Parse SOAP sections out of the generated note
  const parseSoap = (note: string) => {
    const section = (key: string) => {
      const re = new RegExp(`${key}:\\s*([\\s\\S]*?)(?=\\n(?:SUBJECTIVE|OBJECTIVE|ASSESSMENT|PLAN):|$)`, "i");
      return note.match(re)?.[1]?.trim() ?? "";
    };
    return {
      subjective: section("SUBJECTIVE"),
      assessment: section("ASSESSMENT"),
      plan: section("PLAN"),
    };
  };

  // Object URL for the retained recording, revoked when it is replaced so a
  // long clinic session does not leak a blob per encounter.
  const audioUrl = useMemo(() => (audio ? URL.createObjectURL(audio.blob) : null), [audio]);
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

  const handleAttach = async () => {
    if (!user || !generatedNote) return;
    setIsAttaching(true);
    try {
      const { subjective, assessment, plan } = parseSoap(generatedNote);
      const icdSummary = codes?.icd10?.length
        ? `\n\nICD-10: ${codes.icd10.map((c: any) => `${c.code} ${c.description}`).join("; ")}`
        : "";
      const cptSummary = codes?.cpt?.length
        ? `\nCPT: ${codes.cpt.map((c: any) => `${c.code} ${c.description}`).join("; ")}`
        : "";

      const uploaded = await uploadAudio();

      const { data, error } = await supabase.from("patient_notes").insert({
        physician_id: user.id,
        patient_id: patientContext?.id ?? null,
        patient_name: patientContext?.name ?? "Voice encounter",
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
      }).select("id").single();
      if (error) throw error;
      setAttachedId(data.id);
      onAttached?.(data.id);
      toast({
        title: "Attached to encounter",
        description: audio && !uploaded
          ? "SOAP note and transcript saved. The recording could not be stored."
          : "SOAP note saved with transcript" + (uploaded ? ", recording" : "") + " and codes.",
        variant: audio && !uploaded ? "destructive" : undefined,
      });
    } catch (e) {
      console.error("attach error", e);
      toast({ title: "Could not attach", description: e instanceof Error ? e.message : "Try again.", variant: "destructive" });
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
      const { data, error } = await supabase.functions.invoke('diarize-transcript', {
        body: { transcript: text, patientId: patientContext?.id ?? null },
      });
      if (error) throw error;
      const parsed = normalizeTurns(data);
      setTurns(parsed);
      return parsed;
    } catch (e) {
      // Diarization is an aid, not a prerequisite — the note is still generated
      // from the flat transcript if speaker splitting fails.
      console.warn('diarization failed', e);
      return [];
    } finally {
      setIsDiarizing(false);
    }
  }, [patientContext?.id]);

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

  const handleGenerateNote = useCallback(async (textOverride?: string, turnsOverride?: TranscriptTurn[]) => {
    const text = (textOverride ?? transcript).trim();
    if (!text) {
      toast({
        title: "No transcript",
        description: "Please record or enter a transcript first.",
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
        body: { transcript: promptText, patientContext },
      });

      if (error) throw error;

      const soapNote = extractSoapNote(data);
      if (soapNote) {
        setGeneratedNote(soapNote);
        setIsDraft(false);
        setAttachedId(null);
        onNoteGenerated?.(soapNote);
        toast({
          title: "SOAP Note Generated",
          description: "AI has converted your transcript to a structured note.",
        });
        // Auto-fetch coding suggestions in ambient mode
        if (ambientMode) {
          setIsCoding(true);
          try {
            const { data: cd } = await supabase.functions.invoke('ai-coding-suggestions', {
              body: { noteText: soapNote, patientId: patientContext?.id ?? null },
            });
            if (cd?.icd10 || cd?.cpt) setCodes({ icd10: cd.icd10 ?? [], cpt: cd.cpt ?? [] });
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
        title: "Generation Failed",
        description: "Could not generate SOAP note. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsGenerating(false);
    }
  }, [ambientMode, onNoteGenerated, patientContext, toast, transcript, turns]);

  /**
   * Mid-encounter drafts. Marked as provisional so a clinician does not mistake
   * a partial note for the finished one; the pass that runs on stop replaces it
   * and clears the badge.
   */
  const { isDrafting, reset: resetDraft } = useLiveSoapDraft({
    transcript,
    active: isListening && ambientMode,
    patientContext,
    onDraft: useCallback((soapNote: string) => {
      setGeneratedNote(soapNote);
      setIsDraft(true);
      setAttachedId(null);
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
      const parsed = await runDiarization(transcript);
      await handleGenerateNote(transcript, parsed);
    })();
  }, [isListening, isTranscribing, liveTranscript, transcript, runDiarization, handleGenerateNote]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(generatedNote);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast({ title: "Copied to clipboard" });
  };

  const handleClear = () => {
    setTranscript("");
    setGeneratedNote("");
    setCodes(null);
    setAttachedId(null);
    setTurns([]);
    setIsDraft(false);
    clearAudio();
    resetDraft();
  };

  if (!isSupported) {
    return (
      <Card className="border-warning bg-warning dark:bg-warning/10">
        <CardContent className="p-6">
          <div className="flex items-center gap-3 text-warning">
            <AlertCircle className="w-5 h-5" />
            <p>Voice dictation is not supported in this browser. Please use Chrome or Edge.</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const busy = isGenerating || isDiarizing || isTranscribing;

  return (
    <div className="space-y-4">
      {/* Recording Section */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2">
            <Mic className="w-5 h-5" />
            Voice-to-Note Generator
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Patient Context */}
          {patientContext?.name && (
            <div className="p-3 bg-muted rounded-lg text-sm">
              <span className="font-medium">Patient Context:</span> {patientContext.name}
              {patientContext.age && ` (${patientContext.age}y)`}
            </div>
          )}

          {/* Ambient Mode Toggle */}
          <div className="flex items-center justify-between rounded-lg border border-primary/20 bg-primary/5 p-3">
            <div className="flex items-start gap-3">
              <Radio className={`w-5 h-5 mt-0.5 ${ambientMode ? "text-primary" : "text-muted-foreground"}`} />
              <div>
                <Label className="text-sm font-medium cursor-pointer">Ambient scribe mode</Label>
                <p className="text-xs text-muted-foreground">
                  Drafts the note as you talk, then identifies speakers and finalises it with ICD/CPT codes when you stop.
                </p>
              </div>
            </div>
            <Switch checked={ambientMode} onCheckedChange={setAmbientMode} />
          </div>

          {/* Recording Controls */}
          <div className="flex items-center gap-3 flex-wrap">
            <Button
              variant={isListening ? "destructive" : "medical"}
              size="lg"
              onClick={toggleListening}
              className="gap-2"
            >
              {isListening ? (
                <>
                  <MicOff className="w-5 h-5" />
                  Stop Recording
                </>
              ) : (
                <>
                  <Mic className="w-5 h-5" />
                  Start Recording
                </>
              )}
            </Button>

            {isListening && (
              <div className="flex items-center gap-2 text-destructive">
                <div className="w-3 h-3 bg-destructive rounded-full animate-pulse" />
                <span className="text-sm font-medium">Recording...</span>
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
              <span>{dictationError}</span>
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
                Saved with the note when you attach it, so the note can be checked against what was said.
              </p>
            </div>
          )}

          {/* Transcript */}
          <Tabs defaultValue="raw" className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Label>Transcript</Label>
              <div className="flex items-center gap-2">
                <TabsList className="h-8">
                  <TabsTrigger value="raw" className="text-xs">Raw</TabsTrigger>
                  <TabsTrigger value="speakers" className="text-xs gap-1">
                    <Users className="w-3 h-3" />
                    Speakers
                    {turns.length > 0 && <span className="text-muted-foreground">({turns.length})</span>}
                  </TabsTrigger>
                </TabsList>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleDiarize}
                  disabled={!transcript.trim() || isDiarizing || isListening}
                  className="gap-1 h-8"
                >
                  {isDiarizing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Users className="w-3 h-3" />}
                  Identify speakers
                </Button>
              </div>
            </div>

            <TabsContent value="raw" className="mt-0">
              <Textarea
                id="transcript"
                value={transcript}
                onChange={(e) => {
                  setTranscript(e.target.value);
                  // Turns describe the text they were derived from; once it is
                  // edited they no longer do.
                  if (turns.length) setTurns([]);
                }}
                placeholder="Speak or type the encounter notes here..."
                className="min-h-[150px]"
              />
            </TabsContent>

            <TabsContent value="speakers" className="mt-0">
              {turns.length > 0 ? (
                <div className="rounded-lg border border-border p-4 max-h-[300px] overflow-y-auto">
                  <TranscriptTurns turns={turns} />
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  {isDiarizing
                    ? "Identifying speakers…"
                    : "No speaker turns yet. Use \"Identify speakers\", or turn on ambient mode to do it automatically."}
                </div>
              )}
            </TabsContent>
          </Tabs>

          {/* Actions */}
          <div className="flex items-center gap-3">
            <Button
              variant="medical"
              onClick={() => handleGenerateNote()}
              disabled={!transcript.trim() || busy}
              className="gap-2"
            >
              {isGenerating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wand2 className="w-4 h-4" />
              )}
              Generate SOAP Note
            </Button>
            <Button variant="outline" onClick={handleClear}>
              Clear
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Generated Note */}
      {generatedNote && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <CardTitle className="flex items-center gap-2">
                <FileText className="w-5 h-5" />
                Generated SOAP Note
                {isDraft && (
                  <Badge variant="secondary" className="gap-1 font-normal">
                    <Radio className="w-3 h-3" />
                    Live draft
                  </Badge>
                )}
              </CardTitle>
              <div className="flex items-center gap-2">
                <Button
                  variant="medical"
                  size="sm"
                  onClick={handleAttach}
                  disabled={isAttaching || !!attachedId || !user || isDraft}
                  className="gap-1"
                >
                  {isAttaching ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : attachedId ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  {attachedId ? "Attached" : "Attach to encounter"}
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
          <CardContent>
            <div className="bg-muted p-4 rounded-lg">
              <pre className="whitespace-pre-wrap text-sm font-mono leading-relaxed">
                {generatedNote}
              </pre>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Immediately under the note, and above the coding suggestions: whether
          the note says something that was never said is a question to settle
          before anything downstream is built on it. */}
      {generatedNote && transcript.trim() && (
        <NoteGroundingPanel
          transcript={transcript}
          note={generatedNote}
          chartContext={formatChartContext(patientContext)}
          patientId={patientContext?.id ?? null}
        />
      )}

      {(isCoding || codes) && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="w-4 h-4 text-primary" />
              AI coding suggestions
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {isCoding && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />
                Analyzing for ICD-10 and CPT codes…
              </div>
            )}
            {codes && (
              <>
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-2">ICD-10</div>
                  <div className="flex flex-wrap gap-2">
                    {codes.icd10.length === 0 ? (
                      <span className="text-sm text-muted-foreground">None suggested.</span>
                    ) : codes.icd10.map((c: any, i: number) => (
                      <Badge key={i} variant="secondary" className="font-mono">
                        {c.code} — {c.description}
                      </Badge>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-2">CPT</div>
                  <div className="flex flex-wrap gap-2">
                    {codes.cpt.length === 0 ? (
                      <span className="text-sm text-muted-foreground">None suggested.</span>
                    ) : codes.cpt.map((c: any, i: number) => (
                      <Badge key={i} variant="outline" className="font-mono">
                        {c.code} — {c.description}
                      </Badge>
                    ))}
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
