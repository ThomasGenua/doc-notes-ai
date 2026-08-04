/**
 * Recording PHI disclosures to third-party processors.
 *
 * Every AI feature in this system sends chart content to an external model
 * gateway. That is a disclosure, and it is the event a regulator is most
 * likely to ask about — `log_phi_disclosure` exists to make each one
 * answerable, and the migration that introduced it says so explicitly.
 *
 * Six functions did this correctly and fourteen did not, each of the six with
 * its own hand-written copy of the same twenty lines. That is how the other
 * fourteen came to be missing: there was nothing to import, so the audit was
 * something a new function had to remember rather than something it got by
 * calling the thing that talks to the gateway. This module is that thing.
 *
 * The contract is deliberately awkward to ignore: `guardDisclosure` returns a
 * Response when the disclosure could not be recorded, and the caller must
 * return it. Forgetting to check the result is a type error at the point of
 * use rather than a silently unlogged disclosure in production.
 */

/**
 * The subset of a Supabase client this needs. Structural rather than the real
 * type so it accepts both an anon client carrying the caller's JWT and a
 * service-role client acting for a cron job.
 */
interface RpcCapable {
  /**
   * PromiseLike rather than Promise: supabase-js returns a thenable query
   * builder here, not a real Promise, and demanding the full Promise surface
   * would reject the actual clients this is called with.
   */
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ error: unknown }>;
}

export interface Disclosure {
  /**
   * Physician the disclosure is attributed to.
   *
   * For a session caller this is ignored by the database in favour of
   * auth.uid() — the RPC refuses to let a signed-in user name someone else,
   * because that would let them extend another physician's audit hash chain.
   * It is meaningful only for service-role callers, which have no auth.uid().
   */
  physicianId: string;
  /** Null when the request genuinely has no patient in scope, e.g. a code lookup. */
  patientId?: string | null;
  /** Function name. Stored as `ai:<name>`. */
  destination: string;
  /** Model identifier, e.g. 'google/gemini-2.5-flash'. */
  model: string;
  /** Gateway host the content is sent to. Not every function uses the same one. */
  host?: string;
  /**
   * What is being sent, in non-identifying terms — sizes, section names,
   * whether optional context was included. Never the content itself: this row
   * is the record that a disclosure happened, not a second copy of it.
   */
  detail?: Record<string, unknown>;
}

const DEFAULT_HOST = 'ai.gateway.lovable.dev';

/**
 * Records the disclosure and reports whether it succeeded.
 *
 * Prefer `guardDisclosure` at request scope. This lower-level form exists for
 * callers that fan out over many patients and need to skip one item rather
 * than fail the whole request.
 */
export async function recordDisclosure(
  client: RpcCapable,
  disclosure: Disclosure,
): Promise<boolean> {
  const { error } = await client.rpc('log_phi_disclosure', {
    p_physician_id: disclosure.physicianId,
    p_patient_id: disclosure.patientId ?? null,
    p_destination: `ai:${disclosure.destination}`,
    p_detail: {
      ...disclosure.detail,
      // Written last so a caller's `detail` cannot shadow it. Which model and
      // host received the data is the part of this row a regulator would rely
      // on; it is not a field a call site should be able to overwrite by
      // accident.
      provider: `${disclosure.model} via ${disclosure.host ?? DEFAULT_HOST}`,
    },
  });

  if (error) {
    console.error(
      `${disclosure.destination}: disclosure audit failed, refusing to send`,
      error,
    );
    return false;
  }
  return true;
}

/**
 * Records the disclosure, returning null to proceed or a 500 the caller must
 * return without contacting the gateway.
 *
 * Failing closed is the point. An audit trail that drops rows when the
 * database is unhappy is worse than useless — it reads as evidence that a
 * disclosure did not happen.
 */
export async function guardDisclosure(
  client: RpcCapable,
  corsHeaders: Record<string, string>,
  disclosure: Disclosure,
): Promise<Response | null> {
  if (await recordDisclosure(client, disclosure)) return null;

  return new Response(
    JSON.stringify({ error: 'Unable to record disclosure; request refused' }),
    { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  );
}
