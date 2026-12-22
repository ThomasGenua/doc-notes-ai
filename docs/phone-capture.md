# Phone capture outside the clinic LAN

Status: implementation + local qualification. Not a claim that a physical phone
works on a cellular network. That is a device/TURN test a human runs.

This change keeps the same-account, audio-only WebRTC capture model. It adds a
relay configuration, a bounded reconnect path, an encrypted offline buffer, an
explicit production gate, a home-screen manifest for the companion route, and a
handoff through the existing recording upload/commit route.

## Production gate

A capture session starts only when both conditions hold:

| Environment | `COMPANION_PAIRING_ENABLED` | TURN configured | `VITE_PHONE_COMPANION=1` | Result |
|---|---|---|---|---|
| development | false | either | either | refused |
| development | true | either | either | allowed for qualification |
| production | true | no | either | **refused**, clear error |
| production | true | yes | no | client refuses |
| production | true | yes | yes | allowed |

The server derives ICE servers from `TURN_URL`, `TURN_USERNAME` and
`TURN_CREDENTIAL`. `TURN_URL` may be a comma-separated list of `turn:` /
`turns:` URLs. All three values are required together. The server logs only the
number of configured ICE servers, never a URL or credential.

`GET /companion/availability` and the `create`/`join` responses carry the ICE
servers inside the authenticated response. There is no anonymous TURN
credential endpoint.

## Visible states

```
waiting -> joined -> approved -> sharing -> connected(live)
                                  |             |
                                  |             +-- ice disconnected/failed
                                  |                       |
                                  +-- microphone error    v
                                                     reconnecting
                                                         |
                              no audio queue <-----------+--------> queue attached
                                  |                                      |
                                  v                                      v
                              reconnecting                         offline-queued
                                  |                                      |
                                  +------------ retry 1s,2s,4s,8s,8s ----+
                                                     |
                                             connected -> live
                                                     |
                                             ended (Stop / handoff / lock)
```

- `connected` is the live state shown as "Microphone sharing is live".
- `reconnecting` means the signalling or media link dropped and no encrypted
  queue is attached.
- `offline-queued` means the link dropped while the phone is buffering encrypted
  audio. It is also the terminal visible state after five failed attempts.
- `ended` is explicit closure, microphone stop, desktop lock, page hide, or a
  completed handoff.

Reconnect uses `iceconnectionstatechange` and `connectionstatechange`, not a
single timer. It renegotiates the existing pair through
`/companion/renegotiate`; it never creates a second encounter and never adds a
second audio track. Ordinary `exchange` still accepts one immutable
offer/answer, so a changed SDP outside the reconnect action still requires a new
pairing.

## Encrypted offline queue

`src/lib/companion/offlineQueue.ts` stores 16 kHz PCM chunks in IndexedDB under
`gptdoc-companion-offline/chunks`. Every chunk is encrypted with AES-256-GCM
before the write. The key is derived with HKDF-SHA-256 from the pairing
participant secret when the phone joins. Neither the secret nor the key is
stored; the key is a non-extractable `CryptoKey` held in memory only.

A queue record contains only:

```
encounterId, chunkIndex, durationMs, byteLength, iv, ciphertext
```

No patient name, date of birth, health-card number, note text or transcript is
in a key, index, record or log line. The queue is capped at 30 minutes or
200 MB per encounter; a warning appears at 80% of either limit. A write past the
bound is refused and the UI says newer audio is not being buffered. Live audio
is unaffected by a full queue.

A chunk is removed when its own upload is confirmed, and not before. "Send to
desktop review" stops the microphone first, sends what is queued, and only when
nothing is left calls `wipe()`, which drops the key and clears the store. A
failed handoff keeps everything, starts buffering again, and the UI says so.

Locking the phone or leaving the page view ends the pairing but not the queue:
while that page stays open its audio can still be sent, and the screen asks for
it. Closing or reloading the page is different. The key goes with it, so the
next pairing deletes what was left, which nobody can read, and says that it did.

## Handoff to desktop review

The phone does not introduce a second upload route. Queued PCM is committed
through the same calls the desktop recorder uses:

```
openRecording (deterministic row id)
  -> POST /scribe/recordings/reserve
  -> signed PUT
  -> POST /scribe/recordings/complete
  -> POST /scribe/recordings/reconcile
```

`reconcile` is the existing commit step and is idempotent. The recording row id
is derived from the encounter id, so a reload or a second "Send to desktop
review" repeats the same row and the same segment verification instead of
opening another encounter. After `reconcile` verifies every segment, the
desktop's existing open-recording recovery prompt offers the audio for
transcription and review. Audio that was buffered while this was happening stays
queued for the next handoff.

The handoff result is "segments committed and verified", not "transcribed" and
not "note signed". Transcription still requires desktop AI consent and the
normal review path.

## Home-screen shell

`public/companion.webmanifest` starts at `/companion` and is used only while the
companion page is mounted. The existing `public/sw.js` remains the only service
worker. Its fetch handler is an allowlist: only the empty app shell
(`/` and `/index.html`) is cached. API calls, signed audio URLs, `/companion`,
the companion manifest, `/scribe/recordings/*` and every non-GET request are
left to the network. `src/lib/serviceWorker.test.ts` checks those paths.

## Failure modes

| Failure | What happens | What the clinician sees |
|---|---|---|
| Wi-Fi blip / ICE disconnect | Five bounded retries with jitter; same pair renegotiated | `reconnecting`, then `connected` |
| Signalling timeout | Poll retries with the same backoff instead of ending the pair | `reconnecting` |
| Five failed attempts | No further automatic attempts; media stays local | `offline-queued` / explicit error |
| Queue reaches 30 min or 200 MB | New chunks refused; existing chunks kept | warning at 80%, then limit message |
| Encryption/storage error | Live audio continues; chunk is not queued | error naming the buffer, not the patient |
| Handoff upload failure | Queue and key kept | "still encrypted on this phone; try again" |
| Handoff commit failure | Queue and key kept; no partial claim | explicit commit error |
| Phone lock / page hide | Capture stops and pair ends (existing privacy rule) | `ended` |
| Desktop lock | Pair ends | `ended` |
| Wrong patient / archived chart | Existing identity recheck ends the pair | pairing error |
| Production with no TURN | `create` refused before signalling | TURN configuration error |
| Production bundle without flag | Join button replaced by refusal | build-flag error |

## Still requires a real device and a real TURN

A human must verify, with synthetic data and an approved TURN service:

1. A physical iPhone and a physical Android phone, each on cellular data with
   Wi-Fi disabled, can complete pairing and send audio through `turns:`.
2. Walking out of Wi-Fi range and back reconnects within the five-attempt
   window, with no duplicate audio and no second encounter on the desktop.
3. Screen lock / app backgrounding during a network drop (the current page
   ends capture; confirm that is the behaviour you want, or change it
   deliberately with a privacy review).
4. TURN credential lifetime, relay bandwidth/cost, and whether the chosen TURN
   provider is approved for PHI metadata.
5. The home-screen icon opens `/companion`, not `/`, on iOS Safari and Android
   Chrome.
6. Offline queue behaviour across a real browser restart, storage pressure and
   a revoked/expired pairing secret.
7. A real cellular handoff between Wi-Fi and LTE, and a real TURN outage.

This repository's tests use synthetic PCM, fake timers and an in-memory store
for the queue. They do not prove TURN traversal, iOS background behaviour,
browser storage eviction or a real S3 round trip. No hosted TURN dependency or
paid service is added by this change; only environment configuration.
