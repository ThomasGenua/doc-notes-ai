import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { id, parse, chart, WorkflowError } from './shared.js';
import { carePayload, careSource } from './care-cases.js';
import { changeBrief } from './change-brief.js';
import { affectedHandouts } from './evidence-impact.js';

export function chartCourse(actor: Actor, raw: unknown) {
  const { patientId } = parse(z.object({ patientId: id }).strict(), raw);
  return withActor(
    actor,
    async (tx) => {
      await chart(tx, actor, patientId);
      const args = [actor.userId, patientId];
      const visits = (
        await tx.query(
          `SELECT id,signed_at AS at,chief_complaint AS label,diagnosis,treatment_plan AS plan,
    follow_up_date::text AS due FROM public.patient_notes WHERE physician_id=$1 AND patient_id=$2
    AND signed_at IS NOT NULL ORDER BY signed_at DESC,id LIMIT 6`,
          args,
        )
      ).rows;
      const problems = (
        await tx.query(
          `SELECT id,problem_name AS label,status,onset_date::text AS onset FROM public.patient_problems
    WHERE physician_id=$1 AND patient_id=$2 AND resolution_date IS NULL AND lower(coalesce(status,'')) NOT IN ('resolved','inactive')
    ORDER BY onset_date DESC NULLS LAST,created_at DESC,id LIMIT 21`,
          args,
        )
      ).rows;
      const reviews = (
        await tx.query(
          `SELECT id,version,due_on::text AS due,state,payload,public.care_case_withdrawn(id) AS withdrawn
   FROM public.care_cases WHERE physician_id=$1 AND patient_id=$2 AND kind='response'
   ORDER BY (state='open') DESC,updated_at DESC,id LIMIT 6`,
          args,
        )
      ).rows;
      const treatments = [];
      for (const row of reviews.slice(0, 5)) {
        const payload = carePayload.safeParse(row.payload);
        let stale = row.withdrawn || !payload.success;
        if (!stale && payload.success)
          for (const ref of payload.data.sources) {
            try {
              if ((await careSource(tx, actor, patientId, ref)).hash !== ref.hash) {
                stale = true;
                break;
              }
            } catch (err) {
              if (!(err instanceof WorkflowError)) throw err;
              stale = true;
              break;
            }
          }
        const course = !stale && payload.success ? payload.data.treatmentResponse : null;
        treatments.push({
          id: row.id,
          state: row.state,
          due: row.due,
          course: course
            ? {
                change: course.change,
                start: course.startedOn,
                conclusion: course.conclusion,
                missing: course.missingFollowup,
                observations: course.observations.map((o) => ({
                  id: o.id,
                  on: o.on,
                  label: o.label,
                  value: o.value,
                  unit: o.unit,
                  reporter: o.reporter,
                  interpretation: o.interpretation,
                })),
              }
            : null,
        });
      }
      const brief = await changeBrief(tx, actor, patientId, undefined, undefined, true);
      const handouts = await affectedHandouts(tx, actor, patientId);
      await tx.query(
        `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
   VALUES($1,$1,'view','patients',$2,$2,'{"workflow":"chart_course"}')`,
        args,
      );
      return {
        patientId,
        at: new Date(),
        visits: visits.slice(0, 5),
        problems: problems.slice(0, 20),
        treatments,
        handouts: handouts.slice(0, 20),
        items: 'items' in brief ? brief.items : [],
        partial:
          visits.length > 5 ||
          problems.length > 20 ||
          reviews.length > 5 ||
          handouts.length > 20 ||
          ('partial' in brief && brief.partial),
      };
    },
    { repeatableRead: true },
  );
}
