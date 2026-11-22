import {z} from 'zod';
import {withoutActor,type Actor} from '../../db.js';
import {practiceTransaction} from './practice-work.js';
import {digest,id,parse,WorkflowError,type Tx} from './shared.js';
import {parseMedline,retrieve,withProvider,type ResearchSource} from './research.js';

const pmid=z.string().regex(/^[1-9][0-9]{0,8}$/), hash=z.string().regex(/^[a-f0-9]{64}$/);
const owned="l.kind='playbook' AND public.workbench_provider(l.practice_id,l.physician_id)";
const current="l.approved AND NOT l.withdrawn AND l.content->>'reviewBy'>=public.clinic_today()::text";
const page=z.object({cursor:id.optional()}).strict();
type Protocol={id:string;name:string;version:number;hash:string;current:boolean};

export function sourceSnapshot(s:ResearchSource){
  // Track field changes without storing the abstract or the chart. PubMed metadata is not clinical interpretation.
  return {hash:s.hash,title:s.title,date:s.date,journal:s.journal,notices:s.notices,types:s.publicationTypes,
    authorsHash:digest(s.authors),abstractHash:digest(s.abstract)};
}
type Snapshot=ReturnType<typeof sourceSnapshot>;
type FetchSource=(owner:string,pmid:string)=>Promise<ResearchSource>;
const fromPubmed:FetchSource=(owner,pmid)=>withProvider({userId:owner,email:''},async()=>
  parseMedline(await retrieve('efetch',{id:pmid,rettype:'medline',retmode:'text'}),[pmid])[0]!);
async function allowed(tx:Tx,actor:Actor,protocolId:string,protocolHash:string,active=true){
  const r=await tx.query<Protocol>(`SELECT l.id,l.name,l.version,l.hash,(${current}) AS current FROM public.workbench_library l WHERE l.id=$1 AND l.hash=$2 AND l.physician_id=$3 AND ${owned} ${active?'AND '+current:''} FOR SHARE OF l`,[protocolId,protocolHash,actor.userId]);
  if(!r.rows[0])throw new WorkflowError(404,'Owned clinic protocol version is unavailable.');return r.rows[0];
}
function paged<T extends {id:string}>(rows:T[]){return {items:rows.slice(0,30),nextCursor:rows.length>30?rows[29]!.id:null};}
type Tracked={id:string;protocol_id:string;pmid:string;owner:string;baseline:Snapshot;latest:Snapshot};
export async function protocolReviewAction(actor:Actor,action:string,raw:unknown,fetchSource:FetchSource=fromPubmed){
  if(action==='protocols'){
    const b=parse(page,raw);
    return practiceTransaction(actor,async tx=>paged((await tx.query<Protocol>(`SELECT l.id,l.hash,l.name,l.version,(${current}) AS current
      FROM public.workbench_library l WHERE l.physician_id=$1 AND ${owned}
      AND ((${current}) OR EXISTS(SELECT 1 FROM private.protocol_source_links k WHERE k.protocol_id=l.id))
      AND ($2::uuid IS NULL OR l.id>$2) ORDER BY l.id LIMIT 31`,[actor.userId,b.cursor??null])).rows));
  }
  if(action==='queue'){
    const b=parse(page.extend({reviewed:z.boolean().default(false)}),raw);
    return practiceTransaction(actor,async tx=>paged((await tx.query(`SELECT t.*,l.name,l.version,l.hash AS protocol_hash,l.physician_id AS owner_id FROM private.protocol_review_tasks t
      JOIN public.workbench_library l ON l.id=t.protocol_id WHERE l.physician_id=$1 AND ${owned} AND (t.reviewed_at IS NOT NULL)=$2
      AND ($3::uuid IS NULL OR t.id>$3) ORDER BY t.id LIMIT 31`,[actor.userId,b.reviewed,b.cursor??null])).rows as {id:string}[]));
  }
  if(action==='review'){
    const b=parse(z.object({id,revision:z.number().int().positive(),confirmed:z.literal(true)}).strict(),raw);
    return practiceTransaction(actor,async tx=>{
      const r=await tx.query(`UPDATE private.protocol_review_tasks t SET reviewed_at=now() FROM public.workbench_library l
        WHERE t.id=$1 AND t.revision=$2 AND t.reviewed_at IS NULL AND l.id=t.protocol_id AND l.physician_id=$3 AND ${owned} RETURNING t.id`,[b.id,b.revision,actor.userId]);
      if(!r.rowCount)throw new WorkflowError(409,'Review is unavailable or changed. Reload the queue.');return {ok:true};
    });
  }
  const version=z.object({protocolId:id,protocolHash:hash}).strict();
  if(action==='version'){
    const b=parse(version,raw);
    return practiceTransaction(actor,async tx=>{
      const v=await allowed(tx,actor,b.protocolId,b.protocolHash,false);
      if(!v.current)return {current:false,body:null};
      const row=(await tx.query("SELECT content->>'body' AS body FROM public.workbench_library WHERE id=$1 AND hash=$2 AND physician_id=$3",[b.protocolId,b.protocolHash,actor.userId])).rows[0];
      return {current:true,body:row?.body??null};
    });
  }
  if(action==='links'){
    const b=parse(version,raw);return practiceTransaction(actor,async tx=>{await allowed(tx,actor,b.protocolId,b.protocolHash,false);
      return (await tx.query('SELECT id,pmid,baseline,latest,checked_at,retrying FROM private.protocol_source_links WHERE protocol_id=$1 ORDER BY pmid',[b.protocolId])).rows;});
  }
  if(action==='unlink'){
    const b=parse(version.extend({linkId:id,confirmed:z.literal(true)}),raw);
    return practiceTransaction(actor,async tx=>{await allowed(tx,actor,b.protocolId,b.protocolHash,false);
      await tx.query('DELETE FROM private.protocol_source_links WHERE id=$1 AND protocol_id=$2',[b.linkId,b.protocolId]);return {ok:true};});
  }
  if(action!=='preview'&&action!=='link')throw new WorkflowError(400,'Unknown protocol source action.');
  const schema=version.extend({pmid,confirmed:z.literal(true)}),b=action==='preview'?parse(schema,raw):parse(schema.extend({sourceHash:hash}),raw);
  await practiceTransaction(actor,tx=>allowed(tx,actor,b.protocolId,b.protocolHash));
  const source=await fetchSource(actor.userId,b.pmid);
  if(source.pmid!==b.pmid)throw new WorkflowError(502,'PubMed did not return the requested source.');
  const snapshot=sourceSnapshot(source);
  return practiceTransaction(actor,async tx=>{
    await allowed(tx,actor,b.protocolId,b.protocolHash);
    if(!('sourceHash' in b))return {pmid:source.pmid,snapshot};
    if(snapshot.hash!==b.sourceHash)throw new WorkflowError(409,'Source changed. Preview this PMID again.');
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',['protocol-sources:'+b.protocolId]);
    const existing=(await tx.query('SELECT pmid FROM private.protocol_source_links WHERE protocol_id=$1',[b.protocolId])).rows;
    if(existing.some(r=>r.pmid===b.pmid))return {ok:true};
    if(existing.length>=10)throw new WorkflowError(409,'A protocol version can track up to ten sources.');
    await tx.query('INSERT INTO private.protocol_source_links(protocol_id,pmid,baseline,latest) VALUES($1,$2,$3::jsonb,$3::jsonb)',[b.protocolId,b.pmid,JSON.stringify(snapshot)]);return {ok:true};
  });
}

