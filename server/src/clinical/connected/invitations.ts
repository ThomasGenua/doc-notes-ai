import { z } from 'zod';
import { withActor,type Actor } from '../../db.js';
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
