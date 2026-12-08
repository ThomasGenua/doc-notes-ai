# OSCAR Phase 4 reliability and validation record

This document separates verified behavior from implementation assumptions. No
authorized live OSCAR installation, client registration, OSCAR version/vendor,
test provider, test patient, or test appointment was supplied for this phase.
Accordingly, **no live OSCAR result is claimed**. Automated results below use
GPTDoc's deterministic Mock/Test OSCAR adapter and synthetic records only.

## 1. Phase 3 audit findings

Phase 3 already had sound foundations: organization-scoped installations,
provider-owned OAuth connections, generic context-path-safe URL construction,
OAuth 1.0a signing, encrypted credentials and external references, a minimal
consultation link, explicit note finalization, and a deterministic test adapter.

The audit found these reliability gaps:

- no non-destructive connection test or explicit reauthorization state;
- no persisted/displayed capability matrix or configured clinic timezone;
- appointments exposed raw browser-supplied identifiers when starting a
  consultation;
- consultation creation could leave an orphan patient during a race;
- note synchronization created an idempotency record but did not atomically
  claim transmission;
- ambiguous live outcomes had no dedicated state to block blind resubmission;
- Superadmin monitoring did not show note-write success/failure counts;
- downstream OSCAR `401` could be confused with an expired GPTDoc session;
- common snake-case response variants were not normalized consistently.
- live integration setup and access were not behind a qualification gate.

The implementation was strengthened in place. Existing functioning recording,
transcription, note editing, history, billing, and focused V1 navigation were
not replaced.

## 2. OSCAR installation tested

No live installation was tested. The automated integration fixture used two
non-networked installations to prove isolation and base-path handling:

- Organization A: `https://emr-a.example.invalid/oscar`
- Organization B: `https://emr-b.example.invalid/kaiemr`

The `.invalid` hosts are deliberate and are never contacted by the test
adapter.

## 3. OSCAR version/vendor

Unknown. Live qualification must record the product name, vendor/fork, version,
enabled web-service module, reverse-proxy behavior, timezone, and granted REST
client permissions.

## 4. OAuth result

Test adapter: passed. OAuth state is short-lived, one-time, hashed, and bound to
the authenticated user and integration. Request/access token secrets are
encrypted server-side and never returned to the browser. Consumed request-token
secrets are destroyed and expired transactions are opportunistically deleted.
RFC 5849 signature/encoding examples pass automated tests.

Live OSCAR: implemented but not tested. Request-token, authorization, callback,
access-token, revocation behavior, and reverse-proxy behavior remain unverified.

## 5. Provider verification result

Test adapter: passed, including detection of an unexpected provider identity.
The connection is tied to GPTDoc user, OSCAR provider, integration, and active
organization membership.

Live OSCAR: `/providerService/provider/me` is implemented and common response
wrappers/field names are normalized, but the real response contract is not
verified.

## 6. Schedule result

Test adapter: passed. Valid calendar dates, `/oscar` and `/kaiemr` deployment
paths, configured IANA timezone, appointment source/status/reason, and provider
authorization are covered. The UI displays unzoned OSCAR wall-clock values in
the integration's clinic timezone and does not create local appointment copies.

Live OSCAR: `/schedule/day/{date}` is implemented. The response mapper now
handles the documented `patients` collection and appointment model, but actual
timezone semantics, status vocabulary, and the installed OSCAR Pro response
remain unverified until qualification.

## 7. Patient lookup result

Test adapter: exact-match, search-match, and no-match behavior pass. Starting
from an appointment resolves the demographic again on the server. Browser
patient labels are never trusted as clinical identity.

Live OSCAR: exact `/demographics/{id}` retrieval and OSCAR REST v1
`/demographics/quickSearch?query=...` are implemented. The latter normalizes the
documented `content` collection and is now exposed in the Schedule UI. Match
semantics and the actual OSCAR Pro response remain unverified until a designated
non-production installation is qualified.

## 8. Consultation association result

Test adapter: passed. A short-lived encrypted appointment-selection token binds
the user, provider connection, integration, appointment, and patient. The
server re-resolves the patient, creates the local minimal patient shell and
consultation link transactionally, serializes duplicate appointment starts with
an advisory transaction lock, and rejects cross-tenant or tampered tokens.
External patient and appointment references are AES-256-GCM encrypted with
keyed hashes for scoped equality/deduplication.

No OSCAR chart, medications, history, or RecordUX payload is copied. OSCAR
remains the source of truth.

## 9. Note write-back result

Test adapter: passed for a doctor-owned note attached to the same patient and
consultation. Drafts are refused; only an explicitly approved/signed note with
a content hash can be sent.

