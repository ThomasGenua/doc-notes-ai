# Roadmap

- [x] Health card format checks per province (rules + tests)
- [x] Health card number + province on the patient chart, checked before saving
- [x] "Notes signed this week" / "waiting for your signature" panel in Analytics
- [x] Health card (0078) and smart phrase (0079) database changes apply cleanly on a fresh test database
- [ ] Run the server migrations on the deployed API database, then test the chart's health card in the preview — waits on a deploy of the standalone API
- [ ] Live sign-up test (Canada + province, US + state)
- [ ] Pilot-ready sign-off for Annual Exams, E-Consults, Group Visits, Instructions — waits on clinical approval from the user
- [ ] Review remaining unreviewed screens
- [ ] BC/AB/QC billing codes — waits on confirmed codes from the user
- [x] Faster sign-off: sticky Review & sign bar, Ctrl/Cmd+Enter, blanks block signing
- [x] Personal smart phrases (.htn style) with starter set, F2 blank jumping, e2e coverage
- [ ] Portal pre-charting
- [ ] PHIPA/PIPEDA/Law 25 consent + breach log (privacy page and incident reports exist; workflow missing)
- [x] Session timeout setting (already built: 5–120 min auto-lock in Security settings)
- [ ] Patient data export/deletion requests (export screen exists)
- [ ] Order bundles, requisitions, referral letters (video visit links exist)
- [ ] Billing plans checkout, clinic accounts (invitations exist), first-run, landing
- [ ] Monitoring, backups, security scans, mobile review
