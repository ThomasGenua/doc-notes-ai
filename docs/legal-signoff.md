# Legal and privacy decisions the repository cannot make

Counsel and the named privacy owner must sign these **before real patients**. Code and checklists are not a substitute.

| Decision | Question | Evidence to attach |
| --- | --- | --- |
| PHIPA / HINP | Is GPTDoc a health information custodian tool, an agent of the clinician, and/or a HINP? Who is the custodian? | Written classification; IPC Ontario guidance cited |
| AI gateway | Which model providers process encounter text or audio? Is processing in Canada? If not, is cross-border processing approved? | Executed DPA / BAA-equivalent; region list |
| Data residency | Where do Postgres, object storage, backups, logs, and error telemetry live? | Architecture diagram + provider region letters |
| Encryption | At rest and in transit for PHI, including backups and object storage | Config screenshots / KMS key policy |
| Encounter audio retention | How long is audio kept? Who can purge? Is consent captured? | Retention schedule matching `AUDIO_RETENTION_DAYS` |
| Backup retention | How long are encrypted backups immutable? Restoration RPO/RTO | Backup policy + last restore-drill report |
| Health Canada | Is the intended use a medical device (SaMD) or documentation support only? The public symptom checker stays off (`PUBLIC_SYMPTOM_CHECKER_ENABLED` unset) until this memo covers it. | Intended-use memo; no diagnosis/treatment claims in UI |
| PIA | Privacy impact assessment for the Ontario solo-clinician pilot | Signed PIA |
| Incident response | Named 24h contact, notification path to patients/IPC, tabletop date | Signed IR plan + tabletop notes |

Public copy already states HIPAA compliance is **not** claimed. Do not add HIPAA/GDPR marketing until the corresponding contracts exist.

Sign-off: privacy owner / legal owner / date (fill in `deploy/ops-owners.env` names, then countersign offline).
