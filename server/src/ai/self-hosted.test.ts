import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer as httpsServer } from 'node:https';
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { resolveUsRoute } from './us-routing.js';
import { usChat } from './us-adapters.js';
import { privateAddress } from './self-hosted.js';

const env = {US_PHI_CHAT_PROVIDER:'self-hosted-openai',US_SELF_HOSTED_MODEL:'fixture', US_SELF_HOSTED_API_KEY:'synthetic-key'};
const resolve=(base:string,options:NodeJS.ProcessEnv={}) => resolveUsRoute('US','chat',{...env,...options,US_SELF_HOSTED_BASE_URL:base})!;
it('requires an explicit HTTP exception for non-loopback private endpoints',()=>{
  assert.throws(()=>resolve('http://100.64.1.2/v1'),/US_SELF_HOSTED_ALLOW_HTTP/);
  assert.equal(resolve('http://100.64.1.2/v1',{US_SELF_HOSTED_ALLOW_HTTP:'true'}).id,'self-hosted-openai');
  assert.equal(resolve('https://model.internal/v1').id,'self-hosted-openai');
  for (const addr of ['127.0.0.1','::1','100.112.0.1','192.168.1.8','fd00::1']) assert.equal(privateAddress(addr),true);
  for (const addr of ['8.8.8.8','2001:4860::1','169.254.169.254']) assert.equal(privateAddress(addr),false);
  for (const url of ['https://fixture:password@localhost/v1','https://localhost/v1?key=fixture','https://8.8.8.8/v1','file:///v1']) {
    assert.throws(()=>resolve(url),e=>e instanceof Error && !/password|synthetic-key/.test(e.message));
  }
  assert.throws(()=>resolve('https://model.internal/v1',{US_SELF_HOSTED_CA_FILE:'missing-test-file.pem'}),/US_SELF_HOSTED_CA_FILE/);
});
it('posts only to the configured model, applies bearer auth, and refuses redirects',async t=>{
  let attempts=0;
  const server=createServer((req,res)=>{
    assert.equal(req.url,'/v1/chat/completions');
    assert.equal(req.headers.authorization,'Bearer synthetic-key');
    attempts++;
    if (attempts===1) {res.setHeader('Content-Type','application/json');res.end('{"choices":[]}');}
    else {res.writeHead(307,{Location:'/other'});res.end();}
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const warn=t.mock.method(console,'warn',()=>{});
    const addr=server.address();
    assert.ok(addr && typeof addr !== 'string');
    const route=resolve(`http://127.0.0.1:${addr.port}/v1`);
    const call=()=>usChat(route,{model:'unused',messages:[{role:'user',content:'private synthetic prompt'}]},AbortSignal.timeout(2500));
    assert.equal((await call()).status,200);
    await assert.rejects(call());
    assert.equal(attempts,2);
    assert.match(JSON.stringify(warn.mock.calls.map(c=>c.arguments)),/plain HTTP/);
    assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(c=>c.arguments)),/synthetic|Bearer/);
  } finally {server.closeAllConnections(); await new Promise<void>(done=>server.close(()=>done()));}
});

const openssl = spawnSync('openssl',['version'],{stdio:'ignore'}).status === 0;
it('verifies the private HTTPS certificate with only the configured CA bundle', {skip:!openssl}, async()=>{
  const dir = await mkdtemp(join(process.cwd(),'.test-us-model-tls-'));
  const cert = join(dir,'model.pem'), key = join(dir,'model.key');
  try {
    const generated = spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
      '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{stdio:'ignore'});
    assert.equal(generated.status,0);
    let received=0;
    const server=httpsServer({cert:await readFile(cert),key:await readFile(key)},(req,res)=>{
      assert.equal(req.headers.authorization,'Bearer synthetic-key');
      received++;
      res.end('{"choices":[]}');
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    try {
      const addr=server.address();
      assert.ok(addr && typeof addr!=='string');
      const url=`https://127.0.0.1:${addr.port}/v1`;
      const call=(options:NodeJS.ProcessEnv)=>usChat(resolve(url,options),{model:'unused',messages:[]},AbortSignal.timeout(3000));
      await assert.rejects(call({}));
      assert.equal(received,0);
      assert.equal((await call({US_SELF_HOSTED_CA_FILE:cert})).status,200);
      assert.equal(received,1);
    } finally {server.closeAllConnections(); await new Promise<void>(done=>server.close(()=>done()));}
  } finally { await rm(dir,{recursive:true,force:true}); }
});
