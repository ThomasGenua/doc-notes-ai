# Synthetic note-quality evaluation

This qualifies the **evaluation harness**, not the clinical product. No provider
capture or clinician review was performed as part of implementing this tooling.
The default `npm run eval` is now an offline preflight, not a paid model run.

## What is measured

The 15 synthetic transcript cases cover dosage/decimal units, laterality,
negation, measurements, chart context, allergies, stopped medications, declined
interventions, pain scales, family versus personal history, resuscitation
preferences, pending results, companion attribution, and French-to-English
documentation. They are documentation exercises, not treatment recommendations.

The capture uses the production `voice-to-note` registry's model, system prompt,
and user-message builder. Its manifest binds the complete fixture set, rendered
requests, scorer version, and exact clean Git commit. It does **not** exercise
microphones, audio transcription, encounter consent, authentication, or storage.
Use the existing recording qualification and browser suites for those paths.

Phrase recall is not clinical accuracy. The scorer may reject good paraphrases,
flag a correctly negated alternative, or miss an error outside its phrases.
Numeric/word boundaries prevent partial matches such as `500 mg` within
`1500 mg`, or `5 mg` within `0.5 mg`. Chinese/Japanese phrase matching remains
space-independent; it is not a semantic or grammatical validator.

## Operator workflow

1. Review the synthetic fixtures, choose a clean candidate commit, and run
   `cd server` then `npm run eval -- --preflight`. This makes zero provider calls.
2. Separately approve the gateway/data destination, provider retention and model
   version, and cost. Set `AI_CANADA_ROUTE=aws` ([setup](canadian-ai-route.md)), or `AI_GATEWAY_URL` and its key (`DEEPSEEK_API_KEY`, or
   `AI_GATEWAY_API_KEY` for another gateway) through your private operator environment. This command no longer auto-loads `.env`.
   Use an explicit HTTPS endpoint without embedded credentials/query/fragment.
   Nothing here enables production clinical functions or changes routing.
3. Create a private `server/eval-artifacts` directory (ignored by Git). From
   `server`, explicitly run:

   ```text
   npm run eval -- --run-synthetic --output eval-artifacts/candidate.json
   ```

   This makes at most one request per case, sequentially, with a 60-second limit,
   no retries, no redirects, and a 256-KiB response limit. It sends only the
   checked-in synthetic fixtures, never charts or user-supplied transcripts.
   The output path must be new: it is reserved before the first request and
   never overwritten. Interrupted captures are invalid and must not be reused.
4. On the **same clean candidate**, rescore offline and create an unfilled review
   worksheet:

   ```text
   npm run eval -- --report eval-artifacts/candidate.json --review-template eval-artifacts/review.json
   ```

   Reports omit generated note text and provider error bodies. Raw synthetic
   outputs remain in the private capture. Files request mode `0600`; Windows
   operators must additionally enforce appropriate folder ACLs. Do not upload
   captures or worksheets into public CI artifacts, issues, or this repository.
   A changed commit, prompt, fixture, or output hash invalidates the capture.
   Hashes are consistency checks, **not** signatures or proof of provider origin.
   A provider model alias may change independently; record the provider's exact
   version in the separate operator evidence and recapture when it changes.

Exit `0` means preflight eligible or all automated checks passed, depending on
mode; `1` means failed/incomplete evaluation; `2` means invalid setup/input.
All evaluation reports retain `clinicalReleaseReady: false`. Execution errors
are reported separately from omitted phrases and never silently dropped to
produce a passing run. A summary's recall covers completed cases only: inspect
coverage, integrity errors, and execution errors, not just its percentage.

## Qualified review and a small clinic pilot

The worksheet starts `NOT_PERFORMED`; no reviewer, approval, time-saving claim,
or clinical sign-off is fabricated. A qualified clinician should compare every
output against its exact transcript and chart context, recording:

- unsupported statements and omitted relevant facts;
- patient/companion attribution and negation errors;
- dosage, unit, laterality, timing, and pending-versus-completed errors;
- actual correction minutes, accept/revise/reject decision, and observations;
- reviewer identity, review date, and the unchanged output hash.

Have a qualified bilingual clinician review the French case. Use the existing
`eval:languages` / `eval:languages:capture` framework for broader language
coverage; this one case does not qualify a French UI or multilingual scribe.
Do not equate translated text quality with accent recognition.

Start with the clinic contact and synthetic encounters, not patient recruitment.
Run the same cases through the existing pilot review workflow and collect actual
review/correction time plus rejected outputs. Use `docs/scribe-review-pilot.md`
and `docs/pilot-release-report.md`; do not build a second measurement system.
Compare candidates on the same cases and review rubric. Record baseline and
assisted total effort separately; navigation timings alone are not time saved.
Escalate any altered medication, attribution, negation, or invented result to a
human release decision, regardless of automated pass count. Patient-data pilots
require separate clinic authorization, an agreed data boundary, consent workflow,
and the existing operational release evidence. Live EMR filing stays disabled.
