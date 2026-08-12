import { useState, useRef, useEffect } from "react";
import { Send, Sparkles, User, Bot, Loader2, Mic, MicOff, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ChatMessage, Patient } from "@/types/medical";
import { useVoiceDictation } from "@/hooks/useVoiceDictation";
import type { ChatPatientContext } from "@/hooks/useMedicalChat";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface ChatViewProps {
  messages: ChatMessage[];
  onSendMessage: (message: string, patientContext?: ChatPatientContext | null) => void;
  isLoading: boolean;
  error?: string | null;
  patients?: Patient[];
}

/** Sentinel for the Select, which cannot hold an empty string value. */
const NO_PATIENT = "__none__";

const quickPrompts = [
  "Differential diagnosis for chest pain",
  "Drug interactions check",
  "Treatment guidelines for hypertension",
  "Lab result interpretation",
];

export function ChatView({ messages, onSendMessage, isLoading, error, patients = [] }: ChatViewProps) {
  const [input, setInput] = useState("");
  // Defaults to none, and is never inferred from a record open elsewhere in
  // the app. Naming a patient here records a disclosure of their information
  // to a third party, so it has to be a choice the clinician made.
  const [patientId, setPatientId] = useState<string>(NO_PATIENT);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  // Browser recognition is enough here and a round trip is not worth it: this
  // dictates a question into a text box the clinician reads back before
  // sending, and nothing it produces becomes part of a clinical record.
  const { isListening, fullTranscript, isSupported, toggleListening, clearTranscript } =
    useVoiceDictation({ authoritative: 'browser' });

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (fullTranscript) {
      setInput(prev => prev + fullTranscript);
      clearTranscript();
    }
  }, [fullTranscript, clearTranscript]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (input.trim() && !isLoading) {
      const patient = patients.find(p => p.id === patientId);
      onSendMessage(
        input.trim(),
        patient ? { id: patient.id, name: `${patient.firstName} ${patient.lastName}` } : null,
      );
      setInput("");
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto p-6 space-y-6 scrollbar-thin">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center animate-fade-in">
            <div className="w-16 h-16 rounded-2xl bg-accent flex items-center justify-center mb-6">
              <Sparkles className="w-8 h-8 text-primary" />
            </div>
            <h2 className="text-2xl font-semibold text-foreground mb-2">How can I assist you today?</h2>
            <p className="text-muted-foreground max-w-md mb-8">Ask me about diagnoses, treatment options, drug interactions, or any clinical questions.</p>
            <div className="flex flex-wrap gap-2 justify-center max-w-lg">
              {quickPrompts.map((prompt) => (
                <button key={prompt} onClick={() => onSendMessage(prompt)} className="px-4 py-2 text-sm bg-card border border-border rounded-full hover:bg-accent hover:border-primary/30 transition-all duration-200">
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
                <p className="text-sm leading-relaxed whitespace-pre-wrap">{message.content}</p>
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
        {/* Chart content pasted into this box is transmitted to a third-party
            model. Naming the patient it concerns is what lets that disclosure
            be recorded against them; leaving it unset records the disclosure
            with no patient rather than guessing at one. */}
        {patients.length > 0 && (
          <div className="max-w-4xl mx-auto mb-3 flex items-center gap-2 flex-wrap">
            <label className="text-xs text-muted-foreground">About patient</label>
            <Select value={patientId} onValueChange={setPatientId}>
              <SelectTrigger className="w-64 h-8 text-xs">
                <SelectValue placeholder="Not about a specific patient" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_PATIENT}>Not about a specific patient</SelectItem>
                {patients.map(p => (
                  <SelectItem key={p.id} value={p.id}>{p.firstName} {p.lastName}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground">
              Recorded in the disclosure log when set.
            </span>
          </div>
        )}
        <form onSubmit={handleSubmit} className="flex gap-3 items-end max-w-4xl mx-auto">
          <div className="flex-1 relative">
            <Textarea ref={null} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={handleKeyDown} placeholder="Ask a clinical question..." className="min-h-[52px] max-h-32 resize-none pr-4 bg-background border-border focus:border-primary" rows={1} />
          </div>
          {isSupported && (
            <Button type="button" variant={isListening ? "destructive" : "outline"} size="icon" className="h-[52px] w-[52px] flex-shrink-0" onClick={toggleListening}>
              {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </Button>
          )}
          <Button type="submit" variant="medical" size="icon" className="h-[52px] w-[52px] flex-shrink-0" disabled={!input.trim() || isLoading}>
            <Send className="w-5 h-5" />
          </Button>
        </form>
        <p className="text-xs text-muted-foreground text-center mt-3">
          {isListening ? "Listening... Speak now" : "AI responses are for reference only. Always verify with clinical guidelines."}
        </p>
      </div>
    </div>
  );
}
