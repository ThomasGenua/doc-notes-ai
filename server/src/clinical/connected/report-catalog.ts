import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {chart,id,parse,WorkflowError} from './shared.js';
import {calendarDay} from './daily-shared.js';

const reportCursor=z.object({day:calendarDay,kind:z.enum(['lab','document']),id}).strict();
/** Search metadata, not clinical text; dates retain their original meaning. */
export async function reportCatalog(actor:Actor,raw:unknown){
  const body=parse(z.object({patientId:id,query:z.string().trim().max(100).default(''),kind:z.enum(['all','lab','document']).default('all'),from:calendarDay.optional(),to:calendarDay.optional(),cursor:reportCursor.optional()}).strict(),raw);
  if(body.from&&body.to&&body.from>body.to)throw new WorkflowError(400,'The date range is reversed.');
  return withActor(actor,async tx=>{
    await chart(tx,actor,body.patientId);
    const pattern=`%${body.query.replace(/[\\%_]/g,'\\$&')}%`;
    const rows=(await tx.query(`WITH reports AS (
      SELECT id,'lab'::text AS kind,test_name AS label,test_date::date AS day,'test-date'::text AS date_type
        FROM public.lab_results WHERE patient_id=$1 AND physician_id=$2
      UNION ALL SELECT d.id,'document',d.file_name,(d.uploaded_at AT TIME ZONE current_setting('app.clinic_time_zone'))::date,'upload-date'
        FROM public.patient_documents d JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=d.patient_id AND r.physician_id=d.physician_id
        WHERE d.patient_id=$1 AND d.physician_id=$2 AND d.withdrawn_at IS NULL AND r.state='approved'
    ) SELECT *,coalesce(day,'0001-01-01'::date)::text AS cursor_day FROM reports
      WHERE ($3='all' OR kind=$3) AND label ILIKE $4 AND ($5::date IS NULL OR day>=$5) AND ($6::date IS NULL OR day<=$6)
      AND ($7::date IS NULL OR (coalesce(day,'0001-01-01'::date),kind,id)<($7::date,$8::text,$9::uuid))
      ORDER BY coalesce(day,'0001-01-01'::date) DESC,kind DESC,id DESC LIMIT 21`,[body.patientId,actor.userId,body.kind,pattern,body.from??null,body.to??null,body.cursor?.day??null,body.cursor?.kind??null,body.cursor?.id??null])).rows;
    return {items:rows.slice(0,20),nextCursor:rows.length>20?{day:rows[19].cursor_day,kind:rows[19].kind,id:rows[19].id}:null};
  });
}
