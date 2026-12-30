# Guided visit finish and source-linked draft suggestions

Implemented 2026-10-23. This extends the existing review workspaces; it does not add diagnosis, prescribing, autonomous follow-up, transport, or live EMR filing. No migration is needed beyond the existing migrations through 0066. No production configuration or patient data was changed for this work.

## Finish this visit

Open an existing saved, patient-linked note → **Finish this visit**. The five steps lead to the existing note/signing review, patient instructions, chart letter history/referral preparation, follow-up review/tasks, and visit packet/EMR handoff controls.

- Navigation is not completion. There is no automatic checkmark, signing, task closure, letter creation, sending, or filing. Future follow-up tasks need not be completed to finish documenting today’s visit.
- Status comes from the saved note’s existing packet-source and follow-up endpoints. Failed or wrong-patient reads clear the old snapshot and never show “complete.” Refresh explicitly after changing instructions or other records; counts are not a live delivery monitor.
- Unsaved note, patient, appointment, or transcript-turn edits block downstream guide actions until saved or discarded. The note/signing review stays accessible. A change of note/patient resets the guide and rejects late status responses.
- Letters are explicitly labelled **chart-wide**, not automatically attributed to this visit. The clinician verifies visit, recipient and sources. Resuming a work-note/referral draft preserves its selected draft ID and tool type.
- The existing instructions dialog is shared with its toolbar button, not duplicated. The guide does not enqueue translation or release a handout by opening it.
- This is guided navigation around existing tools, not a single atomic “complete visit” transaction. A downloaded packet does not prove delivery, and an exported note does not prove EMR filing.

## Source-linked drafts

Open a patient → Clinical workflows → **Clinical decision memory** or **Specialist-answer review**. Open and explicitly link the source records first, then expand **Source-linked draft suggestions**.

The service is **off by default**. `AI_CARE_DRAFTS_ENABLED=true` is a server-side operator release decision, after the qualification below. The public AI boundary endpoint reports its state. An older server without that field is treated as disabled. Manual workspaces remain usable with the flag off.

For decision memory, choose one linked signed note or approved document. For consultation review, select one linked original referral and one linked approved report. Verify that the report actually answers that referral; same-patient ownership is not proof of that relationship. The interface names the configured AI gateway and asks the clinician to confirm the patient and selected records. Existing current chart consent and the production data-boundary assessment are required independently; the checkbox does not grant patient consent.

Generate → inspect candidates alongside the full originals → explicitly apply to an **unsaved** workspace draft → edit/complete missing fields → attest and save through the existing versioned workflow.

### What the suggestions can and cannot do

- Decision fields contain exact source passages or null. Unknown fields become blank, never invented reasons, preferences, alternatives or consent. Applying a suggestion refuses to overwrite any existing decision text, including edits made while verification was in flight.
- Referral questions come only from the original referral reason/notes, not its report summary or metadata. Report passages are **candidates**, not assessed answers. Applying one adds a pending question with blank clinician assessment and no follow-up item/task. Null is not proof that no answer exists.
- Strict JSON validation rejects unexpected fields, duplicates, fabricated/translated passages and ambiguous repeated quotations. Maximum: 5 decisions or 10 proposed questions, 2,000 characters per passage (1,000 for referral questions), 60,000 total selected source characters. Oversized input is refused before transmission, not silently truncated.
- Exact text matching is **not semantic validation**. A quote can be real but assigned to the wrong decision or omit relevant surrounding negation, timing or attribution. The prompt asks for complete passages; software matching cannot prove that it obeyed. Full-source clinician review is essential. JSON-escaped/multiline referral passages may fail the existing exact-match rule; use manual review instead of weakening evidence validation.
- Suggestions live only in transient component state until the clinician explicitly saves the edited workspace. Changing the patient identity, linked source revision or referral/report pair clears them. No model result is automatically persisted.
- Before sending, the server checks RLS/ownership, active chart, current patient identity, source availability/hash and consent, then commits the PHI disclosure. Provider failures retain that disclosure. After generation, and again before applying in the UI, current identity, source hashes and consent are checked. Existing save-time checks remain authoritative against later changes.
- The provider/model is the one every text call uses (`server/src/ai/providers.ts`, `deepseek-flash` by default); this change does not introduce an OpenAI API integration or change residency claims. Only selected source contents are sent, not the whole chart.

