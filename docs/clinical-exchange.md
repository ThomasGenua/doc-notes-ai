# Regional access and clinical integrations

The public homepage and pricing page support Canada, the United States, the United Kingdom and an international view. Manual selection takes precedence over the trusted edge country, then the device time zone and locale. The choice also suggests a signup country for the clinician to confirm. Configure `SIGN_IN_COUNTRY_HEADER` only at an ingress that replaces the incoming header and prevents direct access to the origin. Configure CAD, USD and GBP on the recurring Stripe Price or its currency options. A US or UK visitor sees unavailable pricing when that currency has no quote. International visitors see the base CAD offer. Checkout uses the selected clinic’s country or the individual’s practice/profile country. The marketing selector never changes the billing or chart jurisdiction.

## Publisher collections

In Research, **Search licensed journals** compares passages for up to four literature queries. Each hit links the citation, revision, full article and publisher. The library reads only grants covering an active clinical membership on the clinic calendar day. A grant’s operator import is a complete replacement of its article list. Omitting an article removes it.

Apply migrations with `npm --prefix server run migrate`. The following operator commands use `DATABASE_ADMIN_URL`. Keep agreements, credentials and source manifests outside the repository. The production API image includes the same tools at `dist/ops/scripts/clinical-exchange.js` and `dist/ops/scripts/qualify-fhir.js`. Run them with `node` and the corresponding manifest path.

```sh
npm --prefix server run clinical:exchange -- /protected/collection.json
```

```json
{
  "action": "publisher-import",
  "id": "11111111-1111-4111-8111-111111111111",
  "practiceId": "22222222-2222-4222-8222-222222222222",
  "previousRevision": 0,
  "publisher": "Example publisher",
  "reference": "agreement-reference",
  "startsOn": "2026-01-01",
  "endsOn": "2026-12-31",
  "articles": [{"title":"Example title","citation":"Example journal, volume and pages","url":"https://example.org/article","version":"1","body":"Contract-supplied article text."}]
}
```

A new grant starts at revision 1. Pass the current revision to replace or revoke it. For revocation use `{"action":"publisher-revoke","id":"<grant UUID>","previousRevision":1}`. A reading licence allows local search and display. If the agreement also permits a named model processor to receive passages, set the optional `processorEndpoint` to that exact HTTPS `AI_GATEWAY_URL`. **Compare licensed findings** uses the clinic’s enabled research-brief policy, asks for confirmation and verifies each quotation. An absent or different processor endpoint keeps the article in the local reading workflow.

## Accredited learning

A practice owner records the program’s written approval and dates in Research → Personal learning journal → Partner review. The operator registers the partner’s independently verified Ed25519 public key for that decision with a `register-issuer` manifest containing `decisionId`, `issuer`, `creditSystem` and `publicKey` in SPKI PEM format. Optional `submissionUrl` and `tokenEnv` name the partner’s HTTPS submission endpoint and a server environment variable beginning with `CME_TOKEN_`. Registering a new decision supports key rotation while retaining old verification keys.

For a saved, eligible learning activity, open **Accredited credit claim** and check the credit record. Prepare and download the claim packet or submit it directly when the partner supports submission. Direct submission posts the JSON packet with the claim UUID in `Idempotency-Key`. A successful delivery acknowledges receipt of the request. The claim remains requested until the accreditor signs a decision.

The partner signs a compact JWS with protected header `{"alg":"EdDSA","typ":"JWT"}`. The issuer echoes the immutable claim ID, credit system and packet hash as supplied. Example payload fields are shown below.

```json
{"aud":"gptdoc-learning-claim-v1","iss":"registered issuer","claimId":"<claim UUID>","packetHash":"<packet hash>","certificate":"partner certificate reference","state":"issued","revision":1,"credits":0.5,"creditSystem":"registered credit designation","issuedOn":"2026-12-10"}
```

Send `{"signedReceipt":"<compact JWS>"}` to `POST /partners/cme/receipts` or let the clinician import it in the journal. The callback verifies the signature before applying the update. A signed higher revision with the same reference and `state: revoked` withdraws the award. Reload the claim to see its current state or download the signed certificate. An issuer can include an HTTPS `certificateUrl` in the signed decision to give the clinician its original certificate or PDF. The journal shows that link and the issue date while the award is issued. Credits and their designation come from the partner.

