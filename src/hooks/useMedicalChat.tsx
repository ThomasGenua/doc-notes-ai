import { useState, useCallback } from 'react';
import { ChatMessage } from '@/types/medical';
import { supabase } from '@/integrations/supabase/client';

/**
 * Called directly rather than through the client shim because the response is
 * a server-sent event stream and `functions.invoke` buffers. That means chat
 * addresses Supabase specifically and does not follow the standalone API
 * server; see docs/migration-to-standalone-postgres.md.
 */
const CHAT_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/medical-chat`;

type Msg = { role: 'user' | 'assistant'; content: string };

/** Optional, and explicitly chosen — see sendMessage. */
export interface ChatPatientContext {
  id: string;
  name: string;
}

async function streamChat({
  messages,
  patientContext,
  onDelta,
  onDone,
  onError,
}: {
  messages: Msg[];
  patientContext?: ChatPatientContext | null;
  onDelta: (deltaText: string) => void;
  onDone: () => void;
  onError: (error: string) => void;
}) {
  try {
    // The publishable key used to be sent here as the bearer token. It is not
    // a user token, so medical-chat's getUser() resolved to nobody and the
    // function answered 401 — which surfaced as "Failed to connect to AI
    // service." Chat has been returning that since authentication was added
    // to the PHI-processing functions.
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      onError('Your session has expired. Sign in again to use the assistant.');
      return;
    }

    const resp = await fetch(CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
        apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      },
      body: JSON.stringify({ messages, patientContext }),
    });

    if (resp.status === 401) {
      onError('Your session has expired. Sign in again to use the assistant.');
      return;
    }

    if (resp.status === 429) {
      onError('Rate limit exceeded. Please wait a moment and try again.');
      return;
    }
    if (resp.status === 402) {
      onError('AI credits depleted. Please contact your administrator.');
      return;
    }
    if (!resp.ok || !resp.body) {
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

    const apiMessages = [...messages, userMsg].map(m => ({ role: m.role, content: m.content }));

    await streamChat({
      messages: apiMessages,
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
