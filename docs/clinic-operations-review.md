# Clinic operations review

Apply migrations through `server/migrations/0153_delivery_reviews.sql` before deploying the API and web client. Keep the existing scheduler enabled for approved questionnaires and short-notice offers. Use synthetic patients for qualification. No deployment, billing-service connection, consent or vendor authorization is implied by installing this migration.

## Ontario billing

Open **End of Day** and load the billing board for an Ontario practice.

- In **Bank deposits across all dates**, open **Match bank deposits**. Import a local CSV with the exact header below. Use a unique, anonymous reference, an ISO date and signed decimal CAD without thousands separators. Remove account details and unrelated transactions before importing. The browser keeps the unposted rows in memory until the panel closes. It does not upload the file.
- Use the five filters to check the net amount and count of the rows still loaded. Previously recorded rows have the same reference (ignoring case), date and amount. A reference conflict displays the existing date and amount. Verify it against the original posting and statement. Reversed deposits release their references. The check includes the latest 10,000 active postings for the clinician and practice, independently of the current history page. If either the active index or unmatched report list is incomplete, automatic suggestions are withheld.
- For a manual match, choose **Use bank row**. Verify the imported date, reference and amount in cents, then select the reports yourself. The amount can be negative for a clawback. Adjust the selection and document any difference before confirmation. No bank data is posted just by importing, filtering or selecting a row. After posting, the remaining rows stay available until **Clear statement**, closing the deposit panel or a change of clinic or clinician.
- Review the proposed match and confirm it against the original statement. A deposit must be on or after its reports and within 30 days of each report. Suggestions cover exact one- and two-report totals. Reused reports, multiple possibilities or a truncated report list require manual reconciliation. The oldest 500 unmatched reports are visible. Reports at least 14 days old without any plausible match appear separately. Absence from this file cannot establish nonpayment.
- Posting still rechecks report versions, rejects duplicate deposit references and requires a reason for any variance. Later advice revisions contribute the change only. Reversal leaves an audit trail.
- **Recovery estimates and fee changes** uses the latest advice per submitted attempt and the next adjudicated single-line correction. The same clinician, practice, service and coded rejection must have at least five comparable corrections over the last 365 days. Each payment fraction is capped at one. The estimated cents equal the current fee times the average fraction. This is conditional on resubmission and adjudication. An observed field change is a review prompt, without evidence of causation. No code or payment changes automatically.
- Import an approved fee book in the ledger. The preview compares windows, rules, unit prices and historical fee exposure. The board highlights open local claims on older versions against the service date. Confirm variable fees and uncovered dates against the current schedule. The clinic supplies the schedule. There is no automatic ministry feed.

```csv
date,reference,amount
2026-05-15,DEMO-01,120.25
2026-05-16,DEMO-02,-10.00
```

### FHO

Under the month’s **Other payment programs**, open **FHO roster reconciliation**. Use the same month for both local files. Each file accepts up to 2,000 rows and 500,000 bytes. Use random tokens for roster members. Never enter names, health numbers or chart identifiers. Match the expected roster to the statement by token. The difference column compares gross capitation. Net equals paid capitation minus outside use plus incentives. Missing and extra tokens appear even at zero dollars. Confirm eligibility, preventive incentives, payments and deductions with the program statement before recording the monthly amounts.

```csv
expected,token
100.00,DEMO-A
90.00,DEMO-B
```

```csv
paid,token,outside,incentive
100.00,DEMO-A,12.00,5.00
```

### Uninsured work

Download a draft estimate from the invoice form before issuing an invoice. Review outstanding invoices for the loaded visits. Record only payments the clinic has verified. Download the current receipt, which lists cumulative payments and the remaining balance.

A clinic can pre-provision a hosted Stripe payment link per invoice via the server environment variable `CLINIC_CHECKOUT_LINKS`. Use a JSON object keyed by the current practice UUID and invoice UUID. Each value contains `revision`, `cents` and `url`. The server attaches the link only to an outstanding invoice with that exact revision and balance. Only the `https://buy.stripe.com/` host and a single opaque path segment are accepted. Provision a one-use, fixed-amount link in CAD, with no clinical metadata. Deactivate previously issued links at Stripe before changing balances. The app does not create or revoke provider links or infer settlement from a click.

## Clinical review