## Community templates

From the note template editor, open **Community note templates**. Search the published catalog, preview the published sections and adopt a private, editable copy. Sharing requires selecting a personal template and confirming rights and absence of patient information. The default submission includes the title, headings, specialty and intended region. To share the section instructions as well, select the option, review the exact wording and confirm. A change to the source instructions requires a new review. No visit or patient record is included.

Operators can inspect pending submissions with `npm --prefix server run clinical:exchange -- pending`. After reviewing the headings and any submitted instructions, apply a `moderate-template` manifest with `id`, `decision` set to `published` or `declined`, and `reviewReference`. Publishing a revision retires its older published version. An author can withdraw a submission under **My submissions**. Clinicians retain their adopted copies.

## FHIR R4 filing

Set `FHIR_CONNECTIONS_FILE` to a protected JSON file containing clinic-scoped connection records. Set the bearer token separately in the API environment. Configure each clinic’s authorized product, country and FHIR R4 base URL. The EMR must support patient and encounter read, identifier search and conditional create for DocumentReference. Use a distinct sandbox connection for qualification.

```json
[{"mode":"sandbox","practiceId":"22222222-2222-4222-8222-222222222222","country":"US","name":"Example EHR sandbox","baseUrl":"https://example.org/fhir","tokenEnv":"FHIR_TOKEN_EXAMPLE","approvalReference":"sandbox agreement","identifierSystem":"https://example.org/patient-identifiers"}]
```

Run `npm --prefix server run qualify:fhir -- /protected/synthetic-fixture.json` against a provisioned synthetic patient and encounter. The fixture contains `practiceId`, `country`, stable `runId` UUID, `patientRef`, `encounterRef`, `first`, `last`, `dob`, local encounter `day`, IANA `timeZone`, local chart `external` identifier or null, and ISO `signedAt`. The command creates one synthetic DocumentReference and verifies repeat filing resolves to that same remote document.

Use `mode: clinical` for a clinic-authorized live connection. Under a signed note, open **File through a clinic FHIR connection**, verify the matched chart, encounter and document including addenda, then confirm. If the optional identifier system is configured, the local chart’s external reference must match it. A receipt requires a matching read-back of the remote patient, encounter, filing identifier and attachment bytes. After an interrupted write, reconcile the previous reservation. If the EMR received no copy and addenda were recorded meanwhile, previewing the same chart and encounter recovers the exact previously approved text. Confirm that copy first, then preview and file the amendment. An amendment links its predecessor using FHIR `relatesTo`. Vendor sandbox acceptance, real clinical endpoint credentials and release approval are specific to each installation.

Checking the connection also compares each verified receipt with the current
signed source, including all saved addenda and the chart identity. Earlier copies
remain visible as historical receipts, not confirmation of the current copy.
Filing or reconciling refreshes this comparison; a failed or disabled connection
check clears the previous displayed status. This is a local source comparison
against a previously verified receipt, not a new remote read-back. A new
preview and filing still recheck the destination and source. The separate manual
handoff ledger continues to require the clinician's explicit confirmation.

## Native visit recorder

From `mobile/`, run `npm ci`. Set `EXPO_PUBLIC_CLINIC_ORIGIN` to the exact HTTPS origin of the clinic web deployment with the mobile transfer route. Run `npm run ios` using Xcode or `npm run android` with an Android SDK. The project uses Expo native prebuild. `npm run check` type-checks it and `npm run bundle` produces both platform JavaScript bundles. Configure the web deployment’s optional `VITE_RECORDER_IOS_URL` and `VITE_RECORDER_ANDROID_URL` for clinic-managed distribution links.

A clinician can start offline using device unlock and patient consent. iOS uses the audio background mode. Android uses a microphone foreground service. The native recorder writes to the private OS recording cache during capture. Once stopped, it seals the recording with AES-GCM and stores the per-visit key using SecureStore. After interruption the recorder attempts to seal an existing audio file on unlock. Device termination before the OS finalizes the audio can leave an unplayable recording. A visit supports up to one hour of mono audio.

Choose **Send to desktop review**, sign into the configured clinic, verify the patient and consent, then transfer. The server binds the recording to that clinician and patient. Retries verify the same ordered segments and the phone retains its copy until the clinician deletes it. A complete transfer appears in the desktop scribe’s unfinished recordings. Use a signed build on each supported physical device to qualify screen lock, interruptions, recording duration and recovery before clinical rollout.
## Epic R4 and OSCAR bridge qualification