## Qualification before enabling

Keep the flag false until the clinic/operator has approved the provider, data flow and deployment boundary, and clinicians have evaluated actual model captures. The tests below use a deterministic local stub and do **not** qualify the model.

Use synthetic/de-identified authorized cases and record model/provider version, prompt version, source hashes, returned JSON, quote-validation results, clinician labels and failure decisions. Review at least:

| Case | Required clinician-reviewed result |
| --- | --- |
| Explicit decision and documented reason | Both tied to the same actual decision; no causal inference |
| Reason/preference absent | Missing fields null, not “not discussed” invented by the model |
| Considered, declined, historical and conditional options | Not misrepresented as current completed care |
| Negation, uncertainty, multiple speakers | No lost negation, attribution or timing |
| Two decisions with different reasons | No cross-assignment of reasoning or preferences |
| Referral with summary text or metadata | Only original questions proposed |
| Report with partial, conflicting or unrelated answers | Candidate passages only; no automatic answer grade |
| No matching answer | Null/empty candidates do not claim a specialist omission |
| Repeated passages, malformed JSON, long records | Refused safely; no silent truncation or partial application |
| Commands embedded in the record | Treated as source data, not instructions to the model |
| French, Spanish, Portuguese, Chinese, Japanese, Italian | Verbatim evidence, reviewed by fluent clinical readers |
| Source revision, identity change or consent withdrawal in flight | No application of obsolete output |

A release threshold and sign-off must be set by the clinic’s qualified reviewers; passing a small synthetic set is not evidence of clinical accuracy. Revalidate after prompt/model/provider changes. Disabling the flag stops both generation and apply checks, without deleting saved clinician-reviewed history.

The OpenAI documentation skill informed strict schemas, explicit empty/missing outputs, and the separation of software tests from clinical/model qualification. Its [structured-output guidance](https://developers.openai.com/api/docs/guides/structured-outputs) notes that schema conformance does not prevent incorrect contents; [evaluation guidance](https://developers.openai.com/api/docs/guides/evaluation-best-practices) informed the typical, edge and adversarial review cases above. These principles are applied to the existing provider, not claimed as OpenAI Structured Outputs enforcement.

## Verification and reproduction

All automated checks use synthetic data. The new backend suite verifies restricted RLS, ownership, unsigned/stale sources, production boundary refusal, consent, disclosure-before-network, source/identity/consent races, malformed output and size limits. UI tests verify explicit preview/application, non-overwrite, source/patient resets, pending question state, status failure and controlled instructions opening. Chromium exercises the actual API/database with only the AI gateway stubbed.

Final local results: 29 backend checks (15 unit + 14 restricted-database), 34 frontend/regression checks, and 4 Chromium checks (2 authentication + 2 feature journeys) passed. Frontend/server typechecks and the normal production build passed. Focused lint has no errors; the existing `fetchTemplates` hook-dependency warning in `NoteDetailView` remains. The build retains its existing Vite native-config/chunk-size warnings. The local test instance was stopped after verification; no production migration or deployment was performed.

Run frontend tests for `careDrafts`, `CareDraftSuggestions`, `FinishVisitPanel`, `TranslatedInstructionsButton`; backend tests for `care-drafts` and `care-drafts.database` plus existing decision/consultation regressions. Database tests require a local fully migrated synthetic database, a restricted `DATABASE_URL`, and a separate fixture `DATABASE_ADMIN_URL`. Do not point them at production.

For `e2e/visit-finish-drafts.spec.ts`, seed the existing E2E accounts, use the normal shipped frontend build, match `VITE_API_URL` to the API port and `CORS_ORIGINS` to the preview origin, set `AI_CARE_DRAFTS_ENABLED=true` **only in the test process**, and point `AI_GATEWAY_URL` to `http://127.0.0.1:8788/v1/chat/completions` with a synthetic key. The existing Playwright config starts that local stub. Never run this browser fixture with a real provider URL.

All new static labels have six-language entries. Clinical text is not translated. Fluent-speaker review is still pending. The full translation audit retains the two independently verified pre-existing failures: 92 unresolved dynamic call sites vs its limit of 78, and the duplicate `clinician-entered` catalog key. No audit limits or CI settings were changed.
