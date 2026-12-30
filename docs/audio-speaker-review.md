# Audio speaker review and long recordings

From a saved note with a retained recording, open the Recording area and build
the optional listening index after reviewing its request/minute/cost estimate.
Stop preserves completed minutes; Resume continues after the last durable minute.
A completed index is reused for the same audio object, ETag, transcript hash and
model. The full note and original transcript are unchanged.

## Long visits

Migration `0038_long_audio_review.sql` raises the ceiling to 90 minutes. Only the
app’s canonical 16 kHz mono PCM16 WAV layout is accepted. The server reads the
header and then one measured minute at a time using conditional storage byte
ranges. It refuses stores that ignore ranges or change object identity. The
measured duration, rather than stale note metadata, supplies the estimate.

Completed segments are persisted before another call begins. Sequential calls,
at most 90 successful minutes for a build, bound audio memory and concurrent
provider requests for that build. A process interrupted after an upstream answer
but before the database append may resend that unsaved minute on resume. Failed
provider calls may be billable and are not part of the successful-segment count;
the displayed price is an estimate, not a provider invoice.

Cancellation on the instance running a build aborts its in-flight transfer.
Across instances, cancellation takes effect at the next minute boundary.
Existing consent withdrawal and audio-retention deletion remove the derived
index and its speaker-role assignments. This extends audio review, not capture
limits or the qualification of particular devices/languages.

## Optional provider configuration

`AI_AUDIO_REVIEW_MODEL` overrides the transcription model for review only. It is
unset by default. `AI_AUDIO_REVIEW_USD_PER_MINUTE` supplies the operator’s rate;
the ordinary transcription rate is reused only if both models are identical.

`AI_AUDIO_REVIEW_MODEL` names a model on the `gateway` transcription provider
only; with `AI_TRANSCRIBE_PROVIDER=deepseek` (or `deepgram`) the review model is
that provider's own. `deepseek-asr` returns no speaker diarization and no word
timing: its one segment per transcription part spans that part only (up to
110 s), so a quote links to the part of the recording it came from, never to a
word or a speaker. `nova-2` returns diarized segments.

The adapter recognizes the documented `gpt-4o-transcribe-diarize` model name,
with an optional gateway prefix such as `openai/`. It sends
`response_format=diarized_json` and `chunking_strategy=auto`, omitting unsupported
prompt, language and timestamp-granularity options. Default and unknown models
continue ordinary transcription; their output cannot acquire an audio-speaker
claim simply because it contains fields called `speaker` or `start`.

This is an opt-in adapter. No provider was enabled and no paid calls were made
for verification. An operator must confirm the approved gateway’s actual model
and diarized-format support, contract/data boundary, account access and rate.
The documented legacy model is scheduled for removal on February 26, 2027;
verify current provider availability before configuring it. No replacement
model is silently substituted.

Official documentation:
- [Speech-to-text speaker diarization](https://developers.openai.com/api/docs/guides/speech-to-text)
- [Model deprecation schedule](https://developers.openai.com/api/docs/deprecations)

## Clinician review

Audio speaker review appears only when a recognized provider returns valid
speaker IDs and finite, ordered timestamps within the measured audio segment.
Invalid or absent evidence falls back to measured-minute links and has no audio
speaker labels. Legacy invalid timing also falls back to minute playback.

Choose a recording minute, listen to its actual passages, and assign each voice
Clinician, Patient, Caregiver, Interpreter, Other or Unassigned. Selections are
saved under the physician-owned index and reappear when it is reopened. The
interface does not infer a role from wording, voice identity or a person’s name.

Each minute is a separate provider request: `0:A` and `1:A` are different,
unlinked voice labels. The interface states this limitation and requires
assignment independently. Provider labels may be wrong; playback remains
available to check them. These review turns do not rewrite chart facts, the
transcript of record, or the note. Existing text-based speaker turns retain their
explicit wording-inference disclaimer.
