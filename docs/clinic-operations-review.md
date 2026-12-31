# Clinic operations review

Apply migrations through `server/migrations/0155_clinician_reviews.sql` before deploying the API and web client. Keep the existing scheduler enabled for approved questionnaires and short-notice offers. Use synthetic patients for qualification. No deployment, billing-service connection, consent or vendor authorization is implied by installing this migration.

## Referral tracking

Open **End of Day → Referral follow-up → Track all referrals**. This list loads from current chart records and includes open referrals outside the short summary. Choose **Due today or overdue**, **Urgent and STAT**, **Report ready for review** or **Open exceptions**. The matching count follows the filter. The overdue count covers the whole accessible queue. Each page shows up to 25 items.

- The queue uses clinic calendar days. An unsent referral is due 2 days after creation for STAT, 7 for urgent or 14 for routine. After sending, the intervals are 2, 7 and 30 days. An earlier appointment or exception date takes priority. A received report appears for review immediately and has a three-day deadline, subject to earlier open exceptions. Check that these defaults fit your local follow-up policy.
- Use **Review follow-up** to inspect the dates and latest five checks. After a contact attempt, choose its outcome and the next check from today through 30 days ahead. Confirm the entry and choose **Save check**. A check can advance the due date. An overdue referral stays overdue until the underlying work changes. Updating the referral recalculates its timing.
- Recording a check sends no message and leaves the referral status alone. Acknowledgment or cancellation removes the referral from this queue. Archived and restricted charts are excluded. The safety inbox also includes due referrals and all reports awaiting review.

### Match and review a specialist report

1. Select **Charts with new documents → Review follow-up → Find documents**. The queue offers approved, unlinked documents uploaded to this chart on or after the referral date in clinic time. It lists 20 per page, newest first. A document in this list can be unrelated to the referral. Withdrawn documents, records with filing corrections and documents already linked to a referral are excluded.
2. Open a candidate and compare the patient identifiers, specialist, referral and approved text with the original report. Enter the actual receipt date and confirm **Link report and record receipt**. If the clinic already recorded a receipt, use **Link report and keep receipt date**. The existing timestamp and receipt history stay intact. Resolve any discrepancy in the chart before continuing.
3. Under **Report ready for review**, choose **Review follow-up → Open linked report → Results follow-up**. Verify the source before adding a new result to the worklist. An existing tracked result opens directly. After clinical review, confirm **Record clinician review**. If the source has changed, verify the new source and restart its review.
4. Close the result panel. The queue checks the linked report again. Resolve open exceptions, then confirm **Acknowledge and close referral**. This action requires a recorded review of the current report. Changes to the patient, referral, file or review can require a refresh and another check. Communication and follow-up remain separate in the results worklist. These steps send no message and place no order.

## Reconcile labs and reports

Open **End of Day → Reconcile labs and reports** for the clinician’s queue, or go to **Clinical workflows → Results follow-up** on one patient’s chart. Each page shows up to 25 items. Use **Review stage**, **Flagged labs only** and **Overdue only** together. Stage counts reflect the two checkboxes. Overdue means a due date before today in the clinic’s time zone.

- The queue includes recorded labs, approved documents with open result work and approved reports linked to referrals awaiting acknowledgment. It excludes archived or restricted charts, withdrawn documents and filing corrections. Check the source system for anything that has yet to reach this chart.
- Check **Changed lab** first. A change to the test name, date, value, unit, reference range, flag or physician notes brings a previously tracked result back, including after completion. A changed lab with an abnormal flag also returns to the clinical inbox. Review the current source and explicitly restart review. Prior events remain in the history.
- Choose **Compare prior reading** for the closest earlier date on the same chart with the exact test name and unit. Compare each date’s reference range and flags. The displayed change is the selected value less the earlier value. Missing units or values, duplicate readings on either date and non-finite values prevent calculation. This comparison cannot establish clinical significance.
- **Results follow-up** opens the source before tracking it. **Resume follow-up** returns to existing work. Verify the patient and source, then record only steps actually completed. **Communication needed** includes reviews still awaiting a communication record even if no follow-up date exists. Viewing, filtering and comparing do not record clinical steps or contact the patient.

## Labs around a chart event

From a patient's **Clinical workflows**, expand **Chart trends, research alerts and EMR schedule → Review chart history → Compare labs around a visit or prescription**. Choose a signed visit or prescription from the loaded history and a 30, 90 or 180 day window on each side. Results stop at today.

- Dates use the note signature or prescription entry in the clinic time zone. These timestamps cannot establish when a patient took a medicine or what caused a change.
- **Test and unit** keeps each exact test name and unit together. The dashed line marks the event. The change is the latest later value minus the last earlier value. Same-day readings are shown separately. Missing units, duplicate readings on either comparison date, a missing side or more than 400 results prevent a calculated change. No units are converted.
- **View source** opens the original lab entry. Flags and reference ranges come from the lab record. **Other chart events** includes up to 50 nearby signed visits, prescriptions and outstanding expected results.
- Use **Results follow-up** next to a reading to check that exact lab and explicitly add it to the result worklist. **Resume follow-up** opens the existing record, including any previous review and communication. Closing the panel refreshes the comparison and keeps the selected test and unit if still available. Opening a reading alone records no clinical review.

