import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,type Server} from 'node:http';
import {randomUUID} from 'node:crypto';
describe('phone pairing HTTP authorization',{skip:!process.env.DATABASE_URL||!process.env.DATABASE_ADMIN_URL},()=>{
  let db:typeof import('../db.js'),server:Server,base:string,token:string,otherToken:string;
  const actor={userId:randomUUID(),email:`${randomUUID()}@test.local`},other={userId:randomUUID(),email:`${randomUUID()}@test.local`},patientId=randomUUID(),visitId=randomUUID();
  type Pair={id:string;participant:string;invite:string;code:string};
  let desktop:Pair,phone:Pair;
  const post=async(action:string,body:unknown,auth=token)=>fetch(`${base}/companion/${action}`,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:`Bearer ${auth}`}:{})},body:JSON.stringify(body)});
  before(async()=>{
    process.env.COMPANION_PAIRING_ENABLED='true';
    const {buildApp}=await import('../app.js'),{issueAccessToken}=await import('../auth/tokens.js');db=await import('../db.js');
    await db.withoutActor(async tx=>{for(const who of [actor,other])await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[who.userId,who.email]);await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Phone')",[patientId,actor.userId]);});
    token=await issueAccessToken(actor);otherToken=await issueAccessToken(other);server=createServer(buildApp());await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  });
  after(async()=>{if(server)await new Promise<void>(r=>server.close(()=>r()));await db?.withoutActor(async tx=>{await tx.query("SET LOCAL app.allow_destructive_purge='on'");await tx.query('DELETE FROM public.patients WHERE id=$1',[patientId]);await tx.query('DELETE FROM public.users WHERE id=ANY($1)',[[actor.userId,other.userId]]);});await db?.pool.end();if(db?.adminPool!==db?.pool)await db?.adminPool.end();});
  it('requires authentication, exact fields and an owned active chart',async()=>{
    assert.equal((await post('create',{patientId,visitId},'')).status,401);
    assert.equal((await post('create',{patientId,visitId,url:'https://untrusted.invalid'})).status,400);
    assert.equal((await post('create',{patientId,visitId},otherToken)).status,404);
    const r=await post('create',{patientId,visitId});assert.equal(r.status,200);desktop=await r.json() as Pair;
  });
  it('does not reveal patient identity to another account or accept replayed invitations',async()=>{
    assert.equal((await post('join',{invite:desktop.invite},otherToken)).status,404);
    const r=await post('join',{invite:desktop.invite});assert.equal(r.status,200);phone=await r.json() as Pair;assert.equal((phone as Pair&{identity:{first_name:string}}).identity.first_name,'Synthetic');
    assert.equal((await post('join',{invite:desktop.invite})).status,404);
    assert.equal((await post('approve',{id:desktop.id,role:'phone',participant:phone.participant,code:phone.code})).status,400);
  });
  it('rechecks chart access on heartbeat and revokes the whole pair if archived',async()=>{
    assert.equal((await post('approve',{id:desktop.id,role:'desktop',participant:desktop.participant,code:phone.code})).status,200);
    await db.withoutActor(tx=>tx.query('UPDATE public.patients SET archived_at=now() WHERE id=$1',[patientId]));
    const body={id:desktop.id,role:'phone',participant:phone.participant};assert.equal((await post('exchange',body)).status,404);
    await db.withoutActor(tx=>tx.query('UPDATE public.patients SET archived_at=NULL WHERE id=$1',[patientId]));
    assert.equal((await post('exchange',body)).status,404);
  });
  it('invalidates pairing if the patient identifiers change',async()=>{
    const d=await (await post('create',{patientId,visitId})).json() as Pair;
    await db.withoutActor(tx=>tx.query("UPDATE public.patients SET last_name='Changed synthetic identity' WHERE id=$1",[patientId]));
    assert.equal((await post('exchange',{id:d.id,role:'desktop',participant:d.participant})).status,409);
    assert.equal((await post('exchange',{id:d.id,role:'desktop',participant:d.participant})).status,404);
  });
  it('fails closed when disabled even with a valid authenticated request',async()=>{
    const {config}=await import('../config.js');config.COMPANION_PAIRING_ENABLED=false;
    assert.equal((await post('create',{patientId,visitId})).status,503);
    const r=await fetch(`${base}/companion/availability`,{headers:{Authorization:`Bearer ${token}`}});const availability=await r.json() as {enabled:boolean;developmentOnly:boolean;relay:boolean;iceServerCount:number;iceServers:unknown[];reason:string};
    assert.equal(availability.enabled,false);assert.equal(availability.developmentOnly,true);assert.equal(availability.relay,false);assert.equal(availability.iceServerCount,0);assert.deepEqual(availability.iceServers,[]);assert.match(availability.reason,/COMPANION_PAIRING_ENABLED/);
  });
});
