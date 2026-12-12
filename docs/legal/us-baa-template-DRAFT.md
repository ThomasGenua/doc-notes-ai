# DRAFT, for attorney review, not for use

A BAA would be signed before any patient data is used. Bracketed terms and schedules require completion by counsel and the parties. Proposed terms follow.

## Parties, scope and term

[Practice legal entity and address] (Practice) and [service operator legal entity and address] (Operator) would enter this addendum to [documentation services agreement] effective [date]. “PHI” covers protected health information the Operator creates, receives, maintains or transmits on behalf of the Practice. HIPAA terms have the meanings in 45 CFR parts 160 and 164. The addendum governs any conflicting service, support or vendor term concerning that PHI, and continues while the Operator or a subcontractor retains it.

*Counsel review.* Confirm covered entity or upstream business associate status, parties, effective date, beneficiaries, document hierarchy and amendment process. [45 CFR 164.504(e)](https://www.ecfr.gov/current/title-45/subtitle-A/subchapter-C/part-164/subpart-E/section-164.504)

## Permitted uses and disclosures

The Operator may use or disclose the minimum PHI necessary to provide contracted recording, transcription, note drafting, clinician review, storage, export and associated support on documented Practice instructions, or as required by law. It shall inform the Practice of a compelled disclosure where lawful. It shall decline instructions that would violate the Privacy Rule if undertaken by the Practice. PHI may never be used for model training. De-identification, aggregation, secondary use and independent product research require a separate express written authorization by the Practice and a lawful basis. No such use is authorized by this draft.

*Counsel review.* Specify support access, minimum-necessary standards and permitted recipients. Identify any delegated Privacy Rule obligation and require the Operator to meet the provisions that apply to the Practice when performing it.

## Safeguards

The Operator shall maintain appropriate administrative, physical and technical safeguards against unauthorized use or disclosure and comply with applicable requirements of 45 CFR part 164, subpart C for electronic PHI. It shall document risk analysis and risk management, limit workforce and service access, train authorized staff, protect credentials, verify transport and storage encryption, review access and incident logs, and test contingency and recovery procedures.

*Counsel review.* Set the evidence, review frequency, audit access and remediation timetable the Practice may require. Confirm each commitment against the proposed deployment.

## Incidents, impermissible disclosures and breach reporting

The Operator shall report to [Practice privacy officer, secure contact and alternate] any unauthorized use or disclosure of which it becomes aware, any security incident of which it becomes aware, and any breach of unsecured PHI as required by 45 CFR 164.410. It shall give initial notice without unreasonable delay and within [choose 24 or 48 hours after discovery], including when investigation remains open. It shall preserve evidence, contain the event, mitigate known harmful effects, provide affected identities and the facts needed for individual notices as they become available, update the Practice on [cadence], and cooperate with investigation, notification and remediation. Each party retains its independent legal duties.

*Counsel review.* Define discovery, escalation, secure means of notice and any agreed reporting treatment for unsuccessful routine attempts. Allocate notice, regulator and media responsibilities, expenses, state deadlines and subcontractor escalation time. [HHS breach notification guidance](https://www.hhs.gov/hipaa/for-professionals/breach-notification/index.html)

## Subcontractors and proposed schedule

Before permitting a subcontractor to handle PHI, the Operator shall obtain written terms imposing the same restrictions, conditions and safeguards that apply to the Operator, including applicable Security Rule obligations, reporting, individual-rights assistance and disposal. It shall maintain the schedule and provide [advance written notice period] of additions, replacements or material changes to processing, location, retention or model terms. Resolve objections through [objection process, alternative or termination right] before new access.

| Candidate | Proposed function | Evidence and blanks for counsel |
| --- | --- | --- |
| [AWS contracting entity] | US hosting, database, storage, backups and, if selected, regional Bedrock model and Transcribe | [Account IDs, region, services, exact model, terms, retention, agreement reference and review date] |
| [Each additional LLM or transcription processor, if proposed] | [Direct endpoint, model, input/output and location] | [Contract, retention and training terms, downstream parties and approval date] |
| [Hosting, support or operations party with access to self-hosted inference, if any] | [Machine, network or support function] | [Operator identity, access controls and required flow-down] |

*Counsel review.* Complete the schedule against the actual proposal. Assess each party that can access recordings, transcripts, backups, support systems or keys. Vendor marketing and an environment-variable allowlist do not establish contract coverage.

## Individual rights and delegated functions

For PHI in a designated record set, the Operator shall make records available as directed for access under 164.524, supply information and incorporate amendments under 164.526, and document and provide information for an accounting under 164.528. It shall promptly forward individual requests to the Practice, support requested formats where required, and respond within [time allowing the Practice to meet its deadline]. Where it performs a Practice obligation under subpart E, it shall follow the requirements applicable to the Practice for that function.

*Counsel review.* Identify the designated record set, division of responsibility for signed records and drafts, secure delivery method, verification procedures and response times.

## Oversight and cooperation

The Operator shall make its internal practices, books and records relating to the use or disclosure of PHI received from or created or received on behalf of the Practice available to the Secretary of HHS for determining the Practice's compliance. It shall cooperate with lawful investigations and provide the Practice relevant records on [terms and timeframe].

*Counsel review.* Define contact, delivery and preservation procedures, including handling of privileged material consistent with the Secretary's authority.

## Practice responsibilities and recording

The Practice shall determine the lawful basis for recording, obtain and document patient and participant consent, deliver applicable state-law and privacy notices, and communicate restrictions, revocations and changes relevant to processing. The Operator shall provide an in-app visit consent step and implement documented restrictions within the agreed service scope. The Practice shall review and sign clinical documentation, respond to individual requests and determine what belongs in the legal record.

*Counsel review.* Assess each participant's location, minors, representatives, withdrawal during a visit, sensitive records, and handling of exports retained by the Practice.

## Material breach, termination and disposal

The Practice may terminate the services agreement for the Operator's violation of a material term of this addendum. If the Practice learns of a material pattern or practice, it shall take appropriate steps to cure the breach or end the violation and terminate where required and feasible if those steps fail. On termination the Operator shall arrange secure export as directed, then return or destroy all PHI, including subcontractor copies, audio, transcripts, drafts, temporary files, logs containing PHI, snapshots and backups. Where feasible it shall retain no copies and shall provide [written certification and date]. If return or destruction is infeasible, it shall document why, extend these protections to the retained material and limit further uses and disclosures to the purpose that makes return or destruction infeasible. It shall destroy remaining copies when feasible and reapply disposal obligations to restored data.

*Counsel review.* Choose any cure period, immediate suspension grounds, export window, legal holds, backup lock periods, key destruction, restoration controls and survival terms. Test whether the proposed schedule can actually be met.

## Commercial and state-law terms

[Liability limitations and exceptions.] [Indemnification, defense and allocation of notice, investigation and remediation costs.] [Cyber and professional insurance limits, evidence and notice of lapse.] [State-specific privacy, recording, breach, retention and special-category obligations.] [Governing law, amendment, notices and authorized signatories.]

*Counsel review.* Reconcile these provisions with the primary agreement, applicable law and insurance. Record counsel's review and disposition of every bracket before preparing an execution copy. [HHS contract provisions and drafting guidance](https://www.hhs.gov/hipaa/for-professionals/covered-entities/sample-business-associate-agreement-provisions/index.html)
