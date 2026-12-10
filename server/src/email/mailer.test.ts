import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

/**
 * A mail delivery must not be able to take sign-in down with it.
 *
 * send() runs inside the transaction that issues the token — issueToken() in
 * registration.ts does that on purpose, so a failed delivery rolls back rather
 * than invalidating a link the user still holds — and that transaction holds
 * one of adminPool's five connections. login() and refresh() come from the
 * same five.
 *
 * So the call had a property nobody intended: how long a clinic can sign in
 * for was a function of how fast Resend was answering. Five stalled
 * deliveries and the pool is gone, and POST /auth/password-reset needs no
 * credentials to start one — an address is the whole request.
 *
 * Resend is stubbed at globalThis.fetch. MAIL_TIMEOUT_MS is turned down so
 * the bound is exercised for real rather than asserted about, which is the
 * only version of this test worth having: "a signal was passed" is satisfied
 * by an AbortController that never fires.
 */

const TIMEOUT_MS = 150;

/**
 * Every test that waits on a stalled provider carries its own deadline.
 *
 * Without one, a regression that drops the bound does not fail here — it
 * hangs, and `tsx --test` has no timeout of its own, so the whole Database job
 * hangs with it. That is not hypothetical either; a CI job stuck behind a
 * process that would not exit is what PR #113 was about. A test for a missing
 * timeout must not itself be unbounded.
 */
const TEST_DEADLINE_MS = 5_000;

describe('mail delivery is bounded', () => {
  const realFetch = globalThis.fetch;
  let send: typeof import('./mailer.js').send;

  /** Set per test: what the stubbed Resend endpoint does. */
  let respond: (signal: AbortSignal | null | undefined) => Promise<Response>;
  let idempotencyKey: string | null = null;
  let sawSignal: AbortSignal | null | undefined;

  before(async () => {
    // mailer.ts reads isProduction from config.ts, which validates the whole
    // environment at import. Nothing here connects to a database; these two
    // only have to be present and well-formed for that import to succeed.
    process.env.DATABASE_URL ??= 'postgres://user:pw@localhost:5432/db';
    process.env.JWT_SIGNING_KEY ??= 'a-signing-key-that-is-at-least-32-bytes-long';

    process.env.RESEND_API_KEY = 'stub-key';
    process.env.MAIL_TIMEOUT_MS = String(TIMEOUT_MS);
    delete process.env.MAIL_CAPTURE_DIR;

    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      const [input, init] = args;
      if (String(input).startsWith('https://api.resend.com/')) {
        sawSignal = init?.signal;
        idempotencyKey = new Headers(init?.headers).get('Idempotency-Key');
        return respond(init?.signal);
      }
      return realFetch(...args);
    }) as typeof fetch;

    ({ send } = await import('./mailer.js'));
  });

  after(() => {
    globalThis.fetch = realFetch;
  });

  const mail = { to: 'clinician@example.test', subject: 'Reset', text: 'link' };

  /**
   * Never answers, the way a stalled provider connection does not.
   *
   * The interval is a harness detail, not part of the behaviour: the timer
   * behind AbortSignal.timeout() is unref'd, and a real fetch would be holding
   * an open socket that refs the loop. With neither, the loop drains before
   * the deadline and node:test cancels the pending assertion instead of
   * letting the timeout happen.
   */
  const hang = (signal: AbortSignal | null | undefined): Promise<Response> =>
    new Promise((_resolve, reject) => {
      const keepAlive = setInterval(() => {}, 1_000);

      // And the keep-alive is itself bounded, for the same reason the tests
      // are. If the deadline never arrives — the regression this file exists
      // for — a ref'd interval nobody clears holds the process open long after
      // the test has failed, and `tsx --test` waits for it. The suite would
      // hang on the bug instead of reporting it.
      const giveUp = setTimeout(() => {
        clearInterval(keepAlive);
        reject(new Error('the delivery was never given a deadline'));
      }, TEST_DEADLINE_MS / 2);

      signal?.addEventListener('abort', () => {
        clearTimeout(giveUp);
        clearInterval(keepAlive);
        reject(signal.reason);
      });
    });

  it('gives up on a provider that never answers', { timeout: TEST_DEADLINE_MS }, async () => {
    respond = hang;

    const started = Date.now();
    await assert.rejects(send(mail), /timed out/);
    const elapsed = Date.now() - started;

    // The claim is the bound, not the wording. Without it this call sits until
    // undici's five-minute default and the test times out instead.
    assert.ok(elapsed < TIMEOUT_MS * 10, `took ${elapsed}ms, expected a bound near ${TIMEOUT_MS}ms`);
  });

  it('names the timeout rather than reporting a generic network failure', { timeout: TEST_DEADLINE_MS }, async () => {
    // The symptom of this bug is that nobody can sign in, which points at the
    // database. A log line saying "fetch failed" sends whoever is paged to the
    // wrong system; one naming the mail provider and the bound does not.
    respond = hang;

    await assert.rejects(send(mail), (err: Error) => {
      assert.match(err.message, new RegExp(`timed out after ${TIMEOUT_MS}ms`));
      return true;
    });
  });

  it('distinguishes a refusal from a stall', async () => {
    respond = async () => new Response('domain not verified', { status: 403 });

    await assert.rejects(send(mail), (err: Error) => {
      assert.match(err.message, /Mail delivery failed: 403/);
      assert.doesNotMatch(err.message, /timed out/);
      return true;
    });
  });

  it('keeps echoed mail content out of delivery errors', async () => {
    // The error text reaches the logs. A provider that echoed the message it
    // rejected would put a sign-in token and a clinician's address there.
    respond = async () => new Response('Synthetic private message', { status: 400 });

    await assert.rejects(send(mail), (err: Error) => {
      assert.equal(err.message, 'Mail delivery failed: 400');
      return true;
    });
  });

  it('reports the refusal even when the body cannot be read', async () => {
    respond = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error('connection reset mid-body'));
          },
        }),
        { status: 500 },
      );

    await assert.rejects(send(mail), /Mail delivery failed: 500/);
  });

  it('ignores an override that would remove the bound', async () => {
    // A mistyped MAIL_TIMEOUT_MS must fall back to the default, not disable
    // the deadline or set an impossible one. `AbortSignal.timeout(0)` aborts
    // before the request leaves, so every reset mail on the deployment fails;
    // NaN is worse, because what undici does with it is not this codebase's to
    // decide. Both are silent — the operator sees mail stop working and no
    // reason why.
    const { deliveryTimeoutMs, DEFAULT_DELIVERY_TIMEOUT_MS } = await import('./mailer.js');

    for (const bad of [undefined, '', '0', '-1', 'abc', '1.5', 'Infinity', ' ']) {
      assert.equal(
        deliveryTimeoutMs(bad),
        DEFAULT_DELIVERY_TIMEOUT_MS,
        `${JSON.stringify(bad)} should have fallen back to the default`,
      );
    }

    // A deliberate override is still honoured — the guard must not make the
    // knob useless for the deployment that actually needs it.
    assert.equal(deliveryTimeoutMs('30000'), 30_000);
  });

  it('succeeds normally, and still arms the bound when it does', async () => {
    respond = async () => new Response('{"id":"abc"}', { status: 200 });

    await send(mail, 'gptdoc-trial-ending/evt_fixture');
    assert.equal(idempotencyKey, 'gptdoc-trial-ending/evt_fixture');
    assert.ok(sawSignal, 'the delivery went out with no deadline on it');
  });
});
