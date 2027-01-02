# Clinic operations and partner setup

See [clinic reviews and weekly recovery](clinic-reviews.md) for scope sharing, the Ontario weekly report, HYPE rehearsal and deployment checks.

See [Ontario visit billing](ohip-workflow.md) for local fee-for-service preparation, test batches, payment worksheets and corrections.

Run the API migrations through `0151_clinic_delivery.sql` before updating the API. See [clinic delivery and verification](clinic-delivery.md) for rollout, clinical review and financial reporting. End of Day includes the clinical inbox. The patient chart includes recent clinical events, lab comparisons, renewal review, links to existing followed research questions and optional schedule import. A research link stays in the local database. Use de-identified research questions. Linking a chart does not send its contents to a literature service.

Ontario clinicians can review visits, document a reason to skip a claim, or record uninsured services and partial payments. The API checks the active Ontario practice and clinical role on each operation. IP location alone never authorizes billing. The date filter is a search range. Verify filing deadlines with the applicable program. A local draft still needs follow-up. An exported request is not evidence that a claim was submitted.

## Register a channel

No channel, identity provider, billing endpoint or fee checklist is preapproved. Set `CLINIC_PARTNERS_FILE` to the absolute path of a read-only, operator-controlled JSON file **outside the web root and source tree**. Restrict file permissions to the API service. Start with a synthetic environment and a single entry. For example, this enables registration attribution only.

```json
[
  {
    "code": "demo-clinic",
    "name": "Fictional Clinic Systems",
    "managers": ["00000000-0000-4000-8000-000000000001"],
    "basisPoints": 1000
  }
]
```

Open `/auth?mode=signup&partner=demo-clinic` to check the banner, commission disclosure and link to the fictional practice visit. A new email registration stores the attribution and its basis-point rate once. Existing users and partner managers cannot be attributed through this flow. Duplicate Stripe invoice IDs do not earn twice. Only verified paid software subscription events with a single identifiable subscriber qualify. This includes clinic and staff seat subscriptions. Managers see aggregate registrations and gross amounts by month and currency in Subscription. Settle refunds, taxes and payouts separately. No portion of patient billing goes into this report.

An optional `oidc` object contains `issuer`, `authorize`, `token` and `keys` (fixed HTTPS URLs), `clientId`, `secretEnv` (a server variable starting with `PARTNER_`) and `identities` (an array of `{ "subject": "issuer-specific-subject", "userId": "verified-local-user-uuid" }`). Register `<API_URL>/auth/partner/callback` for authorization-code flow with S256 PKCE and client-secret POST. Set `API_URL` and `APP_URL` to the canonical service origins. Provision only verified, active accounts. Check that a missing subject, incorrect issuer or stale nonce fails and that an enrolled second factor is still required.

## Connect a billing service

Add `clinics` to the channel only after privacy review and written technical approval. Each practice may appear once. Each entry requires these fields.

