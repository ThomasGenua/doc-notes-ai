# Connected visit workbench and research

Implemented 2026-10-28 on top of the desktop visit-reliability change. No production
migration, deployment, vendor outreach, paid model call or patient-data collection
was performed. No new database tables are required.

## Research that informed the work

- [TELUS PS Suite partner setup (Ocean)](https://support.cognisantmd.com/hc/en-us/sections/207205788-TELUS-PS-Suite-Integration-Set-Up)
  documents a TELUS contract and clinic integration enablement for that partner.
  This is evidence of a partner route, not permission to reuse Ocean credentials
  or a public API contract for this application.
- [TELUS CHR Enterprise API](https://help.inputhealth.com/en/articles/6483215-chr-enterprise-api)
  is for CHR, not an interchangeable PS Suite interface. Exact clinic product,
  version, hosting, approved scopes, sandbox and agreements remain external gates.
- [Heidi's workflow guide](https://support.heidihealth.com/en/articles/14648403-building-your-workflow)
  describes movement between mobile capture and desktop documentation, and puts
  tasks and evidence alongside scribing. Our inference: reducing workflow breaks
  is a more useful priority than adding another independent screen. The phone
  implementation below is much narrower than Heidi's mobile/offline offering.
- [Ambient AI Scribes in Clinical Practice: A Randomized Trial](https://pubmed.ncbi.nlm.nih.gov/41497288/)
  compared two scribes with usual care. Documentation-time results differed by
  tool and clinicians still reported inaccuracies. We therefore measure observed
  correction burden and actual workflow time rather than treating adoption,
  synthetic pass rates or a new feature as proof of benefit.
- [PubMed's user guide](https://pubmed.ncbi.nlm.nih.gov/help/) explains Boolean,
  date and publication-type searches, and broadening overly restrictive queries.
  The research tool exposes the exact query instead of manufacturing an answer.

These sources were checked on 2026-10-28. Vendor features and access requirements
can change; confirm them directly before purchasing or implementing a connector.

## One saved-visit status snapshot

Open a saved patient-linked note → **Finish this visit**. The guide now reads the
existing encounter board in one repeatable-read transaction rather than combining
separate note/task reads. It shows instruction review and portal release, active
draft review, linked referral transmission/receipt/report-review observations,
both agenda-created and note-derived tasks, and the manual EMR handoff.

- Only explicitly linked records from the owned active chart are included.
- An unsigned note, unreviewed instructions, changed letter draft, stale task or
  unconfirmed filing offers a next review step. The button only navigates.
- A future task is not overdue merely because today's documentation is finished.
- No aggregate "care complete" score is computed. Missing records are not proof
  that no work is needed. Category limits remain visible.
- A manual confirmation is labelled as a human confirmation, **not an API
  receipt**. A changed hash or addendum after confirmation invalidates its current
  status. Downloads and portal releases do not prove recipient reading.
- Responses carry note/patient identity and a checked-at time. Failed reads clear
  old status. Explicit refresh is still needed after changes; this is not a live
  vendor notification feed.

Live PS Suite access remains disabled. The handoff card provides the distinction
between PS Suite and CHR, an onboarding checklist and copyable questions. Copying
does not contact anyone, sign an agreement or configure credentials.

## Exception-focused review

The source-review panel can show unreviewed findings, contradictions, possible
omissions, unsupported statements or patient attribution, with keyboard navigation
and a next-unreviewed action. Global counts remain visible; filtering never
dismisses a finding or changes the model's conclusion. Existing source-location,
ambiguity, stale-note and clinician-mark behavior is retained. This does not add
a clinically validated error detector or priority/severity classifier.

## Research without automatic chart disclosure

The saved-note screen includes a blank PICO-style research question builder,
publication-year/design filters and exact PubMed URL preview. No note, patient
identifier, transcript or chart context is inserted. A clinician must attest to
the exact query before an external link is exposed; changing any query field
clears that attestation. The link uses no referrer. The query will be visible to
PubMed and may appear in browser history; this checkbox is not automated
de-identification. Enter general questions only.

The appraisal worksheet asks for the source, design, population, absolute benefits,
harms, uncertainty, limitations, applicability and clinician interpretation. It is
transient tab state protected by the existing unsaved-work guard. Explicit copy
does not save to a chart, validate a citation or send instructions to a patient.
There is no LLM answer, retrieval backend, paid database access or automatic medical
recommendation. The older excluded Evidence screen was not enabled.

## Phone capture: LAN development and configured production path

This is an audio-only, same-account, direct WebRTC capture client, not an
iOS/Android native app. It is disabled by default. Outside production,
`COMPANION_PAIRING_ENABLED=true` enables it for qualification. In production it
also requires a configured TURN relay (`TURN_URL`, `TURN_USERNAME`,
`TURN_CREDENTIAL`) and a frontend built with `VITE_PHONE_COMPANION=1`; without
TURN the server refuses to start a capture session rather than falling back to
host candidates. See [phone-capture.md](./phone-capture.md) for the state
machine, encrypted offline queue, handoff and the real-device/TURN checks that
remain.

1. Serve the web app and API over clinic-approved HTTPS. Development still
   needs a reachable LAN address (a phone cannot use `localhost`, and ordinary
   HTTP LAN addresses do not satisfy browser microphone requirements). Off the
   LAN, configure TURN and build the companion surface with
   `VITE_PHONE_COMPANION=1`. Desktop and phone must use the same application
   origin/account.
2. In an in-person scribe session, select the patient, expand **Use a phone
   microphone (development)** and pair. On the phone, sign in first, then scan.
3. Match the server-read patient identity and six-digit code on both devices.
   Approve on the desktop. On the phone, separately confirm permission and press
   **Start sharing microphone**. Pairing alone never opens the microphone.
4. The desktop's normal patient/AI-consent checks and Record button are still
   required. Until then the phone is sharing audio with the computer, but the
   scribe is not recording or transcribing it. No audio is played aloud.
5. Pause, disconnect, leave the page or lock the app: stop sharing. A transient
   media/signalling loss retries the same pair with bounded backoff (1s, 2s, 4s,
   8s, 8s) and never creates a second encounter. While disconnected, the phone
   buffers encrypted chunks in IndexedDB; "Send to desktop review" commits them
   through the existing recording reserve/complete/reconcile route. A full queue
   (30 minutes / 200 MB) refuses new chunks and says so. The computer microphone
   never starts as a silent fallback.

Security/operational boundaries:

- 256-bit single-use invitations are carried in the URL fragment, removed from
  browser history on load, and hashed in server memory. Participant secrets are
  separate for each device. Every operation requires authenticated ownership.
- The six-digit display code is a human check, not the authentication secret.
- One pairing per clinician; immutable patient and capture ID. Current patient
  name/date-of-birth identity is rechecked during signalling. Archived charts or
  changed identity end the pair. Capture ID is a locally reserved workspace ID,
  not a vendor encounter match.
- Two-minute invitation expiry, bounded memory/payloads, audio-only signalling,
  one immutable ordinary offer/answer, an explicit reconnect renegotiation,
  20-second server heartbeat expiry, shorter client failure timeout and a
  90-minute maximum. Late media permission results are stopped.
- TURN is operator configuration, not a hosted dependency. The server logs only
  the count of ICE servers. Without TURN in production it refuses a capture
  session. No audio passes through the API; it holds ephemeral signalling,
  including ICE network metadata, and discards it on close/expiry. Request bodies
  are redacted by the existing logging policy.
- Single server process only. Restart ends all pairs; multi-instance deployment,
  independent recording leases across unrelated sessions, true background phone
  capture, cross-network operation and native OS qualification are not
  implemented. The encrypted queue is bounded and local to one phone; it is not a
  cross-device synchronisation service. Do not enable for real patient use on
  these tests alone.

## Pilot rehearsal and remaining clinical work

Clinic pilot setup now includes six fictional cases (18 manual checks): primary
care negation, uncertain medication history, pediatric speakers, mental-health
preferences, interrupted virtual audio and a French/English source. The worksheet
does not call a model; reviewers assess output obtained separately under their
approved process. Empty, failed and uncertain ratings stay distinct. Copyable
reports always say `clinicalQualification: false`, even if every item passed.

Existing pilot protocols and baseline/assisted workflow measurements remain the
system of record. The clinic still needs authorized participants, model/prompt
captures, fluent reviewers for each intended language, a review rubric, clinical
sign-off and real-world measurement. This change recruits nobody and makes no
Ontario qualification, regulatory approval or clinical-benefit claim.

All new static interface copy has French, Spanish, Brazilian Portuguese,
Simplified Chinese, Japanese and Italian entries. Native-speaker clinical UX
review is outstanding. Synthetic case text and copied technical worksheets are
explicitly English except the named French source; clinical content is not
automatically translated.

## Verification

Use the lockfiles and synthetic database, never a production/clinical database.
Run frontend/server typechecks; focused tests for `visitCompletion`, `reviewFocus`,
`researchWorkbench`, `pilotRehearsal`, `phoneCompanion`, `companion/offlineQueue`,
`companion/reconnect`, `companion/gate`, `companion/handoff`, `serviceWorker`,
`FinishVisitPanel` and `ResearchWorkbench`; existing grounding, recording,
encounter-board, language and handoff regressions. Backend tests include
`companion/sessions.test.ts`, `companion/routes.database.test.ts`,
`interop/emr-adapter.test.ts` and
`clinical/connected/encounter-work.database.test.ts` under restricted RLS.

`e2e/connected-visit-workbench.spec.ts` uses the existing authenticated synthetic
fixtures and fake browser microphone. It skips without explicit development
pairing opt-in. Set the development pairing flag, local API
and DB URLs, and local AI stub before running. It does not open PubMed, send a
clinical question or use a real microphone. Browser-device success is not proof
of physical phone, Mac, sleep/interruption or cross-network behavior.

Verified locally on 2026-10-28:

- Frontend and server typechecks passed.
- 17 focused frontend regression files passed (194 tests, including the final
  review-filter regression); this is not a full-repository test-suite claim.
- 26 backend tests passed, including actual restricted-role database and HTTP
  authorization checks, source-task inclusion and manual-filing/addendum expiry.
- Browser qualification passed: two feature tests plus two authentication setup
  tests. Separate authenticated browser contexts exchanged synthetic audio;
  neither automatic transcription nor a fallback microphone started.
- Production frontend build and bundle-scope check passed. The existing Vite
  configuration and large-chunk warnings remain.
- Repository lint passed with zero errors and 350 existing warnings. New companion
  hook/component files also passed focused lint with no warnings.
- Desktop visit-status, research and phone-sized pairing screenshots were inspected.

No production connection, physical-phone/OS matrix, live vendor receipts, real
clinical pilot, clinical accuracy assessment or native-speaker qualification was
completed. Those are release gates, not inferred successes from these checks.