Live OSCAR: **not implemented and not tested**. The API intentionally returns
`live_schema_unverified` because neither `/notes/{demo}/save` nor
`/notes/{demo}/saveIssueNote` has a verified method, payload, encounter/provider
association, response, or duplicate-prevention contract for a target
installation. GPTDoc does not fabricate one.

## 10. Duplicate protection

The database has one synchronization row per note and an idempotency key derived
from the finalized content and consultation. A conditional database update
atomically claims `SENDING`; concurrent callers cannot both transmit. Confirmed
`SENT` retries return `duplicatePrevented=true` without another adapter call.
A finalized note changed after synchronization preparation is refused.

`UNKNOWN` is reserved for an ambiguous live outcome. It disables automatic and
doctor-initiated blind retry and asks the doctor to verify OSCAR first. A
clinician then records what they found through the reconciliation flow in
section 21. Actual cross-system idempotency remains dependent on the live note
API's supported reference/search behavior.

## 11. Error and retry handling

Errors are classified as authentication, authorization, not found, validation,
rate limited, network failure, timeout, OSCAR unavailable, malformed response,
provider mismatch, or an operation-specific category. A downstream OSCAR `401`
becomes a GPTDoc `409 requires reauthorization`, never a GPTDoc session `401`.
Authentication/authorization failures clear stored access tokens and show
**OSCAR connection needs attention** with an explicit reconnect action.
Transient timeout/unavailability degrades the installation without destroying a
valid provider authorization; a passing connection test restores it.

A send left in `SENDING` for more than two minutes becomes `UNKNOWN` rather
than being reclaimed for automatic resend. The doctor-facing retry remains
blocked until OSCAR is checked. A clinician resolves the row through the
operator flow in section 21; that flow records the decision and does not resend.

Live integration creation and all live access routes are blocked by default.
`OSCAR_LIVE_MODE_ENABLED` defaults to `false`; only clinic/vendor authorization
and reviewed designated-sandbox evidence can justify enabling it. Mock/Test
results are automated evidence about GPTDoc route and state behavior only, not
evidence that a clinic's OSCAR installation is compatible or qualified.

## 12. Superadmin improvements

Superadmin can view organization/integration status, mode, base path, configured
timezone, capability states, provider counts, reauthorization state, last
connection-test result, last success/failure, and successful/failed note-write
counts. Two further counts make an ambiguous write visible operationally:
`unresolvedUnknown` (writes still `UNKNOWN` and not yet resolved by a person)
and `oldestUnresolvedUnknownHours` (the age of the oldest such write, or `null`
when there is none). The connection test performs only provider identity
retrieval. It does not create appointments, patients, consultations, or notes.

The portal does not return credential ciphertext, OAuth tokens, patient charts,
transcripts, or note bodies.

## 13. Security and tenant-isolation results

The server, not the frontend, verifies a fresh database-backed `superadmin` role
for every `/admin/*` request. Tests reject no token, a modified/bad-signature
JWT, an ordinary doctor, self-suspension, and self-demotion. A body/URL parameter
cannot confer platform role.

Two-organization tests directly substitute integration IDs and appointment
tokens. They confirm that each doctor can list/use only their organization and
private provider authorization; cross-tenant schedule, consultation, and note
write attempts fail. Superadmin endpoints intentionally use administrative
database access only for operational metadata and do not expose clinical-data
routes.

## 14. Database migrations

`20260914030000_phase4_oscar_reliability.sql` is additive. It adds:

- provider connection state `requires_reauth`;
- integration IANA timezone and capability JSON;
- last connection-test timestamp/status/error category;
- note synchronization state `UNKNOWN` for ambiguous outcomes;
- constraints and comments for the new state model.

The migration was applied to the configured PostgreSQL database. Generated
frontend database types were refreshed. Existing Phase 3 migrations were not
rewritten.

`server/migrations/0105_oscar_sync_reconciliation.sql` adds the nullable
reconciliation columns described in section 21 (`reconciled_at`,
`reconciled_by`, `reconciliation_note`, `resolution`), a completeness constraint,
and a partial index over unresolved `UNKNOWN` rows. It is additive: no existing
synchronization row is rewritten, reinterpreted or deleted.

## 15. Audit logging

Structured OSCAR events cover connection start/completion/test/revocation,
provider and appointment retrieval, patient lookup, consultation start, note
send start/success/failure, reconciliation of an ambiguous write, and
reauthorization. Platform audit records selected administrative/connection
changes. Audit detail is recursively minimized and rejects keys associated with
credentials, tokens, patients, appointments, transcripts, notes, or clinical
content.