- `practiceId` identifies the Ontario practice. `approval` records the approval reference. `account` is its billing identifier.
- `issuerKey` is the partner's Ed25519 **public** key as PEM SPKI. For direct exchange, add `endpoint` (fixed HTTPS URL) and `tokenEnv` (the name of a server secret starting with `PARTNER_`). Omit these two to use manual request download and signed receipt import.
- For an approved direct exchange, `statusEndpoint` can point to a separate HTTPS path at the same origin as `endpoint`. Confirm the [status and pilot reporting contract](clinic-revenue-review.md#partner-exchange) before enabling it.
- Optional `billingStaff` lists existing office staff UUIDs allowed to see billing status on the desk. An active seat and access to the selected clinician are also required.
- `rules` contains non-overlapping date windows. Each has inclusive ISO dates `from` and `through`, a verified `source`, an `initial` window with `unit` of `days` or `months` and positive integer `value`, optional `resubmitDays`, a `rejections` map from codes to approved instructions and `codes` entries with `code` and a `requirements` array of documentation prompts. Use current reviewed rules for each program. Empty rules block claim preparation. The physician enters the fee, code, units, diagnosis and applicable referring number. The app checks literal supporting passages for each prompt. It cannot establish entitlement, calculate a capitation payment or adjudicate a claim.

The default integration accepts one service line per reviewed claim. For the optional multi-service format see [the proposed HYPE Systems pilot](hype-pilot.md). Export and POST use the same JSON object with `requestId`, `requestHash` and `packet`. Keep the original hash unmodified. Direct POST uses a bearer credential and `Idempotency-Key` equal to the request ID. Implement a retry as a lookup of that same request, including after a timeout. Never create a second submission for the same key. Return JSON containing `signed`, a compact EdDSA JWT. For manual import paste the JWT alone.

For the default protocol, sign `iss` (channel code), `aud` (`gptdoc-visit-v1`), `iat`, `exp`, the exact `requestId` and `requestHash`, a positive increasing `revision`, `reference` and `stage`. Use `eligible` or `ineligible` for card checks. Use `received`, `submitted`, `rejected`, `paid` or `adjusted` for claims. Include cumulative `paidCents` on payment or adjustment. A rejection requires `reason` and ISO `rejectedOn`, with optional `rejectionCode`. A correction uses a new ID linked to the rejected one. Test the entire cycle with synthetic patients before any live exchange.

## Schedule and reception

For a clinical connection in `FHIR_CONNECTIONS_FILE`, set `identifierSystem` and `schedulePractitioners` mapping each local clinician UUID to the bare R4 Practitioner ID. The connection must support Patient read and Appointment search. Check external ID, date of birth and name before reviewing the booked appointment. Import refetches the source and applies the existing duplicate and conflict checks.

Reception uses the approved `CLINIC_DIAL_*` account, number, practice and public origin. Set `CLINIC_RECEPTION_ENABLED=true` and configure the carrier to POST signed form events to `/telephony/reception`. Provide clinic-approved public hours or directions in `CLINIC_RECEPTION_INFORMATION`. The optional `CLINIC_RECEPTION_SPEECH=true` enables carrier speech recognition and requires separate authorization for processing caller speech. Keypad input is sufficient. For booking, change, cancellation and callback requests, the caller hears the category and must press 1 to confirm. The carrier must preserve the exact `?confirm=` query string on the signed POST. Ambiguity, low speech confidence and a request for staff route to the front desk. The desk receives a phone number and request category. Staff verify identity and make any appointment change. Closing the request only clears the callback. No medical triage or automatic appointment change is performed.
For an available cancellation, **Hold for the longest waiting match** picks the earliest eligible opt-in under the same schedule lock as booking. A staff member calls the patient. A refusal or no answer excludes that person from subsequent offers for the same slot. Check the active hold and confirm acceptance before booking.

## Manager follow-up

Use **Partner referrals and statements** with an authorized manager account. Leads carry only a business reference (`L-` followed by 4–16 uppercase letters or digits), stage and next contact date. Keep contact details in the approved business system. Won and lost leads have no scheduled follow-up. A lead never creates a subscription, partner attribution, account or clinical permission.

Use **Reconcile commissions** for completed UTC months with recorded invoice earnings. Choose the month and currency, enter a new statement reference (`S-` with the same format), cumulative deductions and amount actually received in integer cents. The difference is receipts minus expected net commission. The server rechecks gross commission and invoice count. A concurrent edit rejects the stale review. Review changed totals with a fresh statement reference. No funds move.

For an initial demonstration, try the [offline audit](historical-billing-audit.md). Keep partner demonstrations synthetic until the clinic and vendor approve the proposed exchange.

## Recovery pilot

In **End of Day → Visit billing and reconciliation**, set the service dates and review visits. Narrow the period whenever the board reports a partial list. The existing 500-row limit applies separately to visits and scheduled bookings.

- Review missing decisions, unfinished documentation, amended notes, conflicts, unresolved claims and discrepancies. The most recent matched report shows the submitted and paid totals for its matching lines only. The Ontario remittance reader still expects synthetic fixtures. Obtain a representative, authorized vendor format before relying on it for live remittances.
- **Overdue or due in 14 days** uses the effective clinic rule for the service date. A signed rejection with a rejection date and a configured resubmission window supplies the correction deadline. Check the payer’s rules before filing. Code and diagnosis selection, exact supporting passages and release remain clinician decisions.
- Use **Track recovery** for a signed visit. Assign it to yourself or an authorized, covered billing staff member with a shared schedule. Reception can acknowledge the review. Reassignment preserves its original balance. A later payment revision can reduce the recovered amount.
- The recovered total is the positive difference between the current signed cumulative claim payment, capped at the requested amount, and the balance paid at first review. This excludes shadow claims, invoices and locally imported report amounts. The figure measures receipts following review. It cannot establish that the review caused payment.
- Use **Check tomorrow’s appointments** to review scheduled and confirmed appointments in Toronto time, 20 at a time. Select the visits and explicitly approve disclosure. An approved direct connection is required to transmit. Reload after an interrupted response to reuse the prepared request identifier. Reception sees incomplete, unchecked, pending and ineligible appointments for a shared schedule. A current consent restriction removes the chart from the desk queue.

## Commercial reporting

Authorized managers use **Subscription → Partner referrals and statements**. Only explicitly configured clinics appear in onboarding. Stage changes require the current version and have no effect on clinical access or subscription entitlements. Paid renewals use Stripe’s verified `subscription_cycle` billing reason. Historical invoices without that reason recorded remain unclassified. Upcoming renewals count active attributed subscriptions whose current period ends within 30 days, excluding scheduled cancellations. Keep currencies separate.

The clinic can demonstrate the value of a joint pilot using its local aggregate report. The commercial portal receives no clinical payment totals, clinician activity or patient details. Sharing a clinic report outside the application requires a separate decision by the clinic.

## Optional automated reminder calls

For an approved Canadian clinic, configure the reception account above and set `CLINIC_AUTOMATED_REMINDERS=true` separately. It defaults to false. Allow signed carrier form posts to `/telephony/reminder/:id` on the configured HTTPS public origin. Confirm the clinic time zone. The voice prompt is in English. Review the script, phone number processing, calling hours, consent procedure and opt-out handling with the clinic before activation. The script mentions an appointment and the caller ID may identify the clinic.

1. A covered staff member opens **Phone requests and billing follow-up**, chooses a clinician who shares their schedule and loads recent items. The reminder list considers the first 50 upcoming phone-preferred bookings 1–48 hours away. Only active charts with a birth date and usable number qualify. A current directive or suppressed phone number blocks the call.
2. Check the appointment, phone number, recipient's local hours, language and explicit consent for an automated call. Select **Review reminder** and confirm. The server rechecks access, clinic hours (09:00 to before 18:00), contact and booking details. It reserves the appointment before contacting the carrier. Each booking can initiate one call. A changed booking requires staff review. No background jobs dial patients.
3. The carrier receives the destination number, clinic caller ID, neutral script and an opaque callback URL. The request disables recording. The script gives no name, time, clinical details or medical advice. Pressing 1 records acknowledgement, 2 adds a callback request and 3 suppresses further automated reminders to the number at this practice. A keypress never confirms, cancels or reschedules a visit.
4. Refresh the desk list to see responses. A carrier request is not proof of delivery. Review an uncertain result with the carrier, without retrying the call. Verify identity before discussing a booking. This feature is separate from the simulated appointment-reminder route.

For other clinical review features see [consultation, research and clinic review](clinical-intelligence.md).
