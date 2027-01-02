# Clinic reviews and weekly recovery

Install API migrations through `0158_documentation_ratings.sql`, then deploy the matching API and web app. The API derives privileges and region from the active practice on each request. An IP address, browser language or client-supplied practice identifier cannot unlock Ontario billing.

## Review work on the dashboard

Open **Clinic reviews** to see your documentation, evidence updates and clinic reports. Opening a report loads current records. Close it to clear its contents from the panel. Refresh after changing a task or following up an alert.

- **Documentation quality** groups your most recent 250 eligible signed notes by template over 7, 30 or 90 days. A note must have both the original AI draft and the signed body. Text changes count once per note. Medication wording flags come from the editor’s local comparison rules. They can miss differences or flag intentional changes.
- **Compare draft and signed note** shows the exact pair. Answer both questions and confirm the comparison to record a private rating. Omissions and incorrect directions use only the current, reviewed pairs as the denominator. An em dash means no observations. Edits to either body invalidate its rating. The comparison and rating never call a model or edit the signed record.
- **Median active review time** includes only notes with recorded approval timing. The count in parentheses is the number of observations. Section counts use only notes with an edit mask. Check the sample sizes before comparing templates.
- **Evidence updates** uses open protocol review alerts from the existing literature monitor. An explicit `PMID 12345` or canonical PubMed URL in your active templates or patient instructions can link them to an alert. Bare chart numbers do not qualify. Up to 100 matches per category are shown. Review protocols, templates and released materials before resolving a protocol alert in Research. Acknowledging the alert removes the links from this queue. Nothing is automatically rewritten, recalled or sent. Research receives no chart context.

## Follow a patient or a refill

Open **Patient course** on an active chart to compare up to five signed visits, 20 unresolved problems, five treatment reviews and 20 linked handout alerts. The changes list starts at the most recent signed visit. Pending work appears separately, including older items. Each list shows up to 20 items. The panel refreshes on focus, when the tab becomes visible and every minute while open and visible. Verify dates and consult the original chart when a list is partial. Clinicians supply observations and conclusions. When a source has changed or been withdrawn the linked conclusion is withheld.

For an incoming portal or document request, open **Refill review**, reconcile the original with the chart and save the clinical decision. Clarification, appointment and decline are separate decisions. Preparation for external prescribing never sends a prescription. After an actual refill, select the matching active prescription in **Record a refill already given**, enter the outcome and confirm the directions and supply. The system checks the source, versions, recorded prescription, expiry, remaining count and open review items before recording the refill and closing the case together. Reload and review any mismatch. A prescription status check alone cannot authorize this action.

## Share counts and balance workload

Providers and administrators can share weekly totals and named workload counts separately with the current clinic owner. Both start off. Turning off sharing removes those contributions on the next refresh. Rejoining requires fresh consent. Owners see themselves and participating clinicians. Prior downloads cannot be withdrawn. Limit access to downloaded reports according to clinic policy.

**Team workload** highlights the locally selected open-task threshold, initially 20. It also counts overdue tasks, tasks older than seven days, overdue result follow-ups and sent handoffs unacknowledged after 24 hours. Counts may overlap. The selector contains up to 30 of your own open tasks ordered by due date. Choose a task and use **Clinic team handoffs** to confirm an assignment or review an existing one. Only the responsible clinician can reassign work. The shared report never grants access to another clinician’s task titles or charts.

## Ontario billing

In **End of Day → Visit billing and reconciliation → Weekly OHIP recovery**, choose 1, 4, 13, 26 or 52 service weeks. Each Monday starts a new week. The last week ends on the requested date or today, whichever comes first. The API recalculates these summaries across the eligible population on every request, independently of the interactive board’s row limit. No unattended email or filing job is enabled.

- Review unsigned documentation and signed visits without a billing decision first. These counts carry no assumed fee. Conflicting claims require reconciliation before a balance can be counted.
- Outstanding amounts use the recorded amount less payments, floored at zero. They include unpaid rejections. Recovered amounts are the portion paid above a tracked recovery case’s initial paid balance, capped at the claim amount. Read both by service week, even if the receipt arrived later. Shadow claims, private invoices and excluded visits contribute no OHIP amount.
- Choose a week to load **your** matching visits below the report. **Download CSV** exports dates, counts and amounts in Canadian cents. It omits patient, clinician and claim identifiers.

### HYPE onboarding

Owners and administrators can open **HYPE setup and reconciliation** from the weekly report. Agree on transport, privacy, receipts and corrections with the partner. Use distinct synthetic field names, then **Save and run rehearsal**. Download the invented service rows if needed for mapping review. Four local receipt exercises use a throwaway signing key. The setup shows the clinician’s own partner ledger when a matching operator agreement exists. Use the existing billing board for individual receipt and correction work.

HYPE has yet to confirm the interface or provide sandbox access. The proposed mapping affects the synthetic example only. The rehearsal never activates live submission, alters a claim, changes the operator’s channel or sends a sample payload. The separate optional connection check requires both of the following.

1. Register the approved partner in the [clinic partner configuration](clinic-partners.md). `HYPE_PARTNER_CODE` defaults to `hype`.
2. Set `HYPE_SANDBOX_HEALTH_URL` to an approved HTTPS health endpoint on the exact origin of that partner’s configured endpoint. Use a separate URL from submission and receipt status, with no credentials, query or fragment. A test sends one unauthenticated HEAD request without a body or redirects. It times out after four seconds. A successful response only proves reachability.

Leave the URL unset for an offline demonstration. See the [HYPE walkthrough](hype-pilot.md) for vendor acceptance steps.

## Production readiness

An owner or administrator can check **Production readiness** before onboarding. Inspect the latest backup and restore drill attempts. A failed, skipped, unfinished or future-dated attempt cannot pass. Successful backups expire after 24 hours and restore drills after 30 days. Check scheduler settings and the backup destination and encryption configuration with the operator. Independently confirm restoration in an isolated environment.

Check the practice’s country, state or province and time zone. The storage indicator compares the configured AWS region with the clinic country. US clinics also check model routing configuration. For configured OSCAR integrations, verify the number marked connected in live mode with a passing connection test. These are configuration and job-history checks. They cannot certify data residency, vendor approval, clinical safety or regulatory compliance.