The audit determines provider actor, integration/organization, operation,
timestamp, outcome, and safe error category without storing a note or
transcript body. A reconciliation audit row records the resolution and never
the operator's prose, which lives only on the synchronization row.

## 16. Automated test results

The final command-by-command results belong in the handoff response. Core Phase
4 coverage includes URL/subpath security, OAuth signatures, response
normalization, appointment-token tampering/expiry, two-tenant ID manipulation,
OAuth persistence/reconnect/disconnect in Mock/Test mode, connection test,
timeout recovery, patient no-match, transactional consultation deduplication,
encrypted external references, draft refusal, cross-tenant note denial, atomic
concurrent send, confirmed-send replay, stale-send-to-`UNKNOWN` handling,
operator reconciliation of an ambiguous write (owner-scoped queue, required
operator note, audited resolution, retry still refused afterwards, and the
Superadmin outstanding counts), and the default-off live-mode gate. These are
automated Mock/Test or route-boundary results only; they do not prove
compatibility with any real OSCAR installation.

Live-installation results are not included in automated test counts.

## 17. Build, lint, and type-check results

The final handoff records the exact commands and results. Both frontend and
backend TypeScript checks must pass after this change, together with frontend
and server production builds and lint/debt checks.

## 18. Features dependent on future OSCAR verification

- the complete live OAuth/provider flow against the chosen installation;
- schedule provider filtering, pagination, timezone, and status semantics;
- live patient exact/search behavior against the selected OSCAR Pro version;
- the correct note endpoint, method, payload, note type, provider, encounter,
  success response, returned note ID, and cross-system idempotency behavior;
- remote OAuth revocation support;
- any justified minimal RecordUX context.

All appear as unverified/unsupported capability states rather than available
features. RecordUX, rich chart replication, OSCAR billing, and government claims
remain out of scope.

## 19. Known limitations

The connector is **not production-qualified for live clinical write-back**. No
live target has proven its contract. The response normalizer recognizes a small
set of documented/common envelopes but must be narrowed or extended from real,
redacted evidence. OAuth transaction cleanup is opportunistic; a scheduled
retention job may still be preferable. Sync/audit retention periods require an
operator-approved policy. The existing encounter-audio purge is scheduled and
honors physician retention settings, but production object-storage execution
must remain monitored.

Generated notes and transcripts remain GPTDoc clinical records under existing
product retention; this phase does not silently shorten or delete them. OSCAR
references needed for association/audit persist encrypted. No OSCAR clinical
context cache was added.

## 20. Recommended Phase 5 work

1. Obtain an authorized non-production OSCAR installation and complete the
   qualification checklist below with a designated test patient/provider.
2. Capture redacted real response envelopes and version/vendor metadata.
3. Implement live note write-back only from the confirmed target contract,
   behind installation capability flags.
4. Prove end-to-end duplicate behavior through a simulated lost response and
   direct OSCAR record inspection.
5. Formalize OAuth transaction, sync-event, and platform-audit retention.
6. Add a reviewed, operator-only first-Superadmin bootstrap procedure if still
   required; do not create a browser-accessible elevation path.

## 21. Operator reconciliation of ambiguous writes

**What `UNKNOWN` means.** A send was claimed — the row moved to `SENDING` — and
then no confirmed outcome was recorded: the process died, the connection dropped,
or the response never arrived. GPTDoc therefore cannot say whether the note is in
the OSCAR chart. It refuses to resend, because a second write could duplicate the
note. Before this change the refusal was permanent: nothing recorded that a person
had checked.

**Who may resolve it.** The clinician who owns the synchronization row, acting as
an active member of the integration's practice. A Superadmin sees the outstanding
counts (section 12) but cannot reconcile, and does not gain a path to another
account's chart. The same rule applies to the read endpoint, which returns only
that caller's unresolved rows.

**The four resolutions.**

| Resolution | Meaning |
|---|---|
| `sent` | Verified in OSCAR: the note is present exactly once. |
| `not_sent` | Verified in OSCAR: the note is not in the chart. |
| `duplicate` | An earlier attempt already filed it; nothing further is needed. |
| `abandoned` | A person decided to stop tracking this write. |

Every reconciliation requires a short operator note (1–500 characters) recording
what was checked, and records who resolved it and when.