## Ontario billing

Open **End of Day** and load the billing board for an Ontario practice.

### Fee opportunities

1. Load **Visit billing and reconciliation → Review visits**. The board checks up to 500 visits in the loaded range against the clinic's approved fee schedule for each date of service. Only codes with configured review phrases can appear. The scan uses the signed note and addenda. Check that the clinic has validated the phrases and applicable billing rules before using the results.
2. Open **Review fee opportunities** for signed, unbilled visits and editable local claims, ordered by filing time left. The scan filters uncertain language, required or excluded fee combinations and already billed services, including the same fee on another visit that day. A match still needs a clinician to verify the documentation, eligibility, fee rules and amount.
3. Select **Check the evidence** to see the matching passage, source schedule and requirements. **Open visit** opens the normal billing workflow. Opening the review never adds a fee, diagnosis or claim.
4. To clear a suggestion, select a reason and confirm **Dismiss suggestion**. Under **Reviewed**, confirm **Restore for review** to reverse that decision. A change to the underlying documentation, claim or fee book requires a fresh review. The decision history stores the reason and a fingerprint without copying the passage.

### Test fee suggestions

Open **Visit billing and reconciliation → Review visits → My OHIP fee book → Test fee suggestions**. With an active book, run the examples for a service date and optional fee code. To compare a change before approval, preview a new import or a restoration first. The two columns use identical synthetic inputs. Choose a phrase or required base fee from either book to check how a removed or changed rule behaves.

- Review the documented, negated, planned, already selected and already billed examples. A rule with a required base fee adds an example without it. Check the other codes that match the same example. Each column shows at most 20 matches. A dash means the book does not cover that date.
- **Shared phrases** counts distinct phrases configured for multiple codes, ignoring case. **Rules without a price** counts configured rules without a fixed amount. These counts apply to the selected period.
- Examples use the fee suggestion matcher and configured phrases. They do not read patient charts, change claims, approve a fee book or establish eligibility for payment. Reopen the preview if the active book changes. Verify the service and current ministry rules separately.

### Compare a proposed fee book against visits

1. Load **Review visits**. In **My OHIP fee book**, preview a JSON import or a restoration. Select **Impact on signed visits**, confirm the scope and select **Compare visit suggestions**. This reads signed notes and addenda for up to 500 visits on the loaded board. It leaves the active book, claims and review decisions unchanged.
2. Check the counts before reviewing changes. The comparison excludes restricted charts, unsigned and future visits, ineligible accounts and claims already submitted. It includes unbilled visits and eligible local drafts or ready claims. A proposed schedule gap can remove suggestions. If either book reaches 20 matches for a visit, the whole visit is excluded from the differences to avoid comparing incomplete lists.
3. Filter for added, removed or changed suggestions, or **Recheck dismissal**. Changing the active version can bring back dismissed suggestions. Both sides use the clinic’s configured phrases, base fees, exclusions and same-day billing checks.
4. Choose **Review changed suggestions** for a single visit. The server rechecks access, the note, the fee books, billing and prior decisions before returning the supporting lines, unit rates and requirements. Refresh and repeat if the visit has changed. A match is a prompt for review and gives no assurance of payment. Approving the book and filing a claim remain separate actions.

### Deposits and fee changes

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

### Prioritizing recoveries

Open **Visit billing and reconciliation → Review visits → Recovery priorities** for an Ontario practice. The section appears when the loaded service dates contain an outstanding fee claim. The queue uses the visits currently on the board. Narrow the dates if the board flags a partial list. A blank queue cannot establish that all claims have been paid.

- Filter by rejection, payment difference or awaiting payment. **Unassigned only** includes claims without a named staff reviewer. Sort by outstanding amount, estimated recovery or the earliest known deadline. Open a patient and service date to inspect that exact visit, review supporting documentation and use the existing recovery tracker.
- Each visit contributes at most one balance. The queue omits mixed destinations, duplicate visits, drafts, closed reviews, shadow billing, zero balances and items without a linked local review or fee claim. It deducts recorded payments, counts carried fees separately on a pending resubmission and uses the higher payment when a local matched report indicates more has already been paid.
- The estimate uses only comparable local rejections meeting the existing five-correction threshold and is capped at the remaining balance. The coverage fraction shows how many of the filtered claims have estimates. A dash means there is no estimate. Estimates and balances overlap. Do not add them together or treat either as a bank deposit.

### Reviewing signed partner receipts

