// Operator-only. Never called by a route. A signed review is retained by the
// clinic; neither a topic hash nor this command supplies that review.
import pg from 'pg';
import { z } from 'zod';
import { databaseTls } from '../src/databaseTls.js';

const topic=z.string().regex(/^[a-z0-9-]{1,80}$/), ref=z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const previous=z.string().regex(/^(0|[1-9][0-9]{0,17})$/);
const args=z.union([
  z.tuple([z.literal('approve'),topic,previous,ref,z.string().regex(/^[a-f0-9]{64}$/),z.iso.date(),z.iso.date()]),
  z.tuple([z.literal('withdraw'),topic,previous,ref]),
  z.tuple([z.literal('list')]),
]).safeParse(process.argv.slice(2));
if (!args.success || !process.env.DATABASE_ADMIN_URL) {
  console.error('Requires DATABASE_ADMIN_URL. Use list | approve TOPIC PREVIOUS_REV REVIEW_REF DIGEST YYYY-MM-DD EXCLUSIVE_EXPIRY | withdraw TOPIC PREVIOUS_REV REVIEW_REF. Use 0 for a new topic.');
  process.exitCode=2;
} else {
  const db=new pg.Client({connectionString:process.env.DATABASE_ADMIN_URL,ssl:databaseTls()});
  try {
    await db.connect();
    const [decision,topicId,prev,record,digest,on,expires]=args.data;
    if (decision==='list') {
      console.table((await db.query('SELECT DISTINCT ON (topic) topic,revision,decision,reviewed_on,expires_on FROM private.guidance_release_events ORDER BY topic,revision DESC')).rows);
    } else {
      await db.query('BEGIN');
      await db.query('LOCK TABLE private.guidance_release_events IN SHARE ROW EXCLUSIVE MODE');
      const latest=(await db.query('SELECT coalesce(max(revision),0)::text AS n FROM private.guidance_release_events WHERE topic=$1',[topicId])).rows[0].n;
      if (latest!==prev) throw new Error('conflict');
      const clinicDay=new Intl.DateTimeFormat('en-CA',{timeZone:process.env.CLINIC_TIME_ZONE??'America/Toronto',
        year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
      if (decision==='approve' && (!on || !expires || on>clinicDay || expires<=clinicDay)) throw new Error('dates');
      const {rows}=await db.query('INSERT INTO private.guidance_release_events(topic,decision,review_ref,digest,reviewed_on,expires_on) VALUES($1,$2,$3,$4,$5,$6) RETURNING revision',
        [topicId,decision,record,digest??null,on??null,expires??null]);
      await db.query('COMMIT');
      console.log('Recorded',decision,'for',topicId,'at revision',rows[0].revision);
    }
  } catch {
    await db.query('ROLLBACK').catch(()=>{});
    console.error('Register not confirmed. Check the list, expected revision, dates and operator access; do not assume the write succeeded.');
    process.exitCode=1;
  } finally { await db.end().catch(()=>{}); }
}
