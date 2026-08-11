// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const getSession = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getSession: () => getSession() } },
}));

const { useMedicalChat } = await import('./useMedicalChat');

/** A response whose body streams a single SSE delta and closes. */
function sseResponse(text: string) {
  const chunks = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n`,
    'data: [DONE]\n',
  ];
  return {
    ok: true,
    status: 200,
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
  };
}

const fetchMock = vi.fn();

beforeEach(() => {
  getSession.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  getSession.mockResolvedValue({ data: { session: { access_token: 'user-jwt' } } });
  fetchMock.mockResolvedValue(sseResponse('Answer.'));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('useMedicalChat', () => {
  it('authenticates as the signed-in clinician, not with the publishable key', async () => {
    // The publishable key used to be sent as the bearer token. It is not a user
    // token, so medical-chat's getUser() resolved to nobody and every request
    // came back 401 — the whole feature was dead.
    const { result } = renderHook(() => useMedicalChat());
    await act(async () => { await result.current.sendMessage('hello'); });

    const headers = fetchMock.mock.calls[0][1].headers;
    expect(headers.Authorization).toBe('Bearer user-jwt');
  });

  it('says the session expired rather than blaming the connection', async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    const { result } = renderHook(() => useMedicalChat());

    await act(async () => { await result.current.sendMessage('hello'); });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.error).toMatch(/session has expired/i);
  });

  it('reports a 401 from the function the same way', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401, body: null });
    const { result } = renderHook(() => useMedicalChat());

    await act(async () => { await result.current.sendMessage('hello'); });

    // Previously this fell through to "Failed to connect to AI service",
    // which sent the clinician looking at their network.
    expect(result.current.error).toMatch(/session has expired/i);
  });

  it('sends no patient unless one was named', async () => {
    // A disclosure records that a patient's information went to a third party.
    // Attributing that to someone who was never discussed is worse than
    // recording no patient at all.
    const { result } = renderHook(() => useMedicalChat());
    await act(async () => { await result.current.sendMessage('general question'); });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.patientContext ?? null).toBeNull();
  });

  it('forwards the patient when the clinician names one', async () => {
    const { result } = renderHook(() => useMedicalChat());
    await act(async () => {
      await result.current.sendMessage('about this patient', { id: 'pat-1', name: 'A Patient' });
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.patientContext).toEqual({ id: 'pat-1', name: 'A Patient' });
  });

  it('streams the assistant reply into the transcript', async () => {
    const { result } = renderHook(() => useMedicalChat());
    await act(async () => { await result.current.sendMessage('hello'); });

    expect(result.current.messages.map(m => m.role)).toEqual(['user', 'assistant']);
    expect(result.current.messages[1].content).toBe('Answer.');
  });
});
