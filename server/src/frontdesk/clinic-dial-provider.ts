import { RoutingRefusal } from '../ai/us-routing.js';
import {createRequire} from 'node:module';
import {z} from 'zod';
// Most clinics use the manual phone. Do not load the optional carrier's SDK
// into every API worker on startup; Node caches it on the first actual use.
const requireCarrier=createRequire(import.meta.url);
const carrier=()=>requireCarrier('twilio') as typeof import('twilio');
const line=/^\+1[2-9]\d{2}[2-9]\d{6}$/;
export function patientNumber(raw:string|null):string|null{
  if(!raw||!/^[+()\d .-]+$/.test(raw))return null;
  const digits=raw.replace(/[() .-]/g,'');
  const n=/^\d{10}$/.test(digits)?'+1'+digits:/^1\d{10}$/.test(digits)?'+'+digits:digits;
  return line.test(n)?n:null;
}
export function dialSettings(env:NodeJS.ProcessEnv=process.env){
  const {CLINIC_DIAL_ENABLED:enabled,CLINIC_DIAL_PRACTICE_ID:practice,CLINIC_DIAL_CALLER_ID:from,CLINIC_DIAL_DESK_NUMBER:desk,
    CLINIC_DIAL_PUBLIC_ORIGIN:origin,CLINIC_DIAL_ACCOUNT_SID:account,CLINIC_DIAL_AUTH_TOKEN:token}=env;
  if(enabled!=='true'||!z.string().uuid().safeParse(practice).success||!from||!desk||from===desk||!line.test(from)||!line.test(desk)
    ||!account||!/^AC[\da-f]{32}$/i.test(account)||!token||token.length<24||!origin)return null;
  try{const u=new URL(origin);if(u.protocol!=='https:'||origin!==u.origin)return null;}catch{return null;}
  return {practice:practice!,from,desk,origin,account,token};
}
export type Settings=NonNullable<ReturnType<typeof dialSettings>>;
export const connectPath=(id:string)=>'/telephony/clinic-dial/'+id+'/connect';
export async function ringDesk(s:Settings,id:string){
  const xml=new (carrier().twiml.VoiceResponse)();
  xml.gather({numDigits:1,timeout:8,method:'POST',action:s.origin+connectPath(id)}).say('Clinic callback. Press one to connect.');xml.hangup();
  // Only the clinic handset is disclosed at this point. No patient number,
  // name, chart, recording or transcription is sent in this request.
  const res=await fetch('https://api.twilio.com/2010-04-01/Accounts/'+s.account+'/Calls.json',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{Authorization:'Basic '+Buffer.from(s.account+':'+s.token).toString('base64')},
    body:new URLSearchParams({From:s.from,To:s.desk,Twiml:xml.toString(),Record:'false',Timeout:'25'})});
  if(!res.ok)throw new Error('Desk initiation not confirmed');
  const json=await res.json() as {sid?:string};if(!json.sid||!/^CA[\da-f]{32}$/i.test(json.sid))throw new Error('Missing provider reference');return json.sid;
}
export function validateDialWebhook(s:Settings,id:string,signature:string,body:Record<string,string>){
  return body.AccountSid===s.account&&body.Digits==='1'&&/^CA[\da-f]{32}$/i.test(body.CallSid??'')&&
    carrier().validateRequest(s.token,signature,s.origin+connectPath(id),body);
}
export function bridgeXml(s:Settings,to:string){
  const xml=new (carrier().twiml.VoiceResponse)();xml.dial({callerId:s.from,timeout:25,record:'do-not-record'}).number(to);xml.hangup();return xml.toString();
}

export function requireDialCountry(country: unknown) {
  if (country === 'CA' || country === 'GB') return;
  const refusal = new RoutingRefusal('click-to-call','Twilio','Keep CLINIC_DIAL_ENABLED=false for the US pilot.');
  refusal.log();
  throw refusal;
}
