import { useState, useRef, useEffect } from "react";
import { Send, Sparkles, User, Bot, Loader2, Mic, MicOff, AlertCircle, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ChatMessage, Patient, PatientNote } from "@/types/medical";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import type { ChatAttachment, ChatConsultationContext, ChatPatientContext } from "@/hooks/useMedicalChat";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import ReactMarkdown from "react-markdown";

interface ChatViewProps {
  messages: ChatMessage[];
  onSendMessage: (
    message: string,
    patientContext?: ChatPatientContext | null,
    consultationContext?: ChatConsultationContext | null,
    attachments?: ChatAttachment[],
  ) => void;
  isLoading: boolean;
  error?: string | null;
  patients?: Patient[];
  notes?: PatientNote[];
  consultationContext?: ChatConsultationContext | null;
}

const NO_PATIENT = "__none__";
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"]);

const quickPrompts = [
  "What are the key clinical issues in this consultation?",
  "Summarize the symptoms described.",
  "What additional history might clarify the presentation?",
  "Differential considerations based on the documented findings",
];

export function ChatView({
  messages,
  onSendMessage,
  isLoading,
  error,
  patients = [],
  notes = [],
  consultationContext = null,
}: ChatViewProps) {
  const [input, setInput] = useState("");
  const [patientId, setPatientId] = useState<string>(NO_PATIENT);
  const [pendingFiles, setPendingFiles] = useState<ChatAttachment[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<string>("__none__");
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const { isListening, fullTranscript, isSupported, toggleListening, clearTranscript } =
    useVoiceDictation({ authoritative: 'browser' });
  const liveAvailable = Boolean(consultationContext);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (fullTranscript) {
      setInput(prev => prev + fullTranscript);
      clearTranscript();
    }
  }, [fullTranscript, clearTranscript]);

  // Prefer an explicit consultation pick. Live encounter is only used when
  // the clinician chooses "Current consultation" — never force-lock the menu.
  useEffect(() => {
    if (liveAvailable && selectedNoteId === "__none__") {
      setSelectedNoteId("__live__");
    }
    if (!liveAvailable && selectedNoteId === "__live__") {
      setSelectedNoteId("__none__");
    }
  }, [liveAvailable, selectedNoteId]);

  const selectedNote = notes.find((n) => n.id === selectedNoteId) ?? null;
  const effectiveContext: ChatConsultationContext | null =
    selectedNoteId === "__live__" && consultationContext
      ? consultationContext
      : selectedNote
        ? {
            patientId: selectedNote.patientId,
            patientName: selectedNote.patientName,
            transcript: selectedNote.transcript,
            clinicalNote: selectedNote.notes,
            doctorNotes: selectedNote.diagnosis,
          }
        : null;
  const activePrompts = effectiveContext
    ? [
        "What are the key clinical issues in this consultation?",
        "Summarize the symptoms described.",
        "What additional history might clarify the presentation?",
        "Differential considerations based on the documented findings",
      ]
    : [
        "How should I structure a focused history for a new consult?",
        "What documentation should I include in a SOAP note?",
        "What red-flag symptoms warrant urgent evaluation?",
        "How can I phrase a clear assessment and plan?",
      ];


  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    setFileError(null);
    const next: ChatAttachment[] = [...pendingFiles];
    for (const file of Array.from(fileList)) {
      if (next.length >= 4) {
        setFileError("You can attach up to 4 files.");
        break;
      }
      if (!ALLOWED_TYPES.has(file.type)) {
        setFileError("Use JPEG, PNG, WebP, GIF, or PDF only.");
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        setFileError("Each file must be 4 MB or smaller.");
        continue;
      }
      try {
        const dataBase64 = await readFileAsBase64(file);
        next.push({ mediaType: file.type, dataBase64, name: file.name });
      } catch {
        setFileError("A file could not be read. Try attaching it again.");
      }
    }
    setPendingFiles(next);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if ((!input.trim() && pendingFiles.length === 0) || isLoading) return;
    const patient = patients.find(p => p.id === patientId);
    onSendMessage(
      input.trim(),
      patient ? { id: patient.id, name: `${patient.firstName} ${patient.lastName}` } : null,
      effectiveContext,
      pendingFiles.length ? pendingFiles : undefined,
    );
    setInput("");
    setPendingFiles([]);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="border-b border-border bg-muted/40 px-6 py-3 text-sm text-muted-foreground">
        Medical guidance only. This assistant is not a care pathway and not an EMR. It does not record a decision or write to a chart.
      </div>
      <div className="flex-1 overflow-y-auto p-6 space-y-6 scrollbar-thin">
        {effectiveContext && (
          <div className="rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm">
            <p className="font-medium text-foreground">Asking about this consultation</p>
            <p className="mt-1 text-muted-foreground">
              {selectedNote
                ? `Consultation - ${(selectedNote.chiefComplaint || "Clinical note").slice(0, 80)} - ${selectedNote.updatedAt.toLocaleDateString()}`
                : ([effectiveContext.patientName, effectiveContext.patientReference]
                    .filter(Boolean)
                    .join(" - ") || "Current consultation")}
              {effectiveContext.transcript ? " - transcript available" : ""}
              {effectiveContext.clinicalNote ? " - clinical note available" : ""}
            </p>
          </div>
        )}
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center animate-fade-in">
            <div className="w-16 h-16 rounded-2xl bg-accent flex items-center justify-center mb-6">
              <Sparkles className="w-8 h-8 text-primary" />
            </div>
            <h2 className="text-2xl font-semibold text-foreground mb-2">GPTDoc clinical AI Assistant</h2>
            <p className="text-muted-foreground max-w-md mb-8">
              Medical guidance only — not a care pathway and not an EMR. Ask clinical questions. Non-clinical requests are declined. Inside a consultation, the assistant can use that encounter’s transcript and note.
            </p>
            <div className="flex flex-wrap gap-2 justify-center max-w-lg">
              {activePrompts.map((prompt) => (
                <button key={prompt} onClick={() => onSendMessage(prompt, null, effectiveContext)} className="px-4 py-2 text-sm bg-card border border-border rounded-full hover:bg-accent hover:border-primary/30 transition-all duration-200">
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message, index) => (
            <div key={message.id} className={cn("flex gap-4 animate-fade-in", message.role === "user" ? "flex-row-reverse" : "")} style={{ animationDelay: `${index * 50}ms` }}>
              <div className={cn("w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0", message.role === "user" ? "bg-primary text-primary-foreground" : "bg-accent text-accent-foreground")}>
                {message.role === "user" ? <User className="w-5 h-5" /> : <Bot className="w-5 h-5" />}
              </div>
              <div className={cn("flex-1 max-w-2xl px-5 py-4 rounded-2xl", message.role === "user" ? "bg-primary text-primary-foreground ml-auto" : "bg-card border border-border shadow-card")}>
                {message.role === "assistant" ? (
                  <div className="prose prose-sm dark:prose-invert max-w-none text-sm leading-relaxed prose-p:my-2 prose-ul:my-2 prose-ol:my-2 prose-li:my-0.5 prose-headings:my-3 prose-headings:text-foreground prose-p:text-foreground prose-li:text-foreground prose-strong:text-foreground prose-strong:font-semibold">
                    <ReactMarkdown
                      components={{
                        a: ({ href, children }) => (
                          href && /^(https?:|mailto:)/i.test(href) ? (
                            <a href={href} target="_blank" rel="noreferrer noopener" className="text-primary underline underline-offset-2">
                              {children}
                            </a>
                          ) : (
                            <span>{children}</span>
                          )
                        ),
                      }}
                    >
                      {message.content}
                    </ReactMarkdown>
                  </div>
                ) : (
                  <p className="text-sm leading-relaxed whitespace-pre-wrap">{message.content}</p>
                )}
                <p className={cn("text-xs mt-3", message.role === "user" ? "text-primary-foreground/70" : "text-muted-foreground")}>
                  {message.timestamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </p>
              </div>
            </div>
          ))
        )}
        {isLoading && (
          <div className="flex gap-4 animate-fade-in">
            <div className="w-10 h-10 rounded-xl bg-accent flex items-center justify-center">
              <Loader2 className="w-5 h-5 text-primary animate-spin" />
            </div>
            <div className="bg-card border border-border rounded-2xl px-5 py-4 shadow-card">
              <div className="flex gap-1">
                <div className="w-2 h-2 rounded-full bg-muted-foreground animate-pulse-soft" />
                <div className="w-2 h-2 rounded-full bg-muted-foreground animate-pulse-soft" style={{ animationDelay: "0.2s" }} />
                <div className="w-2 h-2 rounded-full bg-muted-foreground animate-pulse-soft" style={{ animationDelay: "0.4s" }} />
              </div>
            </div>
          </div>
        )}
        {error && (
          <div className="flex items-center gap-2 p-4 bg-destructive/10 border border-destructive/20 rounded-xl text-destructive">
            <AlertCircle className="w-5 h-5" />
            <span className="text-sm">{error}</span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="border-t border-border bg-card p-4">
        <div className="max-w-4xl mx-auto mb-3 flex items-center gap-2 flex-wrap">
          <label id="chat-context-label" className="text-xs text-muted-foreground">Ask about</label>
          <Select
            value={selectedNoteId}
            onValueChange={(value) => setSelectedNoteId(value)}
          >
            <SelectTrigger aria-labelledby="chat-context-label" className="w-full sm:w-80 h-8 text-xs">
              <SelectValue placeholder="Choose a consultation" />
            </SelectTrigger>
            <SelectContent>
              {liveAvailable && (
                <SelectItem value="__live__">Current consultation</SelectItem>
              )}
              <SelectItem value="__none__">General clinical question</SelectItem>
              {notes.length === 0 ? (
                <SelectItem value="__empty__" disabled>
                  No consultations yet
                </SelectItem>
              ) : (
                notes.map((note) => (
                  <SelectItem key={note.id} value={note.id}>
                    {`Consultation - ${(note.chiefComplaint || "Clinical note").slice(0, 48)} - ${note.updatedAt.toLocaleDateString()}`}
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
        </div>
        {pendingFiles.length > 0 && (
          <div className="max-w-4xl mx-auto mb-2 flex flex-wrap gap-2">
            {pendingFiles.map((file, index) => (
              <span key={`${file.name}-${index}`} className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-3 py-1 text-xs">
                {file.name || file.mediaType}
                <button type="button" aria-label="Remove attachment" onClick={() => setPendingFiles((list) => list.filter((_, i) => i !== index))}>
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        {(fileError) && <p className="max-w-4xl mx-auto mb-2 text-xs text-destructive">{fileError}</p>}
        <form onSubmit={handleSubmit} className="flex gap-3 items-end max-w-4xl mx-auto">
          <div className="flex-1 relative">
            <Textarea value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={handleKeyDown} placeholder="Ask a clinical question..." className="min-h-[52px] max-h-32 resize-none pr-4 bg-background border-border focus:border-primary" rows={1} />
          </div>
          <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" className="hidden" multiple onChange={(e) => void handleFiles(e.target.files)} />
          <Button type="button" variant="outline" size="icon" className="h-[52px] w-[52px] flex-shrink-0" onClick={() => fileInputRef.current?.click()} aria-label="Attach clinical image or PDF">
            <Paperclip className="w-5 h-5" />
          </Button>
          {isSupported && (
            <Button type="button" variant={isListening ? "destructive" : "outline"} size="icon" className="h-[52px] w-[52px] flex-shrink-0" onClick={toggleListening} aria-label={isListening ? "Stop dictating" : "Dictate the question"} aria-pressed={isListening}>
              {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </Button>
          )}
          <Button type="submit" variant="medical" size="icon" className="h-[52px] w-[52px] flex-shrink-0" disabled={(!input.trim() && pendingFiles.length === 0) || isLoading} aria-label="Send question">
            <Send className="w-5 h-5" />
          </Button>
        </form>
        <p className="text-xs text-muted-foreground text-center mt-3">
          {isListening ? "Listening... Speak now" : "Clinical decision support only. Verify against guidelines. Medical questions only."}
        </p>
      </div>
    </div>
  );
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
