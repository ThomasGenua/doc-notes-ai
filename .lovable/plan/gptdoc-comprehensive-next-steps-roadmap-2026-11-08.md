# GPTDoc: Comprehensive Next-Steps Roadmap

Goal: doctors spend less time on paperwork. Measure: clinical notes signed each week.
The work is in phases. Each phase can be approved and built separately.

## Phase 1: Finish what's already built (pilot readiness)
1. **Test new-doctor sign-up live**: Canada with province, and US with state. Confirm the province, licence label and billing codes show up in setup, e-consults and group visits.
2. **Mark screens pilot-ready**: Annual Exams, E-Consults, Group Visits and Translated Instructions now have end-to-end tests. Show you the evidence so you can approve them for the pilot.
3. **Check the other unreviewed screens**: go through every screen still hidden behind the pilot gate, in order of how often doctors would use it. Fix bugs and add one end-to-end test per screen.
4. **Billing codes for each province**: suggested codes for BC (MSP), Alberta (AHCIP) and Quebec (RAMQ), each marked "verify before billing". Ontario has these already.

## Phase 2: Spend less time on documentation (core north star)
1. **Note-signing dashboard**: notes signed per week for each doctor, time from visit to signed note, and a list of unsigned notes with reminders.
2. **Faster dictation-to-note**: one tap starts recording on the visit, AI drafts the SOAP note, and the doctor signs from one review screen.
3. **Personal note templates and smart phrases**: each doctor gets their own macros, like ".htn" expanding into text, plus specialty templates.
4. **Pre-charting from the portal**: patients fill in intake and annual-exam forms before the visit, and the answers pre-fill the draft note.

## Phase 3: Canada-specific compliance and trust
1. **PHIPA / PIPEDA / Quebec Law 25**: consent records, a privacy officer contact, a breach-log workflow, and data-residency wording on the landing page. US doctors keep HIPAA wording.
2. **Health card checks**: format validation for each province (Ontario health card number plus version code, BC PHN and so on).
3. **Two-step sign-in for clinicians**, plus a session timeout setting.
4. **Patient data export and deletion requests**, with an audit trail.

## Phase 4: Clinical capability
1. **Order bundles from annual exams**: findings suggest age-appropriate labs, screening and vaccines, added in one click.
2. **Telehealth video** for e-consults and group visits.
3. **Lab and imaging requisitions** as printable provincial-style PDFs.
4. **Referral letters** drafted by AI from the chart.

## Phase 5: Business and growth
1. **Finish billing plans**: complete and test checkout for Free, $44 and $65. Add plan limits and an upgrade prompt.
2. **Clinic accounts**: invite colleagues and staff, and give each a role (doctor, nurse, front desk).
3. **First-run experience**: guided first note in under 5 minutes, and a check that the demo tour matches the real app.
4. **Landing page**: Canadian focus, testimonials and FAQ, plus an SEO page for each province.

## Phase 6: Reliability
1. Error monitoring and an uptime/health page.
2. Automated backups, with a tested restore.
3. Regular security scans and dependency updates.
4. Mobile and tablet review of the busiest screens.

## Suggested order
Phase 1, then Phase 2 (sign-off dashboard and dictation), then Phase 3, then Phase 5 (billing and clinic accounts), then Phase 4 and 6 as ongoing work.

## Technical details
- Promoting a screen to pilot-ready is a change in the readiness list. It requires its e2e spec to pass on the full-surface build.
- Province fee codes go in the shared province rules module, with unit tests for each code.
- The sign-off metric uses note signed timestamps. It needs an index on physician and signed date.
- Two-step sign-in, clinic roles and invites use the separate roles table. Never store roles on profiles.
- New tables follow the existing pattern: grants, physician-scoped access rules, and demo data.
