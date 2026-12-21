# Document and scribe review pilot exercise

This extends the [clinic pilot acceptance](./pilot-acceptance.md) dry run. Use
synthetic charts and recordings first. Automated database and browser tests are
engineering evidence; the operator exercises below remain **NOT RUN** until a
named person performs them on the intended clinic devices and records results.
This document does not approve a clinical release.

The [clinic productivity guide](./clinic-productivity.md) adds the document
queue, explicit cross-minute speaker links, staff handoffs, and an offline
recording/device evidence checker. Apply migrations `0040` and `0041` before
exercising those features. Those additions do not satisfy the operator gates.

Record the build SHA, migrations, environment, device/browser versions, operator,
observer, date, fixture IDs, expected result, actual result and deviations. Keep
synthetic fixture contents outside analytics and problem-report telemetry. Do
not enter live patient information into a test environment.

## Preparation

The [ten-encounter worksheet](clinic-review.md#ten-encounter-exercise) is included
in the same packet. It records workflow checks separately from paired timing,
partner qualification and clinician approval.

### First paired clinic session (NOT RUN)

Ask the clinic contact to schedule **two clinicians, an observer and a test
EMR or labelled mock destination**. Do not use a real patient or live filing.
Generate the packet below and give the observer `paired-pilot.json` and the
three corresponding case transcripts in `review.html`. The candidate SHA
and fixture digest identify the run; no model calls are made by the generator.

1. Use clinician codes A/B. Each clinician does the same three synthetic
   cases (decimal dose, companion attribution, pending result) with both
   their usual documentation process and GPTDoc. Use fresh synthetic charts
   and blank notes, follow the supplied order, and do not show the previous
   note. The counterbalanced order reduces but cannot eliminate recall bias.
2. Time **active seconds** for writing/capture-related documentation,
   reviewing/correcting, and manual filing/verification; don't double count
   simultaneous work or include unrelated interruptions. Apply the same start
   and stop rules to both arms. Count clinically important corrections,
   including omissions found against the fixture, not stylistic edits.
3. Open the intended destination and check chart identity and final contents.
   Only then mark `CONFIRMED_TEST_CHART`; a copied clipboard or an app
   signature isn't a receipt. Mark `UNCONFIRMED` for a failed/incomplete
   attempt, `WRONG_TEST_CHART` for a mismatch, and `NOT_RUN` only for an
   unattempted arm. Stop for any wrong chart or safety-relevant discrepancy.
   Keep details, contacts and sign-offs in clinic-controlled storage.
4. From `server/`, run `npm run pilot:paired-summary -- PATH/paired-pilot.json`
   offline. Report all 12 scheduled arms and their filing outcomes, assessed
   arms and correction counts. The median paired difference is usual minus
   GPTDoc active seconds, **only** for pairs confirmed on both sides. A null
   result is not zero. Neither a small sample nor a mock destination
   establishes clinical safety, vendor integration or product-wide savings.
   Fix the largest observed source of rework before expanding the pilot.

Generate an offline packet from a clean committed candidate:

```sh
cd server
mkdir -p eval-artifacts
npm run pilot:review-packet -- --output eval-artifacts/clinic-review-NEW
```

The new directory contains printable `review.html` and a companion `review.json`:
15 synthetic source cases using the existing note-quality rubric, plus eight
real-device/manual-EMR exercises. No model is called; generated outputs,
reviewer decisions, device results and signatures remain blank. The packet is
bound to the candidate SHA and fixture/prompt hashes. It refuses to overwrite
an existing packet. Follow [note quality evaluation](./note-quality-evaluation.md)
for separately authorized model capture; a prepared packet is not evidence of
review or release approval. The clinic coordinator arranges reviewers and
physical device checks. Use a qualified bilingual reviewer for the French case.

- Use two synthetic clinician accounts with distinct patient charts and current
  consent records. Retain the existing ten-encounter acceptance gates.
- Apply the current migrations, including `0036_document_text_review.sql`,
  `0037_documentation_preferences.sql`, `0038_long_audio_review.sql` and
  `0039_document_text_extraction_mode.sql`.
- Verify the API connection role is neither superuser nor `BYPASSRLS`, and
  `ENFORCE_DATABASE_RLS=true`. Use a separate migration/admin connection.
- For local storage use `deploy/object-storage.sh`: its real MinIO preflight,
  encrypted readback and unsigned-read checks must pass. Set
  `OBJECT_STORAGE_CORS_ORIGINS` to include the actual preview origin.
- Use the repository model stub for automated scenarios. Native document
  extraction runs Poppler/Tesseract on the server; the API image includes the
  language packs for English, French, Spanish, Portuguese, Simplified Chinese, Japanese and
  Italian. Verify the deployed image contains those programs and languages.
- Create a text PDF, a scanned PDF and image fixtures with known page-by-page
  text, synthetic dates, units, negations and identifiers. Include a rotated or
  poor-quality scan, a long document and an unsupported file.
- Prepare a retained canonical 16 kHz, mono, PCM16 WAV over twenty minutes and
  a separate recording over the ninety-minute indexing ceiling. Mark expected
  passage times. Use consenting actors for any recorded device exercise.

## Synthetic workflow scenarios

Every row starts **NOT RUN**. Record the actual evidence before changing its
status; a unit test with the same name does not complete an operator exercise.

| Scenario | Expected result | Status / evidence |
| --- | --- | --- |
| Open a chart document and extract its text | The original remains available beside page-numbered extracted text. Text extraction and OCR provenance are visible. No clinical chart assertion is approved automatically. | NOT RUN |
| Compare dates, numbers, units and negations with the original pages | The operator can correct the extracted text before approval; unsupported or unreadable content is exposed for review. | NOT RUN |
| Save extraction edits, reload, then approve | Draft changes restore from the server. Approval records a reviewed copy bound to this source document and its version. | NOT RUN |
| Edit one extraction in two tabs | A stale update is refused rather than replacing the newer correction. Reload allows an informed retry. | NOT RUN |
| Interrupt extraction, restart the API and retry | The interface reports progress or failure and can retry abandoned work. It does not claim completed extraction or approval after an unconfirmed response. | NOT RUN |
| Replace a source object at the same path | Source identity changes prevent the old approved extraction from being reused as current text. | NOT RUN |
| Switch charts during a pending document request | The previous chart's response is not displayed on the new chart. Another clinician cannot extract, edit or approve it using its IDs. | NOT RUN |
| Archive, merge or delete the synthetic chart/document | New extraction writes on an archived chart are refused. Reparenting invalidates the former review; deleting the original removes its extraction copy. | NOT RUN |
| Submit an oversized, unsupported, corrupt or excessively long document | A bounded, explicit failure appears; no partial result is represented as a complete reviewed document. | NOT RUN |
| Estimate and build a listening index for a recording longer than twenty minutes | The estimate, progress and cost information cover the measured recording up to ninety minutes. The player still opens the original audio. | NOT RUN |
| Stop midway, reload and resume the listening index | Completed one-minute chunks remain available; processing continues from unfinished work with source identity verified. | NOT RUN |
| Listen to a passage near the start, middle and end | Playback reaches the actual recorded interval; retrieved provider text is presented as review text rather than exact clinical evidence by itself. | NOT RUN |
| Try a noncanonical WAV, compressed recording or recording over ninety minutes | Indexing reports its actual supported limit/format and leaves full-player review available. | NOT RUN |
| Replace retained audio with a same-size object | The changed ETag prevents reuse of the old index and role assignments for the new recording. | NOT RUN |
| Review provider-separated voices and assign roles | Only valid audio-provider speaker spans enable the speaker-review interface. Roles are explicitly selected after listening and saved on the server. | NOT RUN |
| Compare the same provider speaker label in two different minute chunks | Labels are treated as request-local identities; the same label does not automatically identify the same person across minutes. | NOT RUN |
| Change a speaker role, clear it and reload | The explicit assignment or unassigned state restores. The saved transcript and clinical note are preserved. | NOT RUN |
| Make the same supported presentation edit in two distinct notes | Opening Documentation preferences and checking presentation edits records two observations for the same heading structure and language. | NOT RUN |
| Check the same edit repeatedly on one note | Repeated saves/checks do not manufacture evidence from additional encounters. | NOT RUN |
| Explicitly approve a repeated layout or English vital-sign expansion | Only the approved closed rule applies to future drafts with matching section structure and language. Existing notes stay as written. | NOT RUN |
| Disable, enable, undo or delete a preference | The intended action persists with version checks and safe retry IDs. A stale preference edit is refused. | NOT RUN |
| Make a patient-specific clinical wording or medication abbreviation change | The change is not learned as a presentation preference. Names, note text and patient facts do not appear in stored preference data. | NOT RUN |
| Use a second clinician, another note structure and another language | Preferences remain physician-scoped and do not apply outside the approved structure/language scope. | NOT RUN |
| Complete the consultation and EMR handoff | Approve the corrected note, export through the chosen manual profile and explicitly confirm receipt in the actual destination. App approval alone does not establish EMR filing. | NOT RUN |

## Clinic device and interruption gates

These require the clinic's actual hardware and workflow. Record failures and
recovery steps for each tested combination, including microphone and audio
output device models. The local synthetic implementation work does not satisfy
these gates.

| Gate | Required observation | Status / owner / evidence |
| --- | --- | --- |
| Clinic desktop browser and microphone | Complete capture, pause, resume, transcription, passage playback, correction and export on the actual device. | NOT RUN |
| Bluetooth headset connect/disconnect | Capture and playback errors are visible; recovery does not silently omit or duplicate retained audio. | NOT RUN |
| Phone interruption or audio-focus loss | Incoming call, screen lock/backgrounding and return show the real recording state and recoverable work. | NOT RUN |
| Unstable network | Disconnect during capture, upload, extraction, index processing and save; confirm accurate retry and saved-state indicators. | NOT RUN |
| Long complex consultation | Measure elapsed processing time, correction time, completed audio coverage and successful passage playback. | NOT RUN |
| Two tabs and second device | Verify draft conflicts, source changes and explicit transfer of saved work; microphone state is not assumed to transfer. | NOT RUN |
| Clinic accessibility | Complete the review using keyboard navigation, appropriate zoom and the clinic's smaller-screen devices. | NOT RUN |

## Language and provider gates

Interface translations, installed OCR packs and synthetic stub output do not
measure clinical transcription accuracy. Keep encounter language, interface
language, OCR language and document language distinct in the test record.

| Gate | Required evidence | Status / owner / evidence |
| --- | --- | --- |
| English, French, Spanish, Portuguese, Chinese, Japanese and Italian OCR | A fluent reviewer compares known fixture text with the original pages, including dates, values, units and negations; document the tested scan quality. | NOT RUN |
| Each enabled encounter language | Clinician and fluent reviewer evaluate actual provider transcripts and drafted notes against the recording, including critical corrections and omissions. | NOT RUN |
| Mixed-language encounter and interpreter | Verify the actual provider's behavior and explicit speaker role assignments against known dialogue. | NOT RUN |
| Audio speaker provider capability | Verify the configured gateway/account accepts the selected model's diarized output and returns valid timed speaker spans. Record the approved provider and model version. | NOT RUN |
| Processing boundary and provider cost | Confirm the clinic's approved data-processing configuration, consent workflow, current provider capability and observed long-recording cost before enabling a real gateway. | NOT RUN |

`AI_AUDIO_REVIEW_MODEL` and `AI_AUDIO_REVIEW_USD_PER_MINUTE` are optional
configuration for the retained-audio review path. Leaving them unset uses the
existing transcription path and does not imply audio-provider speaker support.
The implementation does not activate a new paid model or certify a provider's
clinical accuracy. Record the actual configured provider/version during the
operator exercise.

## Canadian EMR and release gates

| Gate | Required evidence | Status / owner / evidence |
| --- | --- | --- |
| First clinic and EMR product selected | Name the clinic, country/province and exact EMR/version; record the clinic-approved workflow. | NOT RUN |
| Manual export round trip | Confirm patient matching, section rendering, accented/multilingual text and actual chart receipt on the selected EMR. Record destination and confirmation. | NOT RUN |
| Live integration access | Approved vendor documentation, sandbox/account access and clinic authorization are supplied before implementing or qualifying a live integration. | NOT RUN |
| Ten synthetic encounters and pilot metrics | Complete the original acceptance exercise with recorded correction time, export success, recording failures and clinician feedback. | NOT RUN |
| Production and clinical release approval | Complete the existing operational, privacy, legal and clinic-lead sign-off on the intended Canadian deployment. | NOT RUN |

For each deviation, record severity, reproduction steps, affected fixture,
temporary operating constraint and owner. Keep unresolved acceptance results
visible in the pilot record. A successful build or CI run is not a substitute
for these external observations.
