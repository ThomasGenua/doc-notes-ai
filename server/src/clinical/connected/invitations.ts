import { z } from 'zod';
import { withActor,withoutActor,type Actor } from '../../db.js';
import { id,parse,WorkflowError } from './shared.js';

export async function invitationAction(actor:Actor,action:string,raw:unknown) {
  const body=action==='options'?parse(z.object({}).strict(),raw):action==='create'
    ?parse(z.object({id,practiceId:id,email:z.string().trim().email().max(254).transform(v=>v.toLowerCase()),role:z.enum(['admin','provider','staff']),confirmed:z.literal(true)}).strict(),raw)
    :parse(z.object({id,confirmed:z.literal(true)}).strict(),raw);
  if(!['options','create','accept','decline','revoke'].includes(action))throw new WorkflowError(400,'Unknown invitation action.');
  return withActor(actor,async tx=>{
    await tx.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:actor.userId,role:'authenticated'})]);
    const row=action==='options'?(await tx.query('SELECT public.practice_invitation_options() AS data')).rows[0]
      :(await tx.query('SELECT public.practice_invitation_change($1,$2::jsonb) AS data',[action,JSON.stringify(body)])).rows[0];
    if(action==='options'){
      const data=row.data as {items:unknown[]};return {...data,items:data.items.slice(0,100),limited:data.items.length>100};
    }
    return row.data;
  });
}

/** The screen translates these word for word: src/lib/invitationProblem.ts. */
const REFUSED={
  closed:'This invitation has expired, was withdrawn or was already answered. Ask the clinic for a new one.',
  notYours:'This invitation is not for this account. Sign in with the email address it was sent to.',
  member:'This account is already a member of that clinic.',
  former:'You were removed from this clinic earlier, and a new invitation cannot bring you back. Ask the clinic’s owner to restore you on their Subscription screen.',
} as const;

/**
 * The same for the dashboard, with what the database refuses said so that the
 * person can act on it. All they were told was to reload the record.
 *
 * A former member's row is still there, switched off, and an invitation never
 * switches it back on: whoever ended the membership decides that.
 */
export async function answerInvitation(actor:Actor,action:string,raw:unknown) {
  try { return await invitationAction(actor,action,raw); }
  catch(error) {
    if(action!=='accept'&&action!=='decline')throw error;
    const {message,code}=error as {message?:string;code?:string};
    if(message==='invitation no longer pending'||message==='inviter no longer authorized')throw new WorkflowError(409,REFUSED.closed);
    if(message==='membership already exists')throw new WorkflowError(409,await wasRemoved(actor,raw)?REFUSED.former:REFUSED.member);
    if(code==='42501')throw new WorkflowError(404,REFUSED.notYours);
    throw error;
  }
}

async function wasRemoved(actor:Actor,raw:unknown):Promise<boolean> {
  const {rows}=await withoutActor(tx=>tx.query<{removed:boolean}>(
    `SELECT NOT m.is_active AS removed FROM public.practice_invitations i
       JOIN public.practice_members m ON m.practice_id=i.practice_id AND m.user_id=$2
      WHERE i.id=$1`,[(raw as {id:string}).id,actor.userId]));
  return rows[0]?.removed===true;
}