- **End of Day → Clinical inbox and follow-up** prioritizes source-flagged labs and high-priority patient messages, followed by refill requests, filed faxes and reports for review. A held fax opens the existing intake editor. Confirm patient identity before filing. The list is capped by source. Optional AI review remains behind the existing consent, subscription, gateway and source-excerpt checks. Priority is a sorting aid. Review all source queues.
- From a patient’s **Longitudinal review and linked evidence**, compare one, three or five years of signed visits, prescriptions with the same medication name and lab results with matching units. Open each source to verify changes. Changes in documentation alone do not establish a change in health or adherence.
- On a signed visit choose **Schedule questionnaire**. Review portal recipients, the exact questions and English safety footer. Set a send delay and response deadline, each from 1 to 30 days. Confirm consent and wording. There is one plan per signed visit. Staff may cancel before dispatch. The scheduler checks every 15 minutes. It rechecks the active clinician, access, chart, amendments, directives and active portal accounts, and blocks plans delayed by more than 24 hours. It posts the approved text inside the portal. Existing notification settings govern generic email nudges.
- Review every response in the portal. The clinical inbox shows the latest reply, reply count and deadline. The safety inbox highlights blocked plans, missing replies after the deadline, high or urgent message priority and selected words such as “worse” or “severe”. English word matching can miss concerns and can flag negated text. The service is unsuitable for emergency triage. Marking a questionnaire reviewed leaves the conversation and any clinical actions open.
- In **Compare selected studies**, record the same action label for the Canadian, US and international sources. Enter each source's direction, applicable population, limitations and reported certainty with exact unique abstract excerpts. Different clinician-entered directions for the same action are flagged for review. Check the full guideline, jurisdiction, date and exclusions before clinical use.
- **Documentation preferences** compares original and edited wording locally against an allowlist of English and French terms. Only an explicitly approved pair becomes a personal dictionary hint for subsequent drafts. Review or disable terms in Settings. An approval never rewrites a note.
- **My workload and referral times** shows destination requirements from linked active contacts, verification dates, missing reports and historical return times. Confirm current requirements directly when a contact is missing or outdated.

## Reception and delivery

Follow [clinic delivery setup](clinic-delivery.md) for the Canadian carrier and signed inbound messages. Automated opening offers require an additional verified SMS opt-in during short-notice enrolment. Verify the displayed number ending. A saved phone-call preference alone does not authorize automated texts.

1. Open a cancelled visit, review the matching waitlist and confirm the sequence. It is limited to those enrolled entries. New matches need a new approval.
2. Every five minutes the worker checks staff access, the unchanged slot, consent, availability, phone, calling hours and overlapping visits. It uses a single ten-minute hold and the existing generic English SMS challenge.
3. A decline, opt-out or unanswered expiry can advance the sequence. Interest or callback requests stop it for staff. Failed and uncertain attempts require review. Check the current hold and speak to the patient before confirming a replacement. Pausing stops future offers. It cannot recall an already reserved message.

Twilio receives the application's `/telephony/text-status` URL with each send. It must be reachable at the configured public HTTPS origin. For Resend, provision `/notifications/resend` and set `CLINIC_RESEND_WEBHOOK_SECRET` to that webhook’s signing secret. Subscribe to delivery, delay, bounce, suppression and failure events. The API validates signatures, enforces a five-minute window for Resend, matches known provider IDs and ignores duplicate outcomes. No webhook bodies are retained. An accepted or unverified attempt needs provider verification. Delivery does not prove a patient read a message.

### Failed contacts

The chart owner can open **End of Day → Clinical inbox and follow-up → Email and SMS delivery**. Select **Last 30 days**, **Needs follow-up** or **Reviewed**. Each page shows up to 25 attempts. Pending and overdue counts include older failures. **Clinical safety inbox → Delivery follow-up** also opens the exact attempt. A failure is due on the day it was recorded in the clinic time zone. Suppressed messages, unverified attempts and delivery delays do not create automatic follow-up items.

1. Open the chart. Confirm the patient, consent and current contact preferences before contacting anyone. A failed send can be ambiguous. Check with the provider before repeating any contact.
2. In **Review delivery**, choose **Plan another attempt** and a date from today through 30 days ahead, **Patient reached**, or **No further contact needed**. Confirm and save. A retry stays in the queue and becomes overdue after its due date. Saving only records a decision. It sends nothing, leaves opt-outs intact and does not complete clinical tasks.
3. Find a completed item under **Reviewed** to reopen it. The latest five decisions and total count appear with the attempt. Each decision creates an audit entry. A later bounce superseding a reviewed failure reopens the item. Refresh after an access, outcome or review change. Archived and restricted charts are omitted.

## Clinic ownership and partners

**Location capacity · 90 days** compares active staff and eligible clinician calendars across owned practices. Huddle and Ontario financial sharing use separate consents bound to current membership and the clinician's preferred location. The current clinician can see their own totals. Appointment gaps of 15–90 minutes and cancellations recurring on three distinct days at the same weekday and hour are highlighted. Check breaks, visit types and staffing. Late completion uses recorded closure 10–120 minutes after the scheduled end and can reflect delayed charting.

For HYPE Systems, use [the offline pilot](hype-pilot.md) and [the agreed clinic configuration](clinic-partners.md). The configured channel name appears in **Subscription → Partner referrals and statements**. Managers can follow referral links, lead follow-ups, onboarding stages, settlement and subscription metrics. Onboarding stage never grants chart access.

- Only enable `reportsApproved` on an explicitly authorized clinic entry. The manager then sees monthly aggregate counts and a numeric CSV for the last 12 service months. A month requires five current adjudicated or acknowledged claims. Reports are restricted by partner, clinic and billing account. A corrected claim replaces its predecessor. Incremental payment is capped at the corrected fee less the preceding rejected balance. This is association with a correction. Verify deposits separately and keep these figures separate from subscription commissions.
- Authorized clinical users can select up to ten existing requests to check signed updates. Each check runs sequentially with the original account, request and revision checks. A failed check stops the batch. Refresh the board before retrying. Open a rejection in the original visit to review corrections. Nothing automatically resubmits claims, releases a chart or books an appointment.
- Live HYPE connectivity still requires technical approval, the supported protocol, signed test receipts, endpoint configuration and clinic authorization. Do not use production data for a demo.
