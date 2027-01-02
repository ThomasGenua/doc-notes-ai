import { withActor, type Actor } from '../../db.js';
import { parse, type Tx } from './shared.js';
import { z } from 'zod';

// Only explicit PMIDs and canonical PubMed links. A bare number (e.g. a
// prescription, telephone number or chart identifier) is never a citation.
const citations = String.raw`(?:\mPMID[[:space:]]*[:#-]?[[:space:]]*|(?:https?://)?\mpubmed\.ncbi\.nlm\.nih\.gov/)([1-9][0-9]{0,8})\M`;
const notices = `WITH notices AS (
 SELECT t.id,l.name AS protocol,l.version,t.updated_at AS detected,k.pmid
 FROM private.protocol_review_tasks t
 JOIN public.workbench_library l ON l.id=t.protocol_id
 CROSS JOIN LATERAL jsonb_object_keys(t.changes) k(pmid)
 WHERE t.reviewed_at IS NULL AND l.physician_id=$1 AND l.kind='playbook'
 AND public.workbench_provider(l.practice_id,l.physician_id)
)`;
const handouts = `SELECT DISTINCT h.id AS "instructionId",h.title,p.id AS "patientId",concat_ws(' ',p.first_name,p.last_name) AS patient,h.content_version AS version,
 h.released_to_patient AS released,n.pmid,n.protocol,n.detected,n.id AS notice
 FROM public.patient_instructions h
 JOIN public.patients p ON p.id=h.patient_id AND p.physician_id=h.physician_id AND p.archived_at IS NULL
 CROSS JOIN LATERAL regexp_matches(concat_ws(' ',h.source_text,h.translated_text),$2,'ig') cite
 JOIN notices n ON n.pmid=cite[1]
 WHERE h.physician_id=$1 AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.patient_id=p.id AND d.physician_id=$1
 AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))`;
export async function affectedHandouts(tx: Tx, actor: Actor, patientId: string) {
  return (
    await tx.query(notices + handouts + ' AND h.patient_id=$3 ORDER BY detected DESC,h.id,n.pmid LIMIT 21', [
      actor.userId,
      citations,
      patientId,
    ])
  ).rows;
}
// This is a chart-side query only. The patient-free research workspace
// never receives handouts, names, chart links or even patient counts.
export function evidenceImpact(actor: Actor, raw: unknown) {
  parse(z.object({}).strict(), raw);
  return withActor(
    actor,
    async (tx) => {
      const templates = (
        await tx.query(
          notices +
            `SELECT DISTINCT t.name,t.id,n.pmid,n.protocol,n.detected,n.id AS notice
   FROM public.note_templates t CROSS JOIN LATERAL regexp_matches(
    concat_ws(' ',t.subjective,t.objective,t.assessment,t.plan,t.sections::text),$2,'ig') cite
   JOIN notices n ON n.pmid=cite[1] WHERE t.physician_id=$1 AND t.archived_at IS NULL
   ORDER BY n.detected DESC,t.id,n.pmid LIMIT 101`,
          [actor.userId, citations],
        )
      ).rows;
      const items = (
        await tx.query(
          notices +
            handouts +
            ' ORDER BY detected DESC,h.id,n.pmid LIMIT 101',
          [actor.userId, citations],
        )
      ).rows;
      const protocols = (
        await tx.query(notices + `SELECT * FROM notices ORDER BY detected DESC,id,pmid LIMIT 101`, [
          actor.userId,
        ])
      ).rows;
      await tx.query(
        `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,new_values)
   VALUES($1,$1,'view','patient_instructions','{"workflow":"evidence_impact"}')`,
        [actor.userId],
      );
      return {
        templates: templates.slice(0, 100),
        handouts: items.slice(0, 100),
        protocols: protocols.slice(0, 100),
        limited: [templates, items, protocols].some((r) => r.length > 100),
      };
    },
    { repeatableRead: true },
  );
}
