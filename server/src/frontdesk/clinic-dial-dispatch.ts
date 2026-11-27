import {adminPool} from '../db.js';
import {ringDesk,type Settings} from './clinic-dial-provider.js';

// Reserve in the caller's verified transaction first. An uncertain carrier
// response is never a reason to automatically ring the patient or retry.
export async function dispatchReservedCall(s:Settings,id:string,at:Date,ring=ringDesk){
  let sid:string;
  try{sid=await ring(s,id);}catch{
    await adminPool.query("UPDATE private.clinic_dial_attempts SET state='unknown' WHERE id=$1 AND state='reserved'",[id]);
    return {state:'unknown',requestedAt:at};
  }
  await adminPool.query("UPDATE private.clinic_dial_attempts SET state='desk_requested',provider_sid=$2 WHERE id=$1 AND state='reserved'",[id,sid]);
  return {state:'desk_requested',requestedAt:at};
}