For a configured Ontario partner, open **Reconcile signed receipts**. Paste one compact signed receipt per line, up to ten distinct claim requests. Each receipt may contain up to 24,000 characters. The app sends the receipts to the clinic API for verification. It makes no request to the partner during this step. Only use approved channels and clinic-authorized accounts.

1. Select **Verify receipts**. The batch can include service dates outside the visible board range. Check the patient, service date, claim reference, stage, revision, cumulative amounts and any service-line outcomes against the original remittance. Replays of previously recorded decisions leave the balance unchanged. A negative net change indicates a downward adjustment.
2. Confirm the reviewed changes and select **Record verified receipts**. The server locks and verifies the batch again. A changed request, new payment, conflicting revision, expired signature, restricted chart, changed destination or invalid line stops the entire batch. Refresh the board and verify the current receipts again after any interruption.
3. Reviewing an outcome does not resubmit a claim or establish a bank deposit. Use the separate deposit workflow to reconcile cash. This workflow implements GPTDoc's proposed signed format. HYPE Systems must still approve its actual interface and sandbox use.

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

### Front-desk contact handoffs

The chart owner may assign a failed contact when planning another attempt. A staff member needs a covered seat at a clinic where the clinician has enabled front-desk access. Clinic two-factor rules still apply. Text failures are restricted to the sending practice. For an email, check the displayed practice before authorizing a recipient.

1. Choose **Plan another attempt**, the due date, then **Assigned to**. Optionally choose different **Backup staff** at the same practice. Confirm that these staff may follow up with this patient. Changing a selection clears confirmation. Save the review. A new plan replaces the previous one. Choosing **Keep with me** returns the work to the clinician.
2. The staff member opens **Front desk → Assigned contacts**, selects the clinician and refreshes before acting. Up to 25 rows appear at a time. Only the active recipient sees the assignment. The screen shows the patient's name, date of birth, failed channel, time and deadline. It shows the current phone number only with a phone preference. It omits message content, the original destination, notes and clinician review history. Confirm identity, consent, contact preferences and the current plan outside this queue before calling. If unsure, choose **Needs clinician review**.
3. If the primary loses eligibility, an eligible backup takes over. The same transfer occurs on the first clinic day after the due date. With no eligible backup, an eligible primary retains overdue work. If neither is eligible, the clinician sees a warning. Eligibility is checked on load and save. There is no automatic message, calendar absence lookup or paging service. For planned leave, reassign the work explicitly.
4. The staff member selects **Patient reached**, **No answer** or **Needs clinician review**, confirms the attempt and selects **Report to clinician**. The report removes the assignment from reception and preserves the open clinical item. In the delivery log, the **Front desk** filter shows active handoffs and puts reports and unavailable staff first. The clinician reviews the report, then closes or replans the attempt. A new delivery failure, a change of plan or revoked sharing invalidates the old handoff. A staff report never closes a clinical task.

## Clinic ownership and partners

In **Coverage and clinic outcomes → Review clinic outcomes**, expand **My last two complete weeks**. The table compares the two most recent seven-day periods ending yesterday in clinic time. It counts signed notes on active charts, notes with saved AI drafts, the first recorded approval duration per timed note, and tasks due in each period that are still open today. Ontario clinicians also see signed visits still missing a billing decision. Missing timings display a dash. The comparison is personal and stays out of named 30-day sharing and the aggregate CSV.

**Location capacity · 90 days** compares active staff and eligible clinician calendars across owned practices. Huddle and Ontario financial sharing use separate consents bound to current membership and the clinician's preferred location. The current clinician can see their own totals. Appointment gaps of 15–90 minutes and cancellations recurring on three distinct days at the same weekday and hour are highlighted. Check breaks, visit types and staffing. Late completion uses recorded closure 10–120 minutes after the scheduled end and can reflect delayed charting.

For HYPE Systems, use [the offline pilot](hype-pilot.md) and [the agreed clinic configuration](clinic-partners.md). The configured channel name appears in **Subscription → Partner referrals and statements**. Managers can follow referral links, lead follow-ups, onboarding stages, settlement and subscription metrics. Onboarding stage never grants chart access.

- Only enable `reportsApproved` on an explicitly authorized clinic entry. The manager then sees monthly aggregate counts and a numeric CSV for the last 12 service months. A month requires five current adjudicated or acknowledged claims. Reports are restricted by partner, clinic and billing account. A corrected claim replaces its predecessor. Incremental payment is capped at the corrected fee less the preceding rejected balance. This is association with a correction. Verify deposits separately and keep these figures separate from subscription commissions.
- Authorized clinical users can select up to ten existing requests to check signed updates. Each check runs sequentially with the original account, request and revision checks. A failed check stops the batch. Refresh the board before retrying. Open a rejection in the original visit to review corrections. Nothing automatically resubmits claims, releases a chart or books an appointment.
- Live HYPE connectivity still requires technical approval, the supported protocol, signed test receipts, endpoint configuration and clinic authorization. Do not use production data for a demo.
