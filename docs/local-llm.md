# Running GPTDoc on a self-hosted OpenAI-compatible model (LM Studio, vLLM)

Chat features post to `AI_GATEWAY_URL` using the OpenAI chat-completions shape.
Any server that speaks it can be the AI backend. Model ids were previously
hard-coded to `google/gemini-2.5-flash` / `google/gemini-2.5-pro`; they are now
read from `AI_MODEL_FLASH` / `AI_MODEL_PRO` (server/src/ai/models.ts). With
`AI_GATEWAY_URL` empty or naming `api.deepseek.com`, text AI uses `deepseek-flash`
and these two variables are ignored.

## Environment

| Variable | Value |
| --- | --- |
| `AI_GATEWAY_URL` | `https://<host>/v1/chat/completions` (HTTPS required in production, no credentials, query or fragment) |
| `AI_GATEWAY_API_KEY` | any non-empty string (LM Studio ignores it unless an API key is configured there) |
| `AI_MODEL_FLASH` | model id from `GET /v1/models` on the server, e.g. the MedGemma id |
| `AI_MODEL_PRO` | optional; defaults to `AI_MODEL_FLASH` |
| `AI_DATA_BOUNDARY_ACKNOWLEDGED` | `true` only after the PHIPA impact assessment covers this host |
| `AI_GATEWAY_RESIDES_IN_CANADA` | `true` only if the server really is in Canada |

## Things a local model may lack

* **Speech-to-text.** `ai/transcribe.ts` posts audio to
  `<AI_GATEWAY_URL origin>/v1/audio/transcriptions`. LM Studio has no such
  endpoint. Run a Whisper server (faster-whisper-server, whisper.cpp server)
  and route `/v1/audio/transcriptions` to it on the same origin with a reverse
  proxy, and set `AI_TRANSCRIBE_MODEL` to the id that server expects (e.g.
  `whisper-1`; only `whisper-1` returns segment timestamps). Deepgram is
  ignored whenever `AI_GATEWAY_URL` names a gateway other than DeepSeek.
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
