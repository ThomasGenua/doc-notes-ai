This document describes engineering work. It does NOT make GPTDoc HIPAA compliant. Compliance requires, among other things, BAAs, a risk analysis, policies and procedures, workforce training and legal review, none of which this repository provides.

# US practice engineering safeguards

## Access and documentation

The API resolves the clinician’s active practice membership. US coding review requires an owner, admin or provider who owns the patient, owns and signed the note, and still belongs to its signing practice. A practice change does not turn a historical Canadian signature into a US billing record. A clinician who takes over another clinician’s chart cannot export that clinician’s billing review. The client and server billing flags default off.

The scribe asks for recording permission on the current visit and continues to require the AI processing notice. The server stores the recording acknowledgement in the clinician’s audit stream with the patient, workspace visit identifier, actor, timestamp and notice version in the transaction that records AI consent. A failed save leaves capture blocked. Clinics must supply a procedure for explaining recording, handling withdrawal and documenting all participants. Counsel should review state and interstate recording and telehealth requirements.

Security Settings accepts a clinician’s idle limit from 5 to 120 minutes. A US practice starts at 15 minutes when no preference was saved. Input in other tabs and active recording count as activity. A warning precedes browser sign-out by two minutes. A browser idle timer depends on a running client. Operations must separately review server session/token lifetimes, revocation, device locks and shared-workstation controls.

## Audit coverage and limits

Direct standalone API reads of patients, notes, insurance, documents, prescriptions, laboratory results, vitals and appointments in US practices write identifiers to the hash-chained audit log before returning a page. The selected projection is preserved. Count-only reads record the operation. New biller reads, code confirmations, PDF/CSV export requests and the Note Detail print and download paths record server events. An export event means the API authorized release. The browser and printer determine whether a file reaches disk or paper. The audit metadata in these paths omits names, narrative, excerpts, codes, identifiers on insurance cards and tax IDs. Patient and record UUIDs in the protected audit store still require restricted access.

Coverage is endpoint-specific. Embedded records, other generic tables, legacy screens, other client print dialogs, desktop caches, direct SQL access and actions outside the product require independent inventory and review. Platform audit uses a separate store. Monitor chain verification and independently protect checkpoints, access logs, backups and privileged credentials. Test denial, log-write failure and incident investigation in the intended installation. [Audit trail](audit-trail.md)

## Infrastructure and disposal

Configure and test TLS for browsers, internal proxies, PostgreSQL, object storage and the AI hop. Validate certificates and restrict administrative access. Configure encryption for disks, database files, snapshots, replicas, recordings, object storage and backups. Assign key ownership, rotation, recovery and revocation. Verify monitoring and support tools cannot collect request bodies, transcripts, exported files or credentials. Record evidence for each environment.

Have the clinic approve distinct retention rules for signed records, working audio, consent evidence, audit events, exports and backups. The existing audio preference can retain indefinitely. Verify the actual purge schedule and recovery copies, accommodate legal holds, test restoration, and record disposal evidence. Establish who handles downloaded copies, temporary workstation files, retired devices and expired backup keys. This branch applies no retention period and performs no purge.

## Incident response

Record discovery time, preserve evidence, contain the incident, and escalate to the clinic’s privacy officer and counsel. Determine who holds covered-entity and business-associate duties, affected individuals, jurisdictions, and contractual reporting periods. For reportable breaches of unsecured PHI, federal individual notices are due without unreasonable delay and within 60 days of discovery. For 500 or more individuals, HHS notification runs on that discovery clock. Smaller breaches have an annual HHS reporting deadline within 60 days after the discovery calendar year ends. Assess media notice separately, including the threshold of more than 500 residents of one state or jurisdiction. State and contractual deadlines can be earlier. Assign notice preparation, delivery, documentation and follow-up to accountable people. [HHS breach notification rule](https://www.hhs.gov/hipaa/for-professionals/breach-notification/index.html) · [HHS reporting deadlines](https://www.hhs.gov/hipaa/for-professionals/breach-notification/breach-reporting/index.html)

## US outbound processing

The standalone API selects chat and transcription by the clinician's preferred practice. US consent events use a separate category and versioned provider notice. Changing countries requires a matching grant before another named-chart transfer. US routes require explicit adapter configuration, refuse legacy-only workflows, and record refusal metadata. US clinical email and reminder delivery are restricted. Account mail uses fixed templates and subscription checkout uses an allowlist of billing fields. Deployment evidence, contract coverage, access review, training, restore testing and clinical review remain open. [Routing inventory and configuration](us-phi-routing-plan.md) · [AWS hosting checklist](us-pilot-hosting-aws.md) · [Counsel draft](legal/us-baa-template-DRAFT.md)
