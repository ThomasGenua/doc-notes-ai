import {it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import express from 'express';
type Manifest={revision:string;releases:{topicId:string;reviewRecord:string}[]};

it('serves the entire patient-free register without auth, updates after withdrawal, and rejects writes by the web role',
  {skip:!process.env.DATABASE_URL},async()=>{
  const db=await import('../db.js'), {guidanceRegisterRoutes}=await import('./guidance-register.js');
  const app=express();guidanceRegisterRoutes(app);
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/public/guidance-register';
  const topic='nonclinical-fixture-'+randomUUID(),review='PRIVATE_FIXTURE_REF';
  try {
    const insert=await db.withoutActor(tx=>tx.query(`INSERT INTO private.guidance_release_events(topic,decision,review_ref,digest,reviewed_on,expires_on)
      VALUES($1,'approve',$2,$3,'2026-01-01','2026-12-31') RETURNING revision`,[topic,review,'a'.repeat(64)]));
    const res=await fetch(url), approved=await res.json() as Manifest;
    assert.equal(res.status,200);assert.match(res.headers.get('cache-control')??'',/no-store/);
    assert.ok(approved.releases.some((r:{topicId:string;reviewRecord:string})=>r.topicId===topic && r.reviewRecord==='release-'+insert.rows[0].revision));
    assert.ok(!JSON.stringify(approved).includes(review));
    assert.equal((await fetch(url+'?topic=x')).status,400);
    await assert.rejects(db.withActor({userId:randomUUID(),email:'fixture@example.test'},tx=>
      tx.query("INSERT INTO private.guidance_release_events(topic,decision,review_ref) VALUES($1,'withdraw',$2)",[topic,review])),{code:'42501'});
    await db.withoutActor(tx=>tx.query("INSERT INTO private.guidance_release_events(topic,decision,review_ref) VALUES($1,'withdraw',$2)",[topic,review]));
    const withdrawn=await (await fetch(url)).json() as Manifest;assert.ok(BigInt(withdrawn.revision)>BigInt(approved.revision));
    assert.ok(!withdrawn.releases.some((r:{topicId:string})=>r.topicId===topic));
  } finally {
    await db.withoutActor(tx=>tx.query('DELETE FROM private.guidance_release_events WHERE topic=$1',[topic]));
    await new Promise<void>(resolve=>server.close(()=>resolve()));await db.pool.end();if(db.adminPool!==db.pool)await db.adminPool.end();
  }
});
