import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {withActor,type Actor} from '../../db.js';
import {audit,chart,confirmedPatientIdentity,digest,id,parse,patientIdentity,patientIdentityHash,WorkflowError,writing,type Tx} from './shared.js';
import {readSources,sourceHash} from './sources.js';
import type {DocumentActionItem} from './document-actions.js';
const base=z.object({patientId:id,reviewId:id,actionId:id});
async function reviewedMessage(tx:Tx,actor:Actor,patientId:string,reviewId:string,actionId:string){
  await chart(tx,actor,patientId);
  const review=(await tx.query<{document_id:string;source_hash:string;actions:DocumentActionItem[]}>("SELECT r.document_id,r.source_hash,r.actions FROM public.document_action_reviews r JOIN public.patient_documents d ON d.id=r.document_id AND d.patient_id=r.patient_id AND d.physician_id=r.physician_id WHERE r.id=$1 AND r.patient_id=$2 AND r.physician_id=$3 AND r.state='applied' AND d.withdrawn_at IS NULL FOR SHARE OF r,d",[reviewId,patientId,actor.userId])).rows[0];
  const item=review?.actions.find(item=>item.id===actionId&&item.kind==='message'&&item.decision==='approve');
  if(!review||!item)throw new WorkflowError(404,'Approved message draft not found.');
  return {review,item};
}
async function releaseStatus(tx:Tx,actor:Actor,reviewId:string,actionId:string){
  return (await tx.query(`SELECT r.id,r.message_id,m.subject,m.content,m.created_at AS sent_at,m.read_at,
    (SELECT min(reply.created_at) FROM public.portal_messages reply WHERE reply.reply_to_message_id=m.id AND reply.sender_type='patient' AND reply.patient_id=m.patient_id AND reply.physician_id=m.physician_id) AS replied_at
    FROM public.document_message_releases r JOIN public.portal_messages m ON m.id=r.message_id
    WHERE r.review_id=$1 AND r.action_id=$2 AND r.physician_id=$3`,[reviewId,actionId,actor.userId])).rows[0]??null;
}
export async function documentMessageAction(actor:Actor,action:string,raw:unknown){
  if(action==='prepare'){
    const body=parse(base.strict(),raw);
    return withActor(actor,async tx=>{
      const {review,item}=await reviewedMessage(tx,actor,body.patientId,body.reviewId,body.actionId);
      const patient=await patientIdentity(tx,actor,body.patientId);
      const accounts=(await tx.query('SELECT id,email FROM public.patient_portal_accounts WHERE patient_id=$1 AND is_active=true ORDER BY id',[body.patientId])).rows;
      const release=await releaseStatus(tx,actor,body.reviewId,body.actionId);
      let sourceCurrent=false;
      if(!release){try{sourceCurrent=sourceHash(await readSources(tx,actor,body.patientId,[{id:review.document_id,kind:'document'}]))===review.source_hash;}catch(error){if(!(error instanceof WorkflowError))throw error;}}
      const composer=(await tx.query('SELECT subject,content,version FROM public.document_message_drafts WHERE review_id=$1 AND action_id=$2 AND physician_id=$3',[body.reviewId,body.actionId,actor.userId])).rows[0]??null;
      return {patient,patientIdentityHash:patientIdentityHash(patient),portalAccountIds:accounts.map(row=>row.id),portalAccounts:accounts,portalAccessHash:digest(accounts),draft:item,composer,sourceHash:review.source_hash,sourceCurrent,release};
    });
  }
  if(!['send','save'].includes(action))throw new WorkflowError(400,'Unknown document message action.');
  const body=parse(base.extend({mutationId:id,version:z.number().int().nonnegative(),sourceHash:z.string().length(64),patientIdentityHash:z.string().length(64),portalAccountIds:z.array(id).max(20),portalAccessHash:z.string().length(64),
    subject:z.string().trim().min(1).max(200),content:z.string().trim().min(1).max(3000),recipientConfirmed:z.boolean(),contentConfirmed:z.boolean()}).strict(),raw);
  if(action==='send'&&(!body.recipientConfirmed||!body.contentConfirmed||!body.portalAccountIds.length))throw new WorkflowError(400,'Confirm the current portal recipient and final wording.');
  return withActor(actor,async tx=>{
    const {review}=await reviewedMessage(tx,actor,body.patientId,body.reviewId,body.actionId);await writing(tx);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`document-message:${body.reviewId}:${body.actionId}`]);
    const requestHash=digest({action,body});
    const prior=(await tx.query('SELECT id,request_hash FROM public.document_message_releases WHERE review_id=$1 AND action_id=$2 AND physician_id=$3',[body.reviewId,body.actionId,actor.userId])).rows[0];
    if(prior){if(prior.id!==body.mutationId||prior.request_hash!==requestHash)throw new WorkflowError(409,'This draft was already sent. Refresh its delivery record; do not send a second copy.');return {release:await releaseStatus(tx,actor,body.reviewId,body.actionId)};}
    const saved=(await tx.query('SELECT version,mutation_id,request_hash FROM public.document_message_drafts WHERE review_id=$1 AND action_id=$2 AND physician_id=$3 FOR UPDATE',[body.reviewId,body.actionId,actor.userId])).rows[0];
    if(action==='save'&&saved?.mutation_id===body.mutationId){if(saved.request_hash!==requestHash)throw new WorkflowError(409,'This retry ID names different draft content.');return {version:saved.version};}
    if((saved?.version??0)!==body.version)throw new WorkflowError(409,'Another session changed this message draft. Reload before continuing.');
    if(action==='save'){
      if(review.source_hash!==body.sourceHash)throw new WorkflowError(409,'The source review changed.');
      const draft=(await tx.query(`INSERT INTO public.document_message_drafts(id,physician_id,patient_id,review_id,action_id,subject,content,mutation_id,request_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(review_id,action_id) DO UPDATE SET subject=$6,content=$7,version=document_message_drafts.version+1,mutation_id=$8,request_hash=$9,updated_at=now() RETURNING id,version`,[randomUUID(),actor.userId,body.patientId,body.reviewId,body.actionId,body.subject,body.content,body.mutationId,requestHash])).rows[0];
      await audit(tx,actor,body.patientId,'document_message_draft_saved',draft.id);return {version:draft.version};
    }
    await confirmedPatientIdentity(tx,actor,body.patientId,body.patientIdentityHash);
    const accounts=(await tx.query('SELECT id,email FROM public.patient_portal_accounts WHERE patient_id=$1 AND is_active=true ORDER BY id FOR SHARE',[body.patientId])).rows;
    if(digest(accounts)!==body.portalAccessHash||JSON.stringify(accounts.map(row=>row.id))!==JSON.stringify([...body.portalAccountIds].sort()))throw new WorkflowError(409,'Portal access changed. Review the recipient again before sending.');
    await tx.query('SELECT id FROM public.patient_documents WHERE id=$1 AND patient_id=$2 AND physician_id=$3 FOR SHARE',[review.document_id,body.patientId,actor.userId]);
    await tx.query('SELECT id FROM public.document_text_reviews WHERE document_id=$1 AND physician_id=$2 FOR SHARE',[review.document_id,actor.userId]);
    const sources=await readSources(tx,actor,body.patientId,[{id:review.document_id,kind:'document'}]);
    if(body.sourceHash!==review.source_hash||sourceHash(sources)!==review.source_hash)throw new WorkflowError(409,'The source changed. Review the current document and create a new approved draft.');
    const messageId=randomUUID();
    await tx.query("INSERT INTO public.portal_messages(id,patient_id,physician_id,sender_type,subject,content) VALUES($1,$2,$3,'physician',$4,$5)",[messageId,body.patientId,actor.userId,body.subject,body.content]);
    await tx.query('INSERT INTO public.document_message_releases(id,physician_id,patient_id,review_id,action_id,message_id,source_hash,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[body.mutationId,actor.userId,body.patientId,body.reviewId,body.actionId,messageId,review.source_hash,requestHash]);
    await audit(tx,actor,body.patientId,'document_message_sent',body.mutationId,{review_id:body.reviewId,message_id:messageId});
    return {release:await releaseStatus(tx,actor,body.reviewId,body.actionId)};
  });
}
