import { useState, useCallback } from 'react';
import { ChatMessage } from '@/types/medical';
import { streamAi } from '@/lib/api/client';

type Msg = { role: 'user' | 'assistant'; content: string };

async function streamChat({
  history,
  message,
  patientContext,
  onDelta,
  onDone,
  onError,
}: {
  /** Prior turns only. The new message is sent separately — see below. */
  history: Msg[];
  message: string;
  patientContext?: { id: string } | null;
  onDelta: (deltaText: string) => void;
  onDone: () => void;
  onError: (error: string) => void;
}) {
  try {
    // The server composes the prompt as [system, ...messages, user], taking the
    // new turn from `message` and the prior turns from `messages`. Sending the
    // whole history in `messages` would repeat the latest question twice, and
    // sending nothing in `message` fails the server's "nothing to send" check.
    const { response: resp, error } = await streamAi('medical-chat', {
      message,
      messages: history,
      ...(patientContext ? { patientContext } : {}),
    });

    if (error) {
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

export interface MedicalChatOptions {
  /**
   * The patient the conversation is about, when there is one.
   *
   * The server records a PHI disclosure for every chat turn, and this is what
   * lets it name the patient. Deliberately not wired to the app's currently
   * selected patient: the chat view is a general clinical assistant reached
   * from its own tab, and a question about hypertension guidelines asked while
   * some unrelated patient happens to be open is not a disclosure about that
   * patient. Attributing it to them would put a false entry in their
   * disclosure trail, which is worse than the honest null.
   */
  patientContext?: { id: string } | null;
}

export function useMedicalChat({ patientContext = null }: MedicalChatOptions = {}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sendMessage = useCallback(async (input: string) => {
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
  }, [messages, patientContext]);

  const clearMessages = useCallback(() => {
    setMessages([]);
    setError(null);
  }, []);

  return { messages, isLoading, error, sendMessage, clearMessages };
}
