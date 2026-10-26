# Ontario readiness: evidence, not a qualification claim

This product is **not demonstrated to be qualified** under Ontario's AI-scribe procurement program and is not established as production/clinical-pilot ready. The existing PIA is a draft. Software changes and passing tests cannot provide an independent assessment, a security certification, a processor contract, or vendor-program acceptance.

This development milestone adds telehealth source checks, encrypted desktop recovery, explicit consent/review steps, and a production inference-boundary gate. It does not complete the external obligations below. Keep live EMR filing disabled until a specific Canadian vendor and approved integration contract are available.

## Runtime boundary

In production, AI and transcription routes refuse requests unless `AI_DATA_BOUNDARY_ACKNOWLEDGED=true` and `AI_GATEWAY_URL` explicitly names an HTTPS endpoint without URL credentials/query/fragment. The default gateway's actual hostname is disclosed, and its residency cannot be relabeled Canadian by setting a flag. For other hosts, the residency flag remains an **operator attestation**, not geolocation or contract verification. Consent, patient authorization, disclosure auditing and clinical-function gates remain separate.

This is an intentional behavioral change from the previously disabled acknowledgement check. Operators must assess the actual deployed provider, subprocessors, processing/storage locations, retention and training terms before setting it. No environment values are enabled by this change. Acknowledgement does not make a deployment PHIPA-compliant or program-qualified.

## Evidence inventory

Copy `ontario-evidence.example.json` outside the repository into a restricted evidence directory. Use the actual 40-character release commit and deployment environment ID. Do not place patient records, credentials, contracts with confidential details, or real assessment reports in Git.

Run from `server/`:

```sh
npm run check:ontario-readiness -- /path/to/manifest.json <commit-sha> <environment-id>
```

Exit 0 means all required review records and matching files were present; exit 1 means incomplete/invalid evidence; exit 2 means invocation/read failure. **Exit 0 never means qualified or authorized for clinical use.** The report always labels qualification `not_determined_by_software`.

Each review has `gate`, `candidate`, `environmentId`, `reviewer`, `outcome` (`accepted` or `rejected`), ISO `reviewedAt` and `validUntil`, and `evidence: {path, sha256}`. Evidence paths must be relative, remain in that directory, and not be symbolic links. File hashes, scope, uniqueness and expiry are checked. A changed file, expired review, mismatched build/environment, rejection or missing gate blocks completion. Reviewer identity, assessor independence, legal sufficiency and the authenticity of documents require human verification; a file hash cannot establish them.

Required inventory:

| Gate | Evidence the authorized owner must supply |
| --- | --- |
| privacy-impact-assessment | Completed independent PIA and resolved material findings for this deployment |
| threat-risk-assessment | Completed TRA/security assessment, scope, remediation and retest |
| independent-security-assurance | Applicable recognized assurance/certification with current scope and validity |
| processor-contracts-and-residency | All hosting, storage, inference, logging, backup and support subprocessors; location and no-secondary-training terms |
| consent-and-clinician-review | Clinic-approved consent, multilingual notices, withdrawal handling and clinician review/sign-off workflow |
| retention-and-deletion | Audio/text retention, account deletion, local vault expiry, backups, failed purge and lost-device procedures |
| incident-response | Named owners, access controls, breach response and notification drills |
| backup-restore | Tested restore and continuity evidence; defined recovery objectives |
| clinical-audio-qualification | Synthetic and authorized clinical validation, latency, missed audio, names/doses, accents/languages and source-dropout tests |
| windows-signing-and-device-tests | Signed artifact identity, endpoint-security review and physical Windows device matrix |
| macos-notarization-and-device-tests | Signing/notarization and physical macOS device/permission matrix |
| accessibility-review | Keyboard, focus, contrast, screen reader, consent comprehension and translated-copy review |
| procurement-program-decision | Applicable official procurement/qualification decision for this product, or a documented clinic procurement determination; never a self-awarded badge |

This inventory supplements, not replaces, the existing pilot-release checker and its clinic, metrics, language and recording gates. The current empty template correctly reports every gate blocked.

## Official references and review discipline

Reviewed 2026-10-26; recheck the actual program criteria before applying or contracting:

- [Supply Ontario AI Scribe procurement information](https://www.supplyontario.ca/vor/software/tender-20123-artificial-intelligent-solutions-ai-scribe/) — program/vendor information and requirements. A feature match is not acceptance.
- [CPSO advice on using AI in clinical practice](https://www.cpso.on.ca/Physicians/Policies-Guidance/Advice-to-the-Profession/Using-Artificial-Intelligence-in-Clinical-Practice) — professional responsibilities, transparency and review.
- [Ontario IPC AI-scribe guidance](https://www.ipc.on.ca/en/media/6177/download) — privacy due diligence; procurement participation does not replace responsibilities under PHIPA.

Have the clinic's authorized privacy/legal and clinical leads decide applicability and approve the deployment. No recruitment, real-patient test, vendor application, contract acceptance or production rollout has been performed by this code change.
