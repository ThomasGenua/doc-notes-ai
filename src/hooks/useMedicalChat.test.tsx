// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

/**
 * These tests used to mock auth session retrieval and the global fetch because
 * the hook built its own platform-specific function request. It no longer does: chat
 * goes through streamAi in the API client, alongside every other call.
 *
 * That moves one assertion out of this file. "Authenticates as the clinician
 * rather than a shared key" was a property of the hand-rolled fetch, and the
 * bug it guarded — sending the publishable key, so the function resolved to
 * nobody and answered 401 — is no longer reachable from here, because the hook
 * does not construct a request or choose a credential. What remains testable
 * here, and what actually broke twice, is the hook's own share: which fields go
 * in the body, and whether a failure is reported in terms the clinician can act
 * on.
 */
const streamAi = vi.fn();
vi.mock('@/lib/api/client', () => ({
  streamAi: (...args: unknown[]) => streamAi(...args),
}));

const { useMedicalChat } = await import('./useMedicalChat');

/** A response whose body streams a single SSE delta and closes. */
function sseResponse(text: string) {
  return streamOf([
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n`,
    'data: [DONE]\n',
  ]);
}

/** A response whose body delivers exactly these chunks, then ends. */
function streamOf(chunks: string[]) {
  return {
    response: {
      body: {
        getReader: () => {
          let i = 0;
          return {
            read: async () =>
              i < chunks.length
                ? { done: false, value: new TextEncoder().encode(chunks[i++]) }
                : { done: true, value: undefined },
          };
        },
      },
    },
    error: null,
  };
}

beforeEach(() => {
  streamAi.mockReset();
  streamAi.mockResolvedValue(sseResponse('Answer.'));
});

afterEach(() => {
  vi.clearAllMocks();
});

/** The body the hook handed to streamAi on its first call. */
const sentBody = () => streamAi.mock.calls[0][1];

describe('useMedicalChat', () => {
  it('goes through the API client rather than building its own request', async () => {
    // The regression guard that replaces the publishable-key test: what made
    // that bug possible was this hook owning its own fetch and its own
    // credential. It calls the shared client now, and should keep doing so.
    const { result } = renderHook(() => useMedicalChat());
    await act(async () => { await result.current.sendMessage('hello'); });

    expect(streamAi).toHaveBeenCalledWith('medical-chat', expect.any(Object));
  });

  it('sends the new question once, separately from the history', async () => {
    // The server composes [system, ...messages, user] and takes the new turn
    // from `message`. Putting the whole history in `messages` would ask the
    // question twice — the model would see it, and so would the disclosure.
    const { result } = renderHook(() => useMedicalChat());
    await act(async () => { await result.current.sendMessage('first'); });
    await act(async () => { await result.current.sendMessage('second'); });

    const second = streamAi.mock.calls[1][1] as { message: string; messages: unknown[] };
    expect(second.message).toBe('second');
    expect(second.messages).toEqual([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'Answer.' },
    ]);
  });

  it('says the session expired rather than blaming the connection', async () => {
    // Previously a 401 fell through to "Failed to connect to AI service",
    // which sent the clinician looking at their network.
    streamAi.mockResolvedValue({ response: null, error: { message: 'Unauthorized', status: 401 } });
    const { result } = renderHook(() => useMedicalChat());

    await act(async () => { await result.current.sendMessage('hello'); });

    expect(result.current.error).toMatch(/session has expired/i);
  });

  it('distinguishes rate limiting and exhausted credits', async () => {
    streamAi.mockResolvedValue({ response: null, error: { message: 'nope', status: 429 } });
    const { result } = renderHook(() => useMedicalChat());
    await act(async () => { await result.current.sendMessage('hello'); });
    expect(result.current.error).toMatch(/rate limit/i);

    // Refused for the account's plan: said in the server's words.
    streamAi.mockResolvedValue({ response: null, error: { message: 'Your free notes are used. Subscribe to keep documenting.', status: 402, code: 'trial_ended' } });
    await act(async () => { await result.current.sendMessage('hello'); });
    expect(result.current.error).toBe('Your free notes are used. Subscribe to keep documenting.');

    // The model provider's own 402 is not the clinician's to pay.
    streamAi.mockResolvedValue({ response: null, error: { message: 'AI credits exhausted.', status: 402 } });
    await act(async () => { await result.current.sendMessage('hello'); });
    expect(result.current.error).toMatch(/not available right now/i);
    expect(result.current.error).not.toMatch(/subscription/i);
  });

  describe('an answer that stops early', () => {
    const delta = (content: string, finish_reason: string | null = null) =>
      `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason }] })}\n`;
    const ask = async (chunks: string[]) => {
      streamAi.mockResolvedValue(streamOf(chunks));
      const { result } = renderHook(() => useMedicalChat());
      await act(async () => { await result.current.sendMessage('What is the dose?'); });
      return result.current;
    };

    it('says so when the stream ends without finishing, and keeps the text', async () => {
      const chat = await ask([delta('Start at 5 mg. Do not exceed')]);
      expect(chat.error).toMatch(/cut off before it finished/i);
      expect(chat.isLoading).toBe(false);
      expect(chat.messages.at(-1)?.content).toBe('Start at 5 mg. Do not exceed');
    });

    it('says so when the model ran out of room', async () => {
      const chat = await ask([delta('Start at 5 mg.', 'length'), 'data: [DONE]\n']);
      expect(chat.error).toMatch(/length limit/i);
    });

    it('accepts a finished answer with or without the closing marker', async () => {
      expect((await ask([delta('Start at 5 mg.'), 'data: [DONE]\n'])).error).toBeNull();
      expect((await ask([delta('Start at 5 mg.'), 'data: [DONE]'])).error).toBeNull();
      expect((await ask([delta('Start at 5 mg.', 'stop')])).error).toBeNull();
    });
  });

  it('sends no patient unless one was named', async () => {
    // A disclosure records that a patient's information went to a third party.
    // Attributing that to someone who was never discussed is worse than
    // recording no patient at all.
    const { result } = renderHook(() => useMedicalChat());
    await act(async () => { await result.current.sendMessage('general question'); });

    expect((sentBody() as { patientContext?: unknown }).patientContext ?? null).toBeNull();
  });

  it('forwards the patient when the clinician names one', async () => {
    const { result } = renderHook(() => useMedicalChat());
    await act(async () => {
      await result.current.sendMessage('about this patient', { id: 'pat-1', name: 'A Patient' });
    });

    expect((sentBody() as { patientContext?: unknown }).patientContext).toEqual({
      id: 'pat-1',
      name: 'A Patient',
    });
  });

  it('streams the assistant reply into the transcript', async () => {
    const { result } = renderHook(() => useMedicalChat());
    await act(async () => { await result.current.sendMessage('hello'); });

    expect(result.current.messages.map(m => m.role)).toEqual(['user', 'assistant']);
    expect(result.current.messages[1].content).toBe('Answer.');
  });
});