An operator can select an optional installation profile on an existing FHIR R4 connection. The profiles eligible for clinical qualification are `{"product":"epic-r4"}` and `{"product":"oscar-bridge-r4","integrationId":"<OSCAR installation UUID>"}`. Both require `identifierSystem` and a `schedulePractitioners` map from GPTDoc clinician UUID to FHIR Practitioner ID. Add `qualificationReference` on the clinical connection only after installation acceptance. It records the operator’s qualification evidence. The reference alone cannot verify a vendor contract.

1. Prepare a sandbox-only manifest as described above. Supply `clinicianId`, `appointmentRef` and the nonempty `external` chart identifier. Provide a booked appointment with the expected patient, practitioner and visit date, a matching encounter and at least one synthetic condition, allergy or medication request. The server must advertise Patient and Encounter reads, searches for Appointment, Condition, AllergyIntolerance and MedicationRequest, plus the existing conditional DocumentReference contract.
2. For an OSCAR installation, add `oscar` with `appointment` and `provider` strings naming the synthetic native booking and provider. Use the OSCAR demographic number as the external identifier. Supply credentials through `OSCAR_SANDBOX_URL`, `OSCAR_SANDBOX_CONSUMER_KEY`, `OSCAR_SANDBOX_CONSUMER_SECRET`, `OSCAR_SANDBOX_TOKEN` and `OSCAR_SANDBOX_TOKEN_SECRET`. The command reads the native provider, schedule and demographic and uses the approved FHIR bridge for document filing.
3. From `server`, run `npm run qualify:fhir -- /secure/path/to/synthetic-manifest.json`. This writes a synthetic note in the configured sandbox. Verify the appointment and chart reads, matching document receipt and replay. Independently confirm the destination chart and content. Keep the evidence in the clinic’s change record. Do not place credentials or patient data in version control.
4. In **Chart trends, research alerts and EMR schedule**, enter the EMR patient ID and link the external chart number after comparing the local identity. A different stored identifier blocks replacement. Review external entries and select a booking for import. Before filing, verify the signed copy, destination and encounter in the FHIR filing panel. An unconfirmed response requires reconciliation using the same reservation.
5. Live OSCAR bridge use also requires the existing live-mode switch, REST adapter profile, active provider connection and matching linked consultation. The native OSCAR REST note writer remains disabled. Sites without a qualified R4 bridge or conditional document support must keep using their approved manual filing workflow. A product label does not guarantee these capabilities.

External entries are read on demand. They stay out of the local problem list, prescriptions, allergy list and AI prompts. The first 25 entries per resource type are displayed. Review partial results, status and verification in the source system.

## Canadian R4 sandbox profiles

The qualification runner also accepts a clinic-approved R4 bridge for TELUS PS Suite (`ps-suite-bridge-r4`), Accuro (`accuro-bridge-r4`) or TELUS Med Access (`med-access-bridge-r4`). These profiles require a Canadian sandbox. Application filing rejects them even when a qualification reference is supplied. The bridge operator must provide the R4 server, approval and test credentials. No proprietary endpoints are bundled.

Set `country` to `CA` and `mode` to `sandbox` on the connection described above. Use a single sandbox per practice, configure the identifier system and practitioner mapping, and include the following object as `profile`. Enter the same object as `bridge` in the synthetic fixture. Replace the example version with the approved installation version. Hosting accepts `hosted` or `on-premises`.

```json
{
  "product": "ps-suite-bridge-r4",
  "vendorVersion": "synthetic-1",
  "hosting": "hosted"
}
```

Run `npm run qualify:fhir -- /secure/path/to/synthetic-manifest.json` from `server`. The runner compares the product, version and hosting before network access. It verifies the appointment, practitioner, patient, encounter and coded chart, then files a synthetic note twice with one run ID and checks the same receipt and content. Retain the resulting report with the clinic's test records. A matching receipt only establishes the tested behaviour on that installation.

**Check live EMR readiness** shows whether a matching sandbox manifest and token are configured and whether the signed-in clinician has a mapping. It never exposes the token, origin or approval document. It performs no test filing.
