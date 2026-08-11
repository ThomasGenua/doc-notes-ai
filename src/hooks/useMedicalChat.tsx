import { useState, useCallback } from 'react';
import { ChatMessage } from '@/types/medical';
import { streamAi } from '@/lib/api/client';

type Msg = { role: 'user' | 'assistant'; content: string };

/** Optional, and explicitly chosen — see sendMessage. */
export interface ChatPatientContext {
  id: string;
  name: string;
}

async function streamChat({
  history,
  message,
  patientContext,
  onDelta,
  onDone,
  onError,
}: {
  /** Prior turns only. The new question is sent separately — see below. */
  history: Msg[];
  message: string;
  patientContext?: ChatPatientContext | null;
  onDelta: (deltaText: string) => void;
  onDone: () => void;
  onError: (error: string) => void;
}) {
  try {
    // Goes to the Express server rather than Supabase. This was the last chat
    // path still addressing `${VITE_SUPABASE_URL}/functions/v1/medical-chat`
    // directly, because `functions.invoke` buffers and this response is an
    // event stream — so the shim that moved everything else could not carry it.
    // streamAi is that missing piece: same base URL, same bearer token, same
    // refresh-and-replay on 401 as every other call, and it hands back the raw
    // Response so the SSE parsing below is unchanged.
    //
    // The bearer token is the clinician's session, not a shared key. That was
    // already fixed once — sending the publishable key made getUser() resolve
    // to nobody and chat answered 401 — and it stays fixed here for a second
    // reason: the server records a PHI disclosure per turn, and a shared key
    // cannot say who asked.
    //
    // The server composes the prompt as [system, ...messages, user], taking
    // the new turn from `message` and prior turns from `messages`. Sending the
    // whole history in `messages` would ask the question twice; sending
    // nothing in `message` fails the server's "nothing to send" check.
    const { response: resp, error } = await streamAi('medical-chat', {
      message,
      messages: history,
      ...(patientContext ? { patientContext } : {}),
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
        onError('AI credits depleted. Please contact your administrator.');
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
        } catch {
          textBuffer = line + '\n' + textBuffer;
          break;
        }
      }
    }

    // Final flush
    if (textBuffer.trim()) {
      for (let raw of textBuffer.split('\n')) {
        if (!raw) continue;
        if (raw.endsWith('\r')) raw = raw.slice(0, -1);
        if (raw.startsWith(':') || raw.trim() === '') continue;
        if (!raw.startsWith('data: ')) continue;
        const jsonStr = raw.slice(6).trim();
        if (jsonStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(jsonStr);
          const content = parsed.choices?.[0]?.delta?.content as string | undefined;
          if (content) onDelta(content);
        } catch { /* ignore */ }
      }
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

  /**
   * `patientContext` is passed only when the clinician has explicitly named a
   * patient for the conversation. It is not inferred from whatever record
   * happens to be open elsewhere: the disclosure this produces names a patient
   * as having had their information sent to a third party, and attributing
   * that to someone who was never discussed is worse than recording no patient
   * at all.
   */
  const sendMessage = useCallback(async (input: string, patientContext?: ChatPatientContext | null) => {
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: input,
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