**What reconciliation is not.** It never contacts OSCAR, never changes `status`,
never clears the idempotency key, never fabricates `sent_at` or an external note
reference, and never re-queues the row. A reconciled `not_sent` row therefore
remains `UNKNOWN`, and both the automatic and doctor-initiated retry paths still
refuse it. An explicit, audited re-queue action is deliberately out of scope for
this change; until it exists, a note a clinician wants filed after a `not_sent`
finding must be handled outside this flow.

**Surface.** `GET /oscar/syncs/unresolved` lists the caller's `UNKNOWN`,
unreconciled writes oldest first with patient/visit identifiers, attempt count,
last error category and timestamp — never a note body.
`POST /oscar/syncs/:id/reconcile` takes `{ "resolution": "...", "note": "..." }`
and writes one platform audit entry. The filing card uses the reconciliation endpoint for the selected note.

**Live mode stays off.** Reconciliation is bookkeeping about a decision a person
made. It does not qualify the connector: `OSCAR_LIVE_MODE_ENABLED` remains
`false`, the `live_schema_unverified` refusal is unchanged, and no reconciliation
path can produce a live write. Nothing in this section has been verified against
a live OSCAR installation.

## Mandatory live-installation checklist

Every row is currently **NOT RUN — no authorized live installation or
credentials supplied**. These cannot be replaced by mock results.

| # | Live validation step | Current result |
|---:|---|---|
| 1 | Obtain clinic/vendor authorization and identify a designated non-production target | Not run |
| 2 | Configure exact OSCAR base URL | Not run |
| 3 | Register GPTDoc REST client | Not run |
| 4 | Connect GPTDoc | Not run |
| 5 | Complete OAuth | Not run |
| 6 | Verify provider | Not run |
| 7 | Retrieve today's appointments | Not run |
| 8 | Select designated test appointment | Not run |
| 9 | Resolve designated test patient | Not run |
| 10 | Verify patient reference | Not run |
| 11 | Start GPTDoc consultation | Not run |
| 12 | Record test consultation | Not run |
| 13 | Transcribe | Not run |
| 14 | Generate AI note | Not run |
| 15 | Doctor review | Not run |
| 16 | Doctor finalization | Not run |
| 17 | Send finalized note to OSCAR | Not run; deliberately disabled |
| 18 | Verify successful response | Not run |
| 19 | Verify note in OSCAR | Not run |
| 20 | Record returned OSCAR note reference | Not run |
| 21 | Simulate OSCAR unavailable | Not run |
| 22 | Verify GPTDoc preserves finalized note | Not run |
| 23 | Retry after recovery | Not run |
| 24 | Verify no duplicate OSCAR note | Not run |
| 25 | Disconnect/revoke OAuth | Not run |
| 26 | Verify invalid connection detection | Not run |
| 27 | Reauthorize | Not run |

The endpoint model used for implementation is described by the official
[OSCAR web-services manual](https://oscarmanual.org/15/developers/web-services/).
OAuth signing follows [RFC 5849](https://www.rfc-editor.org/rfc/rfc5849).

### Filing and reconciliation in the app

In an isolated non-production environment set `OSCAR_TEST_MODE_ENABLED=true`, keep `OSCAR_LIVE_MODE_ENABLED=false`, and configure the test encryption key and an authorized test-adapter installation. Build or start the frontend with `VITE_OSCAR_TEST_MODE_ENABLED=true`. These settings mount the mock connector under the standard API middleware and enable its browser routes. Open **Profile Settings → OSCAR filing**. Connect the designated test provider, select the appointment date and open the designated appointment. Check the local patient identity and appointment time. Sign the note in that chart, reopen the appointment, select the signed note and link it. The filing card displays the adapter mode and synchronization status. For a sent or uncertain test filing, choose **Inspect mock destination chart**. The test adapter records the receipt before acknowledging the send. The lookup matches the appointment, patient reference, note and content fingerprint against the destination ledger. Historical acknowledgements without a matching receipt display an empty result. After inspecting the destination, record the outcome and verification details. Recording an outcome performs no transmission. A real installation still requires the vendor-specific schema and the live-installation checks above.

A local Chromium run against an isolated PostgreSQL database exercised the test-mode callback, opened a synthetic appointment, selected a signed note for that patient, and filed through the mock adapter. A separate database query matched the note to the consultation and patient and found one send attempt. A second browser run started from a simulated unknown outcome, saved the operator’s chart check, and verified that the attempt count stayed at one. On December 5, 2026, Chromium also filed a new signed synthetic note, inspected the independent mock destination receipt and saved the clinician’s chart check. PostgreSQL confirmed a matching receipt and one send attempt. Database tests cover membership isolation and a historical acknowledgement without a receipt. Receipt and destination-chart verification on a vendor installation still require a designated test instance.
