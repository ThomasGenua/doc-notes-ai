# Clinical workflow roadmap — implementation ledger

Requested September 12, 2026. Work on `codex/clinical-workflow-hardening` is not
merged or deployed until explicitly reported. No clinical quality claim follows
from software test results.

- [x] Correct the pending prior-auth endpoint's patient-consent gap.
- [x] Make handout review durable and server-enforced against exact content.
- [x] Make translation jobs restartable with request-key idempotency.
- [x] Add a clinician-controlled terminology dictionary with preview and undo.
- [x] Expand all six requested languages through core chart, note and schedule screens.
- [x] Add per-language fixtures, screening and an explicit evidence-gate command.
- [x] Fix local TypeScript baseline and inspect hosted CI/deployment.
- [ ] Complete native clinical translation/model-quality and export/font qualification.
- [ ] Restore hosted CI capacity and verify a production deployment.
- [ ] Implement one approved vendor EMR sandbox integration.

External dependencies: the user has been asked to identify the EMR/vendor and
confirm sandbox access. No vendor or clinical destination will be invented.
Restoring paid GitHub Actions capacity requires account/budget authority; this
work will not purchase credits or alter a spending limit implicitly.

See `clinical-workflow-hardening.md` for API behavior, review semantics,
migration order, testing commands and remaining release requirements.
