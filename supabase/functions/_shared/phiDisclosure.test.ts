import { describe, it, expect } from 'vitest';
import { recordDisclosure, guardDisclosure } from './phiDisclosure.ts';

const CORS = { 'Access-Control-Allow-Origin': '*' };

/** The argument shape log_phi_disclosure is declared with. */
interface DisclosureArgs {
  p_physician_id: string;
  p_patient_id: string | null;
  p_destination: string;
  p_detail: Record<string, unknown>;
}

/** Stands in for a Supabase client, recording what the RPC was called with. */
function fakeClient(error: unknown = null) {
  const calls: Array<{ fn: string; args: DisclosureArgs }> = [];
  return {
    calls,
    rpc(fn: string, args: Record<string, unknown>) {
      // The module builds these arguments itself, so the cast asserts the
      // contract under test rather than papering over an unknown shape — the
      // assertions below are what confirm it holds.
      calls.push({ fn, args: args as unknown as DisclosureArgs });
      return Promise.resolve({ error });
    },
  };
}

describe('recordDisclosure', () => {
  it('writes the row the audit trail expects', async () => {
    const client = fakeClient();
    const ok = await recordDisclosure(client, {
      physicianId: 'phys-1',
      patientId: 'pat-1',
      destination: 'voice-to-note',
      model: 'google/gemini-2.5-flash',
      detail: { transcript_chars: 1200 },
    });

    expect(ok).toBe(true);
    expect(client.calls).toHaveLength(1);

    const { fn, args } = client.calls[0];
    expect(fn).toBe('log_phi_disclosure');
    expect(args.p_physician_id).toBe('phys-1');
    expect(args.p_patient_id).toBe('pat-1');
    // The `ai:` prefix is what the audit trail groups on — it must not drift.
    expect(args.p_destination).toBe('ai:voice-to-note');
    expect(args.p_detail.provider).toBe('google/gemini-2.5-flash via ai.gateway.lovable.dev');
    expect(args.p_detail.transcript_chars).toBe(1200);
  });

  it('records the real host when a function does not use the default gateway', async () => {
    const client = fakeClient();
    await recordDisclosure(client, {
      physicianId: 'p',
      destination: 'clinical-documentation',
      model: 'google/gemini-2.5-flash',
      host: 'api.lovable.dev',
    });
    expect(client.calls[0].args.p_detail.provider).toBe(
      'google/gemini-2.5-flash via api.lovable.dev',
    );
  });

  it('sends an explicit null for a request with no patient in scope', async () => {
    // Not undefined: undefined is dropped from the JSON body and the argument
    // would go unbound rather than being recorded as "no patient".
    const client = fakeClient();
    await recordDisclosure(client, { physicianId: 'p', destination: 'icd-lookup', model: 'm' });
    expect(client.calls[0].args).toHaveProperty('p_patient_id', null);
  });

  it('does not let detail shadow the provider field', async () => {
    // Which model and host received the data is the part a regulator would
    // rely on; a call site must not be able to overwrite it by accident.
    const client = fakeClient();
    await recordDisclosure(client, {
      physicianId: 'p',
      destination: 'd',
      model: 'real-model',
      detail: { provider: 'spoofed' } as never,
    });
    expect(client.calls[0].args.p_detail.provider).toBe('real-model via ai.gateway.lovable.dev');
  });

  it('reports failure rather than swallowing it', async () => {
    const client = fakeClient({ message: 'db down' });
    expect(await recordDisclosure(client, { physicianId: 'p', destination: 'd', model: 'm' }))
      .toBe(false);
  });
});

describe('guardDisclosure', () => {
  it('returns null so a recorded disclosure proceeds', async () => {
    const result = await guardDisclosure(fakeClient(), CORS, {
      physicianId: 'p', destination: 'd', model: 'm',
    });
    expect(result).toBeNull();
  });

  it('returns a 500 the caller must return when the audit fails', async () => {
    // Failing closed is the point: an audit trail that drops rows when the
    // database is unhappy reads as evidence the disclosure never happened.
    const refusal = await guardDisclosure(fakeClient({ message: 'nope' }), CORS, {
      physicianId: 'p', destination: 'd', model: 'm',
    });

    expect(refusal).toBeInstanceOf(Response);
    expect(refusal!.status).toBe(500);
    expect(refusal!.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(refusal!.headers.get('Content-Type')).toBe('application/json');
    expect(await refusal!.json()).toEqual({
      error: 'Unable to record disclosure; request refused',
    });
  });

  it('attempts the disclosure exactly once before refusing', async () => {
    const client = fakeClient({ message: 'x' });
    await guardDisclosure(client, CORS, { physicianId: 'p', destination: 'd', model: 'm' });
    expect(client.calls).toHaveLength(1);
  });
});
