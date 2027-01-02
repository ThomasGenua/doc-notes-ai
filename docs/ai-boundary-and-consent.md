# The AI boundary read and the consent gate

`GET /ai/boundary` tells the scribe where inference goes before it may record
AI-processing consent. This note records why its rate limit was raised and how
the client now asks for it.

## What the endpoint returns

`boundaryPublicState()` (`server/src/ai/boundary.ts`): the consent notice text,
the consent kind (`in-canada` or `cross-border`), the gateway host and the
operator acknowledgement flag, plus feature flags for draft surfaces.

It contains no patient data, no identifiers, no model call and no upstream
cost. It is a read of the deployment's configuration.

## Why a 429 here is different

The scribe cannot record a patient's AI-processing consent without a verified
boundary. A refusal on this route therefore closes a clinical consent gate; it
does not shed expensive work. The AI functions under `/ai/:function` are the
opposite case: each is a paid model call, and their 60/minute limit exists to
bound spend.

## What was measured

A local Playwright trace of `e2e/scribe-productivity.spec.ts` on 2026-11-28,
against a database built from the migrations, recorded `/ai/boundary` being
requested **34 times** during one test: 30 responses with status 200, then 4
with status 429. Sixteen requests arrived in 2.6 seconds on the first page
load, in pairs about 30 ms apart. The test then timed out waiting for the
consent checkbox, which stays disabled while the boundary is unverified.

This is the E2E suite acting as a canary, not a model of clinic load. A
clinician moving through several rooms in a minute mounts the same screens the
same number of times, so the same exhaustion is reachable in a clinic — but
the 34/30/4 figures describe one synthetic browser run, not measured
production traffic.

## The fix

**Client.** `fetchAiBoundary()` in `src/lib/api/client.ts` now owns a
module-level cache:

- Concurrent calls share one in-flight promise, so N simultaneous mounts
  issue one request.
- A successful result is cached for 60 seconds. A failed read is not cached.
- A 429 waits `min(retryAfterSeconds, 10)` seconds and retries exactly once.
  A second 429 is returned as the error. No other status is retried.
- `{ force: true }` bypasses the cache and the in-flight promise for one call.
  The consent gate's "Retry processing notice" uses it, so a manual retry is a
  real request.
- `resetAiBoundaryCache()` exists only for tests.

The cache lives in the boundary path, not in `request()`, so no other endpoint
changes behaviour.

**Server.** The per-clinician limit on `GET /ai/boundary` moved from
`limiter(30, 60_000)` to `limiter(120, 60_000)` (`server/src/ai/routes.ts`).
Once the client deduplicates and caches the read, the UI needs far fewer than
120 calls a minute; the measured worst case before the client fix was 34 in one
visit entry. Abuse remains bounded by `authenticate` and by the global
authenticated limiter that stacks with the route limit (see
`globalLimiters` in `server/src/middleware.ts`).

## Fail-closed behaviour is unchanged

The consent gate still refuses to enable the checkbox while the boundary is
loading, absent, or failed. If the boundary cannot be verified, consent cannot
be recorded, and the gate says so. The retry only re-asks for the notice; it
does not grant consent.

## DeepSeek chat and DeepSeek transcription

When `DEEPSEEK_API_KEY` is set and `AI_GATEWAY_URL` is unset, the chat host is
`api.deepseek.com` (or the `DEEPSEEK_API_URL` override), so `gatewayHost()`
and the consent screen name it. `AI_GATEWAY_RESIDES_IN_CANADA` is never
honoured for a deepseek.com host - the consent stays cross-border. Production refuses DeepSeek for text
(`dataBoundaryRefusal()`) and for recordings (`deepseekBoundaryRefusal()`),
whatever `AI_DATA_BOUNDARY_ACKNOWLEDGED` says.

## In Canada means the recording too

The `in-canada` notice covers audio as well as text. A deployment whose text
gateway is in Canada but whose recordings go to Deepgram, DeepSeek, OpenAI or
Lovable is reported as `cross-border`. The [Canadian AI route](canadian-ai-route.md)
moves both together. Changing the notice kind means each patient's AI consent
has to be recorded again.

## What this does not establish

The endpoint's consent notice and consent kinds are product copy with their own
review. Nothing here is a regulatory determination. Whether this notice and
this workflow meet PHIPA, Ontario Health Insurance Plan or MC EDT
requirements is a question for the practice's privacy and clinical leads,
requiring human verification rather than an assumption from this change.
