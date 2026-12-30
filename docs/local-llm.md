# Running GPTDoc on a self-hosted OpenAI-compatible model (LM Studio, vLLM)

Chat features post to `AI_GATEWAY_URL` using the OpenAI chat-completions shape.
Any server that speaks it can be the AI backend. Model ids were previously
hard-coded to `google/gemini-2.5-flash` / `google/gemini-2.5-pro`; they are now
read from `AI_MODEL_FLASH` / `AI_MODEL_PRO` (server/src/ai/models.ts). With
`AI_GATEWAY_URL` empty or naming `api.deepseek.com`, text AI uses `deepseek-flash`
and these two variables are ignored; the default URL is
`https://api.deepseek.com/chat/completions` (`DEEPSEEK_API_URL` overrides it).
Any other `AI_GATEWAY_URL` is a gateway deployment, where unset model variables
keep the hosted Gemini ids.

## Environment

| Variable | Value |
| --- | --- |
| `AI_GATEWAY_URL` | `https://<host>/v1/chat/completions` (HTTPS required in production, no credentials, query or fragment) |
| `AI_GATEWAY_API_KEY` | any non-empty string (LM Studio ignores it unless an API key is configured there) |
| `AI_MODEL_FLASH` | model id from `GET /v1/models` on the server, e.g. the MedGemma id |
| `AI_MODEL_PRO` | optional; defaults to `AI_MODEL_FLASH` |
| `AI_DATA_BOUNDARY_ACKNOWLEDGED` | `true` only after the PHIPA impact assessment covers this host |
| `AI_GATEWAY_RESIDES_IN_CANADA` | `true` only if the server really is in Canada (never honoured for a deepseek.com host) |
| `AI_TRANSCRIBE_PROVIDER` | `gateway` (default), `deepgram` or `deepseek` - which transcription service is called |
| `AI_TRANSCRIBE_URL` | OpenAI-compatible `/v1/audio/transcriptions` endpoint for the gateway provider; independent of `AI_GATEWAY_URL` |
| `AI_TRANSCRIBE_API_KEY` | key for `AI_TRANSCRIBE_URL`; falls back to `AI_GATEWAY_API_KEY` |
| `DEEPSEEK_API_URL` | optional chat URL override (default `https://api.deepseek.com/chat/completions`) |
| `DEEPSEEK_ASR_URL` | optional speech-to-text endpoint (default `https://api.deepseek.com/v1/tools/asr`) |

## Things a local model may lack

* **Speech-to-text.** `deepseek-flash` does not transcribe audio, and
  transcription no longer rides on the `AI_GATEWAY_URL` origin. Set
  `AI_TRANSCRIBE_URL` to an OpenAI-compatible `/v1/audio/transcriptions`
  endpoint (for example a self-hosted Whisper server: faster-whisper-server,
  whisper.cpp server) and `AI_TRANSCRIBE_API_KEY` to its key, and set
  `AI_TRANSCRIBE_MODEL` to the id that server expects (e.g. `whisper-1`; only
  `whisper-1` returns segment timestamps). Without `AI_TRANSCRIBE_URL` the old
  rule applies: `<AI_GATEWAY_URL origin>/v1/audio/transcriptions` with
  `AI_GATEWAY_API_KEY` - LM Studio has no such endpoint. Deepgram is used by
  the legacy rule only when text AI is on DeepSeek and no URL is set here;
  `AI_TRANSCRIBE_PROVIDER=deepgram` selects it explicitly.
  `AI_TRANSCRIBE_PROVIDER=deepseek` uses DeepSeek speech-to-text
  (`POST https://api.deepseek.com/v1/tools/asr` with `DEEPSEEK_API_KEY`):
  whole-file per request, 120 s and 8 MiB at most, so the server slices WAV
  uploads into 110 s parts. No diarization, language hint or vocabulary prompt
  is sent; each part becomes one segment spanning its slice, so text links to
  the part it came from rather than to a word.
* **Vision.** `ocr-chart-import` and the assistant send `image_url` blocks.
  Use a vision-capable model (MedGemma 4B/27B multimodal builds are) or those
  features fail.
* **JSON output.** Several functions ask for JSON in the prompt and parse the
  reply; small models may need a low temperature or fail validation.
* **Context.** Pre-chart brief and research functions send long prompts; load
  the model with at least 16k context.
* **HTTPS.** LM Studio serves plain HTTP. Put it behind TLS (Tailscale Serve,
  Caddy, Cloudflare Tunnel) and bind it to the interface the proxy uses.

## Verify

`curl -s $HOST/v1/models` lists the id to use. Then
`curl $HOST/v1/chat/completions -d '{"model":"<id>","messages":[{"role":"user","content":"ping"}]}'`.
