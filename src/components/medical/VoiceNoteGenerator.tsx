import { useState, useEffect, useRef } from "react";
import { Mic, MicOff, Wand2, FileText, AlertCircle, Copy, Check, Loader2, Sparkles, Radio, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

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
  const wasListeningRef = useRef(false);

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
      const { data, error } = await supabase.from("patient_notes").insert({
        physician_id: user.id,
        patient_id: patientContext?.id ?? null,
        patient_name: patientContext?.name ?? "Voice encounter",
        chief_complaint: subjective.split("\n")[0]?.slice(0, 200) ?? null,
        notes: generatedNote,
        diagnosis: (assessment + icdSummary + cptSummary).trim() || null,
        treatment_plan: plan || null,
      }).select("id").single();
      if (error) throw error;
      setAttachedId(data.id);
      onAttached?.(data.id);
      toast({ title: "Attached to encounter", description: "SOAP note saved with codes." });
    } catch (e) {
      console.error("attach error", e);
      toast({ title: "Could not attach", description: e instanceof Error ? e.message : "Try again.", variant: "destructive" });
    } finally {
      setIsAttaching(false);
    }
  };

  const {
    isListening,
    transcript: liveTranscript,
    interimTranscript,
    isSupported,
    toggleListening,
    clearTranscript,
  } = useVoiceDictation();

  // Append live transcript
  useEffect(() => {
    if (liveTranscript) {
      setTranscript(prev => prev + (prev && !prev.endsWith(' ') ? ' ' : '') + liveTranscript);
      clearTranscript();
    }
  }, [liveTranscript, clearTranscript]);

  const handleGenerateNote = async (textOverride?: string) => {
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
      const { data, error } = await supabase.functions.invoke('voice-to-note', {
        body: { transcript: text, patientContext },
      });

      if (error) throw error;

      if (data?.soapNote) {
        setGeneratedNote(data.soapNote);
        setAttachedId(null);
        onNoteGenerated?.(data.soapNote);
        toast({
          title: "SOAP Note Generated",
          description: "AI has converted your transcript to a structured note.",
        });
        // Auto-fetch coding suggestions in ambient mode
        if (ambientMode) {
          setIsCoding(true);
          try {
            const { data: cd } = await supabase.functions.invoke('ai-coding-suggestions', {
              body: { noteText: data.soapNote },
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
  };

  // Ambient mode: when recording stops, auto-generate
  useEffect(() => {
    if (wasListeningRef.current && !isListening && ambientMode && transcript.trim()) {
      handleGenerateNote(transcript);
    }
    wasListeningRef.current = isListening;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isListening, ambientMode]);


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
  };

  if (!isSupported) {
    return (
      <Card className="border-yellow-200 bg-yellow-50 dark:bg-yellow-950/20">
        <CardContent className="p-6">
          <div className="flex items-center gap-3 text-yellow-700 dark:text-yellow-400">
            <AlertCircle className="w-5 h-5" />
            <p>Voice dictation is not supported in this browser. Please use Chrome or Edge.</p>
          </div>
        </CardContent>
      </Card>
    );
  }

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
                  When you stop recording, auto-generate the SOAP note and ICD/CPT codes.
                </p>
              </div>
            </div>
            <Switch checked={ambientMode} onCheckedChange={setAmbientMode} />
          </div>

          {/* Recording Controls */}
          <div className="flex items-center gap-3">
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
          </div>

          {/* Live Interim */}
          {isListening && interimTranscript && (
            <div className="p-3 bg-primary/5 border border-primary/20 rounded-lg">
              <p className="text-sm text-muted-foreground italic">"{interimTranscript}"</p>
            </div>
          )}

          {/* Transcript Area */}
          <div className="space-y-2">
            <Label htmlFor="transcript">Transcript</Label>
            <Textarea
              id="transcript"
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder="Speak or type the encounter notes here..."
              className="min-h-[150px]"
            />
          </div>

          {/* Actions */}
          <div className="flex items-center gap-3">
            <Button
              variant="medical"
              onClick={() => handleGenerateNote()}
              disabled={!transcript.trim() || isGenerating}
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
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <FileText className="w-5 h-5" />
                Generated SOAP Note
              </CardTitle>
              <div className="flex items-center gap-2">
                <Button
                  variant="medical"
                  size="sm"
                  onClick={handleAttach}
                  disabled={isAttaching || !!attachedId || !user}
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
