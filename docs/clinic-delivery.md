# Clinic delivery and verification

See [clinic operations review](clinic-operations-review.md) for the follow-on migration, provider delivery events, questionnaires, automatic opening offers and billing reconciliation.

Apply `server/migrations/0151_clinic_delivery.sql` before deploying the server and web build. The service owns the message reservations, phone suppression list and callback assignments. Keep them when rolling back a build so the next deployment honours prior sends and opt-outs. Use a synthetic clinic and test destinations for rehearsal.

## Appointment reminders

The manual email button uses the hourly reminder job with a single clinician and reminder ID. It requires an enabled Canadian or UK email policy, a due pending or failed record, an eligible future booking inside the policy window, a matching patient and email, an email contact preference, and no active directive or email opt-out. The hourly job retains its clinic policy for contact method. The API accepts only the reminder ID and rejects extra fields. The general data route accepts only new pending reminders.

Provider acceptance requires a message ID. Check the existing notification log and the provider console before deciding how to handle an ambiguous outcome. A reservation prevents another attempt for the same booking time after a timeout or an incomplete response. Rescheduling changes the key. A receipt proves provider acceptance only.

## Front desk

After clinic privacy review and carrier setup, configure the approved Canadian practice, number, account and HTTPS origin through the [clinic dial settings](clinic-partners.md). Set `CLINIC_DIAL_ENABLED=true`, `CLINIC_RECEPTION_ENABLED=true` and `CLINIC_TEXTS_ENABLED=true`. Configure a dedicated SMS-capable number to send signed form POSTs to `/telephony/text-reply` on that exact public origin. Keep the new flag off until the carrier, language and consent process are approved. To pause outbound reception and keep signed text replies and opt-outs available, set `CLINIC_RECEPTION_ENABLED=false` and leave the text and dial settings active. This also pauses the other features that depend on reception.

1. Open **Phone requests and billing follow-up**, choose the clinician, then **Load recent items**. Confirm the patient's identity, phone number, permission for SMS and ability to receive the English template. A telephone preference by itself does not establish SMS consent.
2. Review the template, then confirm consent. The API chooses the number from the current chart and checks the booking or held slot again. Hours are 09:00 to 18:00 in the configured clinic time zone. The number has a ten-minute cooldown. An accepted send has a carrier ID. Check the carrier before any further contact if status is uncertain.
3. A reminder is available 1–48 hours before a scheduled or confirmed visit. A post-visit question is available for three days after a completed visit. An opening requires an active hold by this staff member on an eligible waitlist entry. Send a choice and its six-digit code from the test phone. Verify that duplicate replies have no second effect. A change, callback or expression of interest goes to the desk. A staff member verifies identity and completes any booking separately. The ordinary hold deadline still applies.
4. Test STOP from a test number and reload the queue. Future texts for that practice and number are suppressed. A free-text reply to an active invitation can create a callback. The application discards the message body. The carrier may retain messages separately. These templates are administrative and unsuitable for clinical triage.
5. Refresh the shared queue. It assigns up to 100 outstanding callbacks on each load among eligible staff, starting with the least active work. Staff can still help each other. After 24 hours, the request is flagged for the team and counted in the owner's huddle. No additional chart access is granted.

## Clinical review

- **Morning list** loads today's roster. **Pre-visit brief** rechecks the appointment, chart and directives. It shows the previous signed note, plan from that signed text, addenda, current chart medications and allergies, and up to 20 open items and 20 changes. A missing entry does not rule out a finding. Review the underlying chart.
- **Sentence review** on an AI-assisted note compares the current wording with the transcript locally. Non-identical sentences appear first. The closest wording is a review aid. Verify speaker, context, numbers, units and negation independently. Marks are temporary. Long sources are flagged as partial. This comparison makes no change to the note or signing rules.
- **Saved questions** offers editable specialty examples. Save a patient-free question, inspect its exact PubMed query and approve repeated checks. The research inbox groups unread updates by watch and flags delayed checks. In the linked chart, a later event for the same PMID can surface decisions explicitly reviewed against that publication. Review clinical relevance again. No chart details are added to the outbound query.
- [Licensed drug reference](drug-interactions.md) and [Canadian sandbox qualification](clinical-exchange.md) require separately approved data or partner access. Keep the live switches off during synthetic exercises.

## Ontario and owner reporting

In **Visit billing and reconciliation**, a gain is the positive difference between current cumulative paid cents capped at the fee and the first rejected or adjusted report. Eligible rows have one reviewed local claim, a signed note and no overlapping partner account. The match requires every nonzero advice change to have an active allocation with the same delta in a balanced, unreversed deposit. A missing allocation, discrepancy, clawback or reversal requires a fresh reconciliation. Only the visits in the loaded board contribute. This matches recorded deposits, without fetching bank transactions or submitting claims.

**Billing by service month** estimates additional receipts for outstanding submissions. It uses the clinician's capped paid-to-billed ratio on unique decided claims in the 365 days ending 60 days before the earlier of the month start and today. It requires ten decisions. Multiply the ratio by each submitted fee, round to cents, subtract payments already recorded and floor each estimate at zero. Drafts, unresolved duplicates, imported audit cases and shadow claims never contribute. No payment date is predicted.

The owner panel shows assisted share, participating clinicians using assistance, average active minutes per timed note and current workload. Huddle counts use separate sharing permission from monthly activity and finance. Schedule outcomes use the previous 28 complete days. The existing time return calculator uses recorded baseline comparisons and clinician-entered costs.

For HYPE Systems, use the [offline pilot materials](hype-pilot.md) and [synthetic qualification procedure](hype-sandbox.md). Partner access, documentation, contracts and pilot acceptance remain external steps.
