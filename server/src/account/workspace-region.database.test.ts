import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';

test('regional settings and clinic decisions stay scoped to the signed-in actor', {
  skip: !(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY),
}, async t => {
  process.env.SIGN_IN_COUNTRY_HEADER = 'cf-ipcountry';
  const [{ buildApp }, db, { issueAccessToken }] = await Promise.all([
    import('../app.js'), import('../db.js'), import('../auth/tokens.js'),
  ]);
  const actors = Array.from({length:3}, () => {
    const userId = randomUUID();
    return { userId, email: userId + '@test.invalid' };
  });
  const [owner, member, outside] = actors;
  const tokens = await Promise.all(actors.map(issueAccessToken));
  const api = createServer(buildApp());
  await new Promise<void>(done => api.listen(0, '127.0.0.1', done));
  const address = api.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  t.after(async() => {
    try {
      await db.withoutActor(async tx => {
        await tx.query('DELETE FROM public.practices WHERE created_by=$1', [owner!.userId]);
        await tx.query('DELETE FROM public.users WHERE id=ANY($1)', [actors.map(a=>a.userId)]);
      });
    } finally {
      await new Promise<void>(done=>api.close(()=>done()));
      await db.pool.end();
      if(db.pool!==db.adminPool) await db.adminPool.end();
    }
  });
  await db.withoutActor(async tx => {
    for (const a of actors) {
      await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())',[a.userId,a.email]);
      await tx.query("INSERT INTO public.profiles(user_id,country) VALUES($1,'CA') ON CONFLICT(user_id) DO UPDATE SET country='CA'",[a.userId]);
    }
  });
  interface ApiResult {
    signInCountry?: string | null; preference?: string; practiceId?: string;
    practiceCountry?: string; profileCountry?: string; canRecord?: boolean;
    current?: { version:number; status:string } | null;
  }
  async function request(path:string, who:number, method='GET', body?:unknown, headers:Record<string,string>={}) {
    const response=await fetch(base+path,{method, headers:{authorization:'Bearer '+tokens[who],'content-type':'application/json',...headers},
      ...(body ? {body:JSON.stringify(body)} : {})});
    return {status:response.status, data:await response.json() as ApiResult,cache:response.headers.get('cache-control')};
  }
  const region='/account/workspace-region', partner='/clinical/connected/learning-partner/';
  const first=await request(region,0,'GET',undefined,{'cf-ipcountry':'us','x-vercel-ip-country':'GB'});
  assert.equal(first.status,200);
  assert.equal(first.data.signInCountry,'US');
  assert.equal(first.data.preference,'auto');
  assert.match(first.cache ?? '',/no-store/);
  const unmapped=await request(region,0,'GET',undefined,{'cf-ipcountry':'XX','x-vercel-ip-country':'GB'});
  assert.equal(unmapped.data.signInCountry,null);
  const change={previous:'auto',preference:'GB'};
  assert.equal((await request(region,0,'PUT',change)).data.preference,'GB');
  assert.equal((await request(region,0,'PUT',change)).status,200);
  assert.equal((await request(region,0,'PUT',{...change,preference:'US'})).status,409);
  assert.equal((await request(region,0,'PUT',{...change,userId:outside!.userId})).status,400);
  assert.equal((await request(region,2)).data.preference,'auto');
  assert.equal((await fetch(base+region)).status,401);
  // Some legacy accounts have an auth identity but no editable profile row.
  await db.withoutActor(tx=>tx.query('DELETE FROM public.profiles WHERE user_id=$1',[outside!.userId]));
  assert.equal((await request(region,2,'PUT',{previous:'CA',preference:'US'})).status,409);
  const repaired=await request(region,2,'PUT',{previous:'auto',preference:'US'});
  assert.equal(repaired.data.preference,'US');
  assert.equal(repaired.data.profileCountry,null);

  // Exercise the same atomic onboarding function used by a new UK practice.
  await db.withActor(owner!,tx=>tx.query(
    "SELECT public.complete_scribe_setup(false,'Fictional clinician',null,null,'GB','Fictional UK practice',null,'standard','mixed','soap','Europe/London')",
  ));
  const setting=await request(region,0,'PUT',{previous:'GB',preference:'practice'});
  assert.equal(setting.data.practiceCountry,'GB');
  assert.equal(setting.data.profileCountry,'GB');
  assert.equal((await request('/clinical/connected/research-deep/odb-badges',0,'POST',{terms:['sample'],province:'ON'})).status,403);
  const current=await request(partner+'current',0,'POST',{});
  assert.equal(current.status,200);
  assert.equal(current.data.canRecord,true);
  const clinicId=current.data.practiceId;
  assert.ok(clinicId);
  await db.withoutActor(tx=>tx.query("INSERT INTO public.practice_members(practice_id,user_id,role) VALUES($1,$2,'provider')",[clinicId,member!.userId]));
  const record={id:randomUUID(),practiceId:clinicId,country:'GB',previousVersion:0,decision:'approved',partner:'Synthetic reviewer',
    program:'Fixture activity',reference:'Synthetic written decision',conditions:'Fixture eligibility',startsOn:'2000-01-01',endsOn:'2001-12-31',confirmed:true};
  assert.equal((await request(partner+'record',2,'POST',record)).status,403);
  assert.equal((await request(partner+'record',1,'POST',record)).status,403);
  assert.equal((await request(partner+'record',0,'POST',{...record,country:'US'})).status,403);
  const writes=await Promise.all([request(partner+'record',0,'POST',record), request(partner+'record',0,'POST',record)]);
  assert.deepEqual(writes.map(r=>r.status),[200,200]);
  assert.equal(writes[0].data.current?.version,1);
  assert.equal(writes[0].data.current?.status,'expired');
  assert.equal((await request(partner+'record',0,'POST',{...record,conditions:'Changed request'})).status,409);
  const next={...record,id:randomUUID(),previousVersion:1,decision:'withdrawn',startsOn:null,endsOn:null};
  const race=await Promise.all([request(partner+'record',0,'POST',next),request(partner+'record',0,'POST',{...next,id:randomUUID()})]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const read=await request(partner+'current',1,'POST',{});
  assert.equal(read.data.current?.status,'withdrawn');
  assert.equal(read.data.canRecord,false);
  assert.equal((await request(partner+'current',2,'POST',{})).data.current,null);
  assert.equal((await db.withActor(outside!,tx=>tx.query('SELECT id FROM private.learning_partner_reviews WHERE practice_id=$1',[clinicId]))).rowCount,0);
  await db.withoutActor(tx=>tx.query('UPDATE public.practice_members SET is_active=false WHERE practice_id=$1 AND user_id=$2',[clinicId,member!.userId]));
  assert.equal((await request(partner+'current',1,'POST',{})).data.current,null);
});
