Your EHR already covers nearly every outpatient clinical, billing, and operational need. The biggest remaining gaps are in value-based care integrations that payers and CMS now require. Here are three high-impact modules to add next:

### 1. Behavioral Health — Collaborative Care Model (CoCM)
Primary care is the de facto mental health system, but most EHRs treat behavioral health as an afterthought. Build a first-class CoCM module:

- **Screening tools**: PHQ-9 (depression), GAD-7 (anxiety), AUDIT-C (substance use), embedded in encounters and the patient portal.
- **BH Care Manager workqueue**: Caseload list with severity flags, last contact date, and next-follow-up due. Track time spent for billing.
- **Psychiatric Consultant caseload review**: Dashboard for off-site psychiatrists to review cases flagged as "not improving" (PHQ-9 not dropping by 50%).
- **Treatment-to-target tracking**: Visual trend of scores per patient with remission/response milestones.
- **Billing**: Capture CoCM codes (99492–99494, 99495/99496 for TCM handoffs).

### 2. Social Determinants of Health (SDOH) Screening & Resource Referrals
CMS and commercial payers now require SDOH data collection and intervention tracking.

- **Screening questionnaire**: PRAPARE-style (food insecurity, housing, transportation, utilities, safety) in patient portal + kiosk.
- **SDOH panel in chart**: Persistent flags (e.g., "Food insecure — referred to food bank 2026-06-15") next to allergies.
- **Community resource directory**: Searchable, zip-code-based list of food banks, housing assistance, transport services, with "send referral" action that logs to the chart.
- **Care gap integration**: Auto-generate care gaps when unmet SDOH needs are identified (e.g., "Patient lacks transportation — offer telehealth").
- **Billing**: Z-code documentation support (Z55–Z65) and closure tracking.

### 3. Remote Patient Monitoring (RPM) Clinical Workflow
You already have device integrations and a chronic disease registry. Turn that data into a billable, clinical workflow.

- **RPM ordering/enrollment**: Order a device (BP cuff, glucose meter, pulse ox) from the chart; patient portal shows setup instructions.
- **Daily vital review dashboard**: Care team sees all enrolled patients with latest readings, out-of-range alerts, and adherence flags ("No reading in 3 days").
- **Alert rules**: Configurable thresholds (e.g., BP >160/100 → flag for nurse callback) with escalation to provider.
- **Time logging**: Care coordinators log RPM monitoring time for 99453–99458 billing.
- **Integration**: Feeds readings directly into the existing Vitals section and Device Integrations view.

### Suggested order of implementation
1. SDOH (fastest to build, high payer visibility, leverages existing form builder and care gaps).
2. Behavioral Health CoCM (highest clinical impact for primary care, reuses patient portal and worklist patterns).
3. RPM workflow (builds on existing device/chronic disease infrastructure, highest per-patient revenue impact).

### Technical notes
- Reuse existing `Card`, `Table`, `Tabs`, and worklist patterns from the provider UI.
- Add new `ViewType` values for each module and lazy-load routes in `Index.tsx` per project convention.
- Patient portal tabs should be extended for self-reported_projected behavioral health screenings and RPM device setup status.