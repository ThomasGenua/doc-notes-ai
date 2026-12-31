import {z} from 'zod';
import {withActor,withoutActor,type Actor} from '../../db.js';
import {digest,id,parse,WorkflowError} from './shared.js';
import {pubmedWatchQuery} from './research-query.js';
import {parseMedline,retrieve,withProvider,type ResearchSource} from './research.js';

const cursor=z.string().regex(/^[1-9]\d{0,17}$/);
const pageSize=5, broadLimit=100;
type Stream='new'|'notice';
interface Scan {question_id:string;generation:string;physician_id:string;query:string;start_day:string;scan_day:string;stream:Stream;page_offset:number}
const publicStatus='generation, query, start_day, checked_through, state';

export async function researchWatchAction(actor:Actor,action:string,raw:unknown){
  if(action==='follow'){
    const b=parse(z.object({id,query:z.string().min(5).max(1200),confirmed:z.literal(true),noPatientData:z.literal(true)}).strict(),raw);
    return withActor(actor,async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`research-watches:${actor.userId}`]);
      const row=(await tx.query(`SELECT content FROM public.practice_work_configs WHERE id=$1 AND physician_id=$2
        AND kind='research-question' AND content->>'archived'='false' AND content->>'noPatientData'='true' FOR SHARE`,[b.id,actor.userId])).rows[0];
      if(!row)throw new WorkflowError(404,'Active saved question not found.');
      if(pubmedWatchQuery(row.content.question)!==b.query)throw new WorkflowError(409,'The approved query does not match this saved question. Reload and review it again.');
      const old=(await tx.query(`SELECT ${publicStatus} FROM private.research_watches WHERE question_id=$1 AND physician_id=$2`,[b.id,actor.userId])).rows[0];
      if(old){if(old.query!==b.query)throw new WorkflowError(409,'Unfollow the earlier query before changing it.');return old;}
      const count=(await tx.query('SELECT count(*)::int AS n FROM private.research_watches WHERE physician_id=$1',[actor.userId])).rows[0].n;
      if(count>=20)throw new WorkflowError(409,'You can follow up to 20 questions. Unfollow one first.');
      return (await tx.query(`INSERT INTO private.research_watches(question_id,physician_id,query) VALUES($1,$2,$3) RETURNING ${publicStatus}`,[b.id,actor.userId,b.query])).rows[0];
    });
  }
  if(action==='unfollow'){
    const b=parse(z.object({id,generation:id}).strict(),raw);
    return withActor(actor,async tx=>{await tx.query('DELETE FROM private.research_watches WHERE question_id=$1 AND physician_id=$2 AND generation=$3',[b.id,actor.userId,b.generation]);return {ok:true};});
  }
  if(action==='list'){
    const b=parse(z.object({cursor:cursor.optional()}).strict(),raw);
    return withActor(actor,async tx=>{
      const {rows}=await tx.query(`SELECT e.seq::text AS id,e.generation,e.pmid,e.kind,e.title,e.notices,e.detected_at,e.read_at,q.name AS question_name,w.query
        FROM private.research_watch_events e JOIN private.research_watches w USING(generation)
        JOIN public.practice_work_configs q ON q.id=w.question_id AND q.physician_id=w.physician_id
        WHERE w.physician_id=$1 AND ($2::bigint IS NULL OR e.seq<$2) ORDER BY e.seq DESC LIMIT 31`,[actor.userId,b.cursor??null]);
      const watches = (
        await tx.query(
          `SELECT w.generation,w.query,q.name,w.checked_through,
        (w.state='too_broad' OR coalesce(w.checked_through,w.start_day)<(now() AT TIME ZONE 'UTC')::date-2) AS behind,
        (SELECT count(*)::int FROM private.research_watch_events e WHERE e.generation=w.generation AND e.read_at IS NULL) AS unread
        FROM private.research_watches w JOIN public.practice_work_configs q ON q.id=w.question_id AND q.physician_id=w.physician_id
        WHERE w.physician_id=$1 ORDER BY behind DESC,unread DESC,q.name,w.generation LIMIT 20`,
          [actor.userId],
        )
      ).rows;
      return { watches, items: rows.slice(0, 30), nextCursor: rows.length > 30 ? rows[29]!.id : null };
    });
  }
  if(action==='mark-read'){
    const b=parse(z.object({id:cursor}).strict(),raw);
    return withActor(actor,async tx=>{const r=await tx.query(`UPDATE private.research_watch_events e SET read_at=coalesce(e.read_at,now()) FROM private.research_watches w
      WHERE e.seq=$1 AND e.generation=w.generation AND w.physician_id=$2 RETURNING e.read_at`,[b.id,actor.userId]);
      if(!r.rowCount)throw new WorkflowError(404,'Update not found.');return r.rows[0];});
  }
  throw new WorkflowError(400,'Unknown research watch action.');
}

