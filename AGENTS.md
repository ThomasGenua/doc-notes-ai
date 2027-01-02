# Agent rules

- Schema changes for the app go in `server/migrations/NNNN_*.sql` and the hand-maintained `src/lib/api/database.types.ts`; the frontend talks to the standalone API, not the cloud database directly.
- Province-specific rules (licence labels, fee codes, health card formats) live in `src/lib/provinces.ts` and `src/lib/healthCard.ts` with unit tests, so every screen agrees.
- Visit-type starter notes live in `src/lib/visitTemplates.ts` with unit tests: every field is a `***` blank and nothing pre-fills a finding, so an untouched starter can never be signed.
- Privacy breach and consent directive rules (retention, who to notify, by province) live in `src/lib/privacyRules.ts` with unit tests, so the breach log and the chart warning agree.
- OHIP claim pre-fill from a signed note lives in `src/lib/ohipFromNote.ts` and fills only chart facts (patient, card, visit date), never fee or diagnostic codes.

## Model providers

- `AI_CANADA_ROUTE=aws` (`server/src/ai/canada.ts`, `docs/canadian-ai-route.md`)
  sends text and audio to AWS in Canada and overrides everything below. Model ids
  must be `ca.` inference profiles; a `us.` or `global.` id can leave Canada.
- Production refuses DeepSeek for text and audio (`boundary.ts`). It is for
  development and synthetic data.
- Every text AI call uses `chatFetch()` (`canada-chat.ts`), never `fetch()`: it is
  what translates the call on the Canadian route.
- `server/src/ai/providers.ts` is the whole switch for text AI (US practices use
  `us-routing.ts`). Otherwise DeepSeek serves every call when `AI_GATEWAY_URL` is empty or
  names `api.deepseek.com`; the id is `deepseek-flash`. New chat calls use
  `gatewayUrl()`, `gatewayApiKey()` and `chatModel()`, never their own env reads.
- `deepseek-flash` does not transcribe. `transcribeProvider()` in `audio-provider.ts`
  picks the audio service: an OpenAI-compatible endpoint (`transcribeUrl()`),
  Deepgram, or DeepSeek's separate speech-to-text (`AI_TRANSCRIBE_PROVIDER=deepseek`).
- A prompt that asks for JSON mode must contain the word JSON; DeepSeek requires it.
- The Anthropic path (`ANTHROPIC_MODEL`, default `claude-sonnet-5-5`) stays as a
  failover used only by deep research, when the primary chat call fails. That is
  deliberate: this is a clinical-notes app, and it is the only path when DeepSeek
  returns a transport error. The Canadian route never uses it. Do not delete it to simplify the code.
- `deepseek-chat` is retired; finding it means a bug.

## Handoff: 2026-11-26

**Changed.** `190168c0` moved the model ids to `deepseek-flash` and corrected
the pre-launch report that still named `deepseek-chat`; `73a5a059` added the
model-provider section above. Both are on the remote, rebased onto current
`main`.

**Verified:** `tsc --noEmit` exit 0, and both code paths in
`server/src/ai/providers.ts` now return `deepseek-flash`.

**Left alone deliberately.** The Anthropic failover stays, as this file already
records. `deepseek-chat` appears nowhere in tracked source; if it reappears, it
is a regression.
