import { useState, useRef, useEffect } from "react";
import { Send, User, Bot, Loader2, UserCircle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ChatMessage } from "@/types/medical";
import { cn } from "@/lib/utils";

interface PatientContext {
  id: string;
  name: string;
  age?: number;
  gender?: string;
  allergies?: string[];
  medications?: string[];
  problems?: string[];
  recentLabs?: string[];
}

interface PatientContextChatProps {
  messages: ChatMessage[];
  onSendMessage: (message: string, patientContext?: PatientContext) => void;
  isLoading: boolean;
  error?: string | null;
  selectedPatient?: PatientContext | null;
  onClearPatient?: () => void;
}

const contextPrompts = [
  "What medication adjustments would you recommend?",
  "Are there any drug interactions I should be aware of?",
  "What labs should I order for this patient?",
  "Suggest a treatment plan for their conditions",
];

export function PatientContextChat({
  messages,
  onSendMessage,
  isLoading,
  error,
  selectedPatient,
  onClearPatient,
}: PatientContextChatProps) {
  const [input, setInput] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (input.trim() && !isLoading) {
      onSendMessage(input.trim(), selectedPatient || undefined);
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
      {/* Patient Context Banner */}
      {selectedPatient && (
        <div className="px-4 py-3 bg-primary/5 border-b border-primary/20">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
                <UserCircle className="w-6 h-6 text-primary" />
              </div>
              <div>
                <p className="font-medium text-sm">Discussing: {selectedPatient.name}</p>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  {selectedPatient.age && <span>{selectedPatient.age}y</span>}
                  {selectedPatient.gender && <span>• {selectedPatient.gender}</span>}
                  {selectedPatient.problems && selectedPatient.problems.length > 0 && (
                    <span>• {selectedPatient.problems.length} active problems</span>
                  )}
                </div>
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={onClearPatient}>
              <X className="w-4 h-4" />
            </Button>
          </div>
          
          {/* Quick context pills */}
          <div className="flex flex-wrap gap-1 mt-2">
            {selectedPatient.allergies?.slice(0, 3).map((allergy, i) => (
              <Badge key={i} variant="destructive" className="text-xs">
                Allergy: {allergy}
              </Badge>
            ))}
            {selectedPatient.medications?.slice(0, 2).map((med, i) => (
              <Badge key={i} variant="outline" className="text-xs">
                {med}
              </Badge>
            ))}
          </div>
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <Bot className="w-12 h-12 text-muted-foreground/50 mb-4" />
            <h3 className="font-medium mb-2">
              {selectedPatient 
                ? `Ask about ${selectedPatient.name}'s care`
                : "Clinical AI Assistant"
              }
            </h3>
            <p className="text-sm text-muted-foreground mb-4 max-w-md">
              {selectedPatient
                ? "I have context about this patient's conditions, medications, and labs. What would you like to know?"
                : "Select a patient from the sidebar to get context-aware recommendations, or ask general clinical questions."
              }
            </p>
            
            {selectedPatient && (
              <div className="flex flex-wrap gap-2 justify-center">
                {contextPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    onClick={() => onSendMessage(prompt, selectedPatient)}
                    className="px-3 py-1.5 text-xs bg-card border border-border rounded-full hover:bg-accent transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          messages.map((message) => (
            <div
              key={message.id}
              className={cn(
                "flex gap-3",
                message.role === "user" ? "flex-row-reverse" : ""
              )}
            >
              <div
                className={cn(
                  "w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0",
                  message.role === "user"
                    ? "bg-primary text-primary-foreground"
                    : "bg-accent"
                )}
              >
                {message.role === "user" ? (
                  <User className="w-4 h-4" />
                ) : (
                  <Bot className="w-4 h-4" />
                )}
              </div>
              <div
                className={cn(
                  "flex-1 max-w-[80%] px-4 py-3 rounded-xl text-sm",
                  message.role === "user"
                    ? "bg-primary text-primary-foreground ml-auto"
                    : "bg-card border border-border"
                )}
              >
                <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
              </div>
            </div>
          ))
        )}
        
        {isLoading && (
          <div className="flex gap-3">
            <div className="w-8 h-8 rounded-lg bg-accent flex items-center justify-center">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
            <div className="bg-card border border-border rounded-xl px-4 py-3">
              <div className="flex gap-1">
                <div className="w-2 h-2 rounded-full bg-muted-foreground animate-pulse" />
                <div className="w-2 h-2 rounded-full bg-muted-foreground animate-pulse delay-100" />
                <div className="w-2 h-2 rounded-full bg-muted-foreground animate-pulse delay-200" />
              </div>
            </div>
          </div>
        )}
        
        {error && (
          <Card className="p-3 bg-destructive/10 border-destructive/20 text-destructive text-sm">
            {error}
          </Card>
        )}
        
        <div ref={messagesEndRef} />
      </div>

      {/* Input Area */}
      <div className="border-t border-border p-4">
        <form onSubmit={handleSubmit} className="flex gap-2">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              selectedPatient
                ? `Ask about ${selectedPatient.name}...`
                : "Ask a clinical question..."
            }
            className="min-h-[44px] max-h-32 resize-none"
            rows={1}
          />
          <Button
            type="submit"
            variant="medical"
            size="icon"
            className="h-[44px] w-[44px]"
            disabled={!input.trim() || isLoading}
          >
            <Send className="w-4 h-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}
