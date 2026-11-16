# Roadmap

- [x] Health card format checks per province (rules + tests)
- [x] Health card number + province on the patient chart, checked before saving
- [x] "Notes signed this week" / "waiting for your signature" panel in Analytics
- [x] Health card (0078) and smart phrase (0079) database changes apply cleanly on a fresh test database
- [ ] Live server update so health cards (0078) and smart phrases (0079) save there — live API at api.gptdoc.ai is still the Sep 29 build; the update runs the migrations automatically, but needs whoever hosts it to redeploy
  - Redeploy checklist written (Files: live-server-redeploy-checklist.md)
- [ ] Live sign-up test (Canada + province, US + state)
- [x] Pilot sign-off for Annual Exams, E-Consults, Group Visits, translated instructions (approved 2026-11-08)
- [x] Annual Exams, E-Consults, Group Visits, smart phrases, sign bar and health card text in all six interface languages (machine drafts, not native-speaker reviewed)
- [ ] Review remaining unreviewed screens
- [x] AB (03.01R) and QC (15894) e-consult codes, BC group visit ranges as hints
- [ ] BC e-consult, AB and QC group visit codes — not found in published sources; doctors enter their own
- [x] Faster sign-off: sticky Review & sign bar, Ctrl/Cmd+Enter, blanks block signing
- [x] Personal smart phrases (.htn style) with starter set, F2 blank jumping, e2e coverage
- [x] Portal pre-charting
- [x] PHIPA/PIPEDA/Law 25 consent + breach log (Privacy Records screen)
- [x] Session timeout setting (already built: 5–120 min auto-lock in Security settings)
- [ ] Patient data export/deletion requests (export screen exists)
- [ ] Order bundles, requisitions, referral letters (video visit links exist)
- [ ] Billing plans checkout, clinic accounts (invitations exist), first-run, landing
- [ ] Monitoring, backups, security scans, mobile review
- [x] Translation review spreadsheet for native speakers (Files: translation-review.csv)
- [x] Visit-type note templates; unsigned-notes reminder; dictation to draft note
- [x] Fee code manager; OHIP claims from signed notes
- [x] Pre-visit intake forms into the note

## Next steps plan (2026-11-08)
- [x] Unsigned-notes reminder on dashboard (>24h, oldest first, Review & sign)
- [x] Note templates by visit type — annual, follow-up, acute, mental health, prenatal starters with *** blanks on the note screen; asks before replacing text; saved templates' ___ blanks now block signing; smart phrases expand inside templates
- [x] Dictation to draft note — already saves as unsigned "pending review"; now sections nothing was said for get *** blanks so they block signing
- [x] Pre-visit intake into typed notes — "Load patient intake" / "Add to Subjective" on notes linked to a visit, labelled patient-reported
- [x] Portal pre-charting — dashboard "Portal pre-charting" lists visits in the next 7 days whose patient sent a portal pre-visit report; "Pre-chart" files an unsigned draft for the visit from a visit-type starter (suggested from the booked type) with the ticked answers in Subjective under the patient-reported heading; starter *** blanks stay blank so it can't be signed untouched (server refuses a draft without the label or blanks); one draft per visit; flags a patient correction made after pre-charting; unsigned-notes reminder counts a pre-chart from its visit time. No schema change
- [x] Fee code manager — Fee Schedule entries can be marked as the doctor's e-consult / group visit code; E-Consults and Group Visits suggest it (covers BC/AB/QC gaps)
- [x] Ontario billing — "Signed visits not billed yet" on OHIP Claims (6-month window), Start claim fills patient, card, visit date; claim linked to the note
- [x] Privacy workflow — Privacy Records screen: breach log with province rules + consent directives, warning on the chart
- [ ] Blocked: live server redeploy (now includes 0080, 0081 — checklist v2), live sign-up test, translation review
- [ ] Turn on OHIP Claims, Fee Schedules, Privacy Records for pilot doctors — after live server update and a live test (checklist v2 steps 8–10)
