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
- [ ] Portal pre-charting
- [ ] PHIPA/PIPEDA/Law 25 consent + breach log (privacy page and incident reports exist; workflow missing)
- [x] Session timeout setting (already built: 5–120 min auto-lock in Security settings)
- [ ] Patient data export/deletion requests (export screen exists)
- [ ] Order bundles, requisitions, referral letters (video visit links exist)
- [ ] Billing plans checkout, clinic accounts (invitations exist), first-run, landing
- [ ] Monitoring, backups, security scans, mobile review
- [x] Translation review spreadsheet for native speakers (Files: translation-review.csv)
- [ ] Visit-type note templates; unsigned-notes reminder; dictation to draft note
- [ ] Fee code manager for clinic admins; OHIP billing file export
- [ ] Pre-visit intake forms into the note

## Next steps plan (2026-11-08)
- [x] Unsigned-notes reminder on dashboard (>24h, oldest first, Review & sign)
- [x] Note templates by visit type — annual, follow-up, acute, mental health, prenatal starters with *** blanks on the note screen; asks before replacing text; saved templates' ___ blanks now block signing; smart phrases expand inside templates
- [x] Dictation to draft note — already saves as unsigned "pending review"; now sections nothing was said for get *** blanks so they block signing
- [ ] Pre-visit intake into typed notes — scribe already uses it; add "Add to Subjective" (labelled patient-reported) on the note screen
- [ ] Fee code manager — schedule entries can be marked as the clinic's e-consult / group visit code; used when the province has no default
- [ ] Ontario billing — signed notes with no OHIP claim listed on the OHIP Claims screen with "Start claim" prefill
- [ ] Privacy workflow — breach log (PHIPA/PIPEDA/Law 25) and patient consent directives
- [ ] Blocked: live server redeploy, live sign-up test, translation review, BC/AB/QC missing codes