// NLM recommends [crdt] for new citations (publication dates may be years older).
// Also look for revisions of OLDER matching records linked to a correction/retraction.
const noticeFilter='(haserratumin OR haserratumfor OR hasretractionin OR hasretractionof OR hasexpressionofconcernin OR hasexpressionofconcernfor OR hasupdatein OR hasupdateof OR "Published Erratum"[pt] OR "Retracted Publication"[pt] OR "Retraction of Publication"[pt] OR "Expression of Concern"[pt])';
export function watchTerm(w:Pick<Scan,'query'|'stream'|'start_day'|'scan_day'>){
  // Overlap two calendar days to catch late indexing. Deduplicate by PMID/notice, not page.
  const overlap=new Date(Date.parse(w.scan_day+'T00:00:00Z')-2*86400000).toISOString().slice(0,10);
  const range=[overlap>w.start_day?overlap:w.start_day,w.scan_day].map(s=>s.replaceAll('-','/')).join(':');
  return `(${w.query}) AND ${range}[${w.stream==='new'?'crdt':'lr'}]${w.stream==='notice'?' AND '+noticeFilter:''}`;
}
export function watchEvent(s:ResearchSource,stream:Stream){
  const notices=[...s.notices.filter(n=>/^(RIN|ROF|EIN|EFR|ECI|ECR|ECF|CRI|CRF|UIN|UOF):/.test(n)),
    ...s.publicationTypes.filter(t=>/erratum|retract|expression of concern|corrected and republished/i.test(t))].sort();
  const kind=notices.length||stream==='notice'?'notice':'new';
  return {pmid:s.pmid,title:s.title,kind,notices,fingerprint:kind==='new'?'first':digest(notices)};
}
const resultSchema=z.object({esearchresult:z.object({count:z.string().regex(/^\d+$/),idlist:z.array(z.string().regex(/^[1-9]\d{0,8}$/)).max(pageSize),errorlist:z.object({}).passthrough().optional()})});
export async function fetchWatchPage(w:Scan){
  const actor={userId:w.physician_id,email:''};
  return withProvider(actor,async()=>{
    // One shared fixed-host PubMed limiter across interactive and scheduled requests.
    const result=resultSchema.safeParse(JSON.parse(await retrieve('esearch',{term:watchTerm(w),retmode:'json',sort:'pub date',retstart:String(w.page_offset),retmax:String(pageSize)})));
    if(!result.success)throw new Error('Invalid watch result');
    const {idlist,count,errorlist}=result.data.esearchresult,total=Number(count);
    if(errorlist&&Object.values(errorlist).some(v=>Array.isArray(v)?v.length:!!v))throw new Error('Invalid watch search');
    if(total>broadLimit)return {broad:true,more:false,sources:[]};
    if(new Set(idlist).size!==idlist.length||idlist.length!==Math.min(pageSize,Math.max(0,total-w.page_offset)))throw new Error('Incomplete watch page');
    const sources=idlist.length?parseMedline(await retrieve('efetch',{id:idlist.join(','),rettype:'medline',retmode:'text'}),idlist):[];
    return {broad:false,more:w.page_offset+idlist.length<total,sources};
  });
}
export async function runResearchWatches(fetchPage=fetchWatchPage,onlyGeneration?:string){
  const due=(await withoutActor(tx=>tx.query<Scan>(`SELECT w.* FROM private.research_watches w JOIN public.practice_work_configs q
    ON q.id=w.question_id AND q.physician_id=w.physician_id WHERE q.kind='research-question' AND q.content->>'archived'='false'
    AND w.due_at<=now() AND w.scan_day < (now() AT TIME ZONE 'UTC')::date AND w.state<>'too_broad'
    AND ($1::uuid IS NULL OR w.generation=$1) ORDER BY w.due_at,w.generation LIMIT 8`,[onlyGeneration??null]))).rows;
  let checked=0,failed=0;
  for(const w of due){
    const token=[w.generation,w.scan_day,w.stream,w.page_offset];
    const guard='generation=$1 AND scan_day=$2::date AND stream=$3 AND page_offset=$4';
    try{
      // Don't send a query that was unfollowed while another page was running.
      if(!(await withoutActor(tx=>tx.query(`SELECT 1 FROM private.research_watches WHERE ${guard}`,token))).rowCount)continue;
      const page=await fetchPage(w);
      await withoutActor(async tx=>{
        if(!(await tx.query(`SELECT 1 FROM private.research_watches WHERE ${guard} FOR UPDATE`,token)).rowCount)return;
        if(page.broad){await tx.query("UPDATE private.research_watches SET state='too_broad' WHERE generation=$1",[w.generation]);return;}
        for(const source of page.sources){
          const e=watchEvent(source,w.stream);
          await tx.query(`INSERT INTO private.research_watch_events(generation,pmid,kind,fingerprint,title,notices)
            VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(generation,pmid,kind,fingerprint) DO NOTHING`,[w.generation,e.pmid,e.kind,e.fingerprint,e.title,e.notices]);
        }
        const done=!page.more&&w.stream==='notice';
        await tx.query(`UPDATE private.research_watches SET page_offset=$2,stream=$3,checked_through=CASE WHEN $4 THEN scan_day ELSE checked_through END,
          scan_day=scan_day + CASE WHEN $4 THEN 1 ELSE 0 END,due_at=now(),state='active' WHERE generation=$1`,
          [w.generation,page.more?w.page_offset+page.sources.length:0,page.more?w.stream:(done?'new':'notice'),done]);
      });
      checked++;
    }catch{
      // No query text, names, PMIDs or provider response in job logs. Never advance on failure.
      failed++;await withoutActor(tx=>tx.query(`UPDATE private.research_watches SET state='retrying',due_at=now()+interval '30 minutes' WHERE ${guard}`,token));
    }
  }
  return {checked,failed};
}
