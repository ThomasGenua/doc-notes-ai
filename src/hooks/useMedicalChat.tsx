import { useState, useCallback } from 'react';
import { ChatMessage } from '@/types/medical';
import { streamAi } from '@/lib/api/client';
import { planRefusalCode } from '@/lib/planAccess';

type Msg = { role: 'user' | 'assistant'; content: string };

/** Optional, and explicitly chosen — see sendMessage. */
export interface ChatPatientContext {
  id: string;
  name: string;
}

/** Active consultation context loaded from the signed-in doctor's workspace. */
export interface ChatConsultationContext {
  patientId?: string;
  patientName?: string;
  patientReference?: string;
  transcript?: string;
  clinicalNote?: string;
  doctorNotes?: string;
}

export interface ChatAttachment {
  mediaType: string;
  dataBase64: string;
  name?: string;
}

async function streamChat({
  history,
  message,
  patientContext,
  consultationContext,
  attachments,
  onDelta,
  onDone,
  onError,
}: {
  history: Msg[];
  message: string;
  patientContext?: ChatPatientContext | null;
  consultationContext?: ChatConsultationContext | null;
  attachments?: ChatAttachment[];
  onDelta: (deltaText: string) => void;
  onDone: () => void;
  onError: (error: string) => void;
}) {
  try {
    const { response: resp, error } = await streamAi('medical-chat', {
      message,
      messages: history,
      ...(patientContext ? { patientContext } : {}),
      ...(consultationContext ? { consultationContext } : {}),
      ...(attachments?.length ? { attachments } : {}),
    });

    if (error) {
      if (error.status === 401) {
        onError('Your session has expired. Sign in again to use the assistant.');
        return;
      }
      if (error.status === 429) {
        onError('Rate limit exceeded. Please wait a moment and try again.');
        return;
      }
      if (error.status === 402) {
        // The account's plan, in the server's own words: free notes used, a
        // subscription that ended. A 402 with no plan code is the model
        // provider's, and a subscription would not fix it.
        onError(planRefusalCode(error.status, error.code)
          ? error.message
          : 'The AI service is not available right now. Please try again later.');
        return;
      }
      onError(error.message || 'Failed to connect to AI service.');
      return;
    }
    if (!resp?.body) {
      onError('Failed to connect to AI service.');
      return;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let textBuffer = '';
    let streamDone = false;
    // Why the model stopped, once it says. 'length' is running out of room.
    let stoppedBecause: string | null = null;

    while (!streamDone) {
      const { done, value } = await reader.read();
      if (done) break;
      textBuffer += decoder.decode(value, { stream: true });

      let newlineIndex: number;
      while ((newlineIndex = textBuffer.indexOf('\n')) !== -1) {
        let line = textBuffer.slice(0, newlineIndex);
        textBuffer = textBuffer.slice(newlineIndex + 1);

        if (line.endsWith('\r')) line = line.slice(0, -1);
        if (line.startsWith(':') || line.trim() === '') continue;
        if (!line.startsWith('data: ')) continue;

        const jsonStr = line.slice(6).trim();
        if (jsonStr === '[DONE]') {
          streamDone = true;
          break;
        }

        try {
          const parsed = JSON.parse(jsonStr);
          const content = parsed.choices?.[0]?.delta?.content as string | undefined;
          if (content) onDelta(content);
          stoppedBecause = parsed.choices?.[0]?.finish_reason ?? stoppedBecause;
        } catch {
          textBuffer = line + '\n' + textBuffer;
          break;
        }
      }
    }

    if (textBuffer.trim()) {
      for (let raw of textBuffer.split('\n')) {
        if (!raw) continue;
        if (raw.endsWith('\r')) raw = raw.slice(0, -1);
        if (raw.startsWith(':') || raw.trim() === '') continue;
        if (!raw.startsWith('data: ')) continue;
        const jsonStr = raw.slice(6).trim();
        if (jsonStr === '[DONE]') { streamDone = true; continue; }
        try {
          const parsed = JSON.parse(jsonStr);
          const content = parsed.choices?.[0]?.delta?.content as string | undefined;
          if (content) onDelta(content);
          stoppedBecause = parsed.choices?.[0]?.finish_reason ?? stoppedBecause;
        } catch { /* ignore */ }
      }
    }

    // Half an answer reads like a whole one: a dose with its caution missing.
    // The text stays on screen, and this says that it is not all of it.
    if (!streamDone && !stoppedBecause) {
      onError('The answer was cut off before it finished. Ask again before relying on it.');
      return;
    }
    if (stoppedBecause === 'length') {
      onError('The answer reached its length limit and stops early. Ask the assistant to continue.');
      return;
    }
    onDone();
  } catch (error) {
    console.error('Stream error:', error);
    onError('Connection error. Please try again.');
  }
}

export function useMedicalChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendMessage = useCallback(async (
    input: string,
    patientContext?: ChatPatientContext | null,
    consultationContext?: ChatConsultationContext | null,
    attachments?: ChatAttachment[],
  ) => {
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: input || (attachments?.length ? '(Attached clinical file(s) for review)' : ''),
      timestamp: new Date(),
    };
    setMessages(prev => [...prev, userMsg]);
    setIsLoading(true);
    setError(null);

    let assistantSoFar = '';
    const upsertAssistant = (nextChunk: string) => {
      assistantSoFar += nextChunk;
      setMessages(prev => {
        const last = prev[prev.length - 1];
        if (last?.role === 'assistant') {
          return prev.map((m, i) => (i === prev.length - 1 ? { ...m, content: assistantSoFar } : m));
        }
        return [...prev, { id: crypto.randomUUID(), role: 'assistant', content: assistantSoFar, timestamp: new Date() }];
      });
    };

    await streamChat({
      history: messages.map(m => ({ role: m.role, content: m.content })),
      message: input,
      patientContext,
      consultationContext,
      attachments,
      onDelta: (chunk) => upsertAssistant(chunk),
      onDone: () => setIsLoading(false),
      onError: (err) => {
        setError(err);
        setIsLoading(false);
      },
    });
  }, [messages]);

  const clearMessages = useCallback(() => {
    setMessages([]);
    setError(null);
  }, []);

  return { messages, isLoading, error, sendMessage, clearMessages };
}