export async function runProtocolSourceReviews(fetchSource:FetchSource=fromPubmed,onlyLink?:string){
  const scan=`SELECT k.id,k.pmid,k.protocol_id,k.baseline,k.latest,l.physician_id AS owner FROM private.protocol_source_links k
    JOIN public.workbench_library l ON l.id=k.protocol_id WHERE ${owned} AND ${current} AND k.due_at<=now()`;
  const due=(await withoutActor(tx=>tx.query<Tracked>(scan+' AND ($1::uuid IS NULL OR k.id=$1) ORDER BY k.due_at,k.id LIMIT 8',[onlyLink??null]))).rows;
  let checked=0,failed=0;
  for(const link of due){
    try{
      if(!(await withoutActor(tx=>tx.query(scan+' AND k.id=$1',[link.id]))).rowCount)continue;
      const record=await fetchSource(link.owner,link.pmid);
      if(record.pmid!==link.pmid)throw new Error('Mismatched source.');
      const next=sourceSnapshot(record);
      await withoutActor(async tx=>{
        // Serialize distinct changed PMIDs into one open task; never revive an unlinked or withdrawn source.
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',['protocol-sources:'+link.protocol_id]);
        const old=(await tx.query<Tracked>(scan+' AND k.id=$1 FOR UPDATE OF k FOR SHARE OF l',[link.id])).rows[0];
        if(!old||old.latest.hash!==link.latest.hash)return;
        if(old.latest.hash!==next.hash){
          const task=(await tx.query('SELECT id,changes FROM private.protocol_review_tasks WHERE protocol_id=$1 AND reviewed_at IS NULL FOR UPDATE',[link.protocol_id])).rows[0];
          const prior=task?.changes[link.pmid];
          const changed={cited:old.baseline,from:prior?.from??old.latest,to:next,...(prior?{intermediate:old.latest}:{})};
          if(task)await tx.query('UPDATE private.protocol_review_tasks SET changes=changes || $2::jsonb,revision=revision+1,updated_at=now() WHERE id=$1',[task.id,JSON.stringify({[link.pmid]:changed})]);
          else await tx.query('INSERT INTO private.protocol_review_tasks(protocol_id,changes) VALUES($1,$2::jsonb)',[link.protocol_id,JSON.stringify({[link.pmid]:changed})]);
        }
        await tx.query("UPDATE private.protocol_source_links SET latest=$2::jsonb,checked_at=now(),due_at=now()+interval '1 day',retrying=false WHERE id=$1",[link.id,JSON.stringify(next)]);checked++;
      });
    }catch{
      failed++;await withoutActor(tx=>tx.query("UPDATE private.protocol_source_links SET due_at=now()+interval '30 minutes',retrying=true WHERE id=$1 AND latest->>'hash'=$2 AND due_at<=now()",[link.id,link.latest.hash]));
    }
  }
  return {checked,failed};
}
