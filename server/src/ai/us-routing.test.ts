import assert from 'node:assert/strict';
import { it } from 'node:test';
import { allowedProviders, resolveUsRoute } from './us-routing.js';
import { usChat, usTranscribe, transcriptText } from './us-adapters.js';
import { pieceWav } from './wav-review.js';
import { flashModel } from './models.js';
import { gatewayUrl, anthropicModel } from './providers.js';

it('distinguishes an unset US list from an empty replacement list', () => {
  assert.deepEqual([...allowedProviders(undefined)], ['aws-bedrock','aws-transcribe','self-hosted-openai']);
  assert.deepEqual([...allowedProviders('')], []);
  assert.deepEqual([...allowedProviders(' aws-bedrock,aws-bedrock, ,openai-direct ')], ['aws-bedrock','openai-direct']);
});
for (const id of ['lovable','deepseek','ollama-cloud','deepgram','anthropic-direct','openai-direct','unrecognized']) {
  for (const operation of ['chat','transcription'] as const) it(`rejects ${id} for US ${operation} by default`, () => {
    assert.throws(() => resolveUsRoute('US',operation,{US_PHI_CHAT_PROVIDER:id,US_PHI_TRANSCRIBE_PROVIDER:id}),
      (e:Error) => e.message.includes('US_PHI_ALLOWED_PROVIDERS') && !/compliant|certified|HIPAA/i.test(e.message));
  });
}
it('requires a selected and configured adapter even with all legacy credentials present', () => {
  const env = { DEEPSEEK_API_KEY:'fake', ANTHROPIC_API_KEY:'fake', AI_GATEWAY_API_KEY:'fake', DEEPGRAM_API_KEY:'fake' };
  assert.throws(() => resolveUsRoute('US','chat',env), /unset/);
  assert.throws(() => resolveUsRoute('US','transcription',env), /unset/);
  assert.throws(() => resolveUsRoute('US','chat',{...env,US_PHI_CHAT_PROVIDER:'aws-bedrock'}), /US_PHI_AWS_REGION/);
  assert.throws(() => resolveUsRoute('US','chat',{US_PHI_CHAT_PROVIDER:'deepseek',US_PHI_ALLOWED_PROVIDERS:'deepseek'}), /no US adapter/);
});
for (const id of ['anthropic-direct','openai-direct','self-hosted-openai']) it(`uses only selected ${id} on failure`, async () => {
  const env = {US_PHI_CHAT_PROVIDER:id,US_PHI_ALLOWED_PROVIDERS:id, US_OPENAI_MODEL:'fixture',US_OPENAI_API_KEY:'fixture',
    US_ANTHROPIC_MODEL:'fixture',US_ANTHROPIC_API_KEY:'fixture',US_SELF_HOSTED_MODEL:'fixture',US_SELF_HOSTED_BASE_URL:'https://localhost/v1'};
  const route=resolveUsRoute('US','chat',env)!;
  let calls=0;
  const result=await usChat(route,{model:'legacy',messages:[{role:'user',content:'synthetic'}]},AbortSignal.timeout(1000),async (url,init)=>{
    calls++;
    assert.equal(init?.redirect,'error');
    assert.equal(JSON.parse(String(init?.body)).model,'fixture');
    assert.equal(new URL(String(url)).host, id==='anthropic-direct'?'api.anthropic.com':id==='openai-direct'?'api.openai.com':'localhost');
    return new Response(null,{status:503});
  });
  assert.equal(result.status,503);
  assert.equal(calls,1);
});
it('adapts regional Bedrock Converse text without reaching AWS',async()=>{
  const route=resolveUsRoute('US','chat',{US_PHI_CHAT_PROVIDER:'aws-bedrock',US_PHI_AWS_REGION:'us-east-1',US_BEDROCK_MODEL:'test.fixture'})!;
  const res=await usChat(route,{model:'legacy',messages:[{role:'system',content:'instruction'},{role:'user',content:'synthetic'}]},AbortSignal.timeout(1000),undefined,async(region,input)=>{
    assert.equal(region,'us-east-1');
    assert.equal(input.modelId,'test.fixture');
    assert.deepEqual(input.system,[{text:'instruction'}]);
    return {$metadata:{},output:{message:{role:'assistant',content:[{text:'example'}]}},stopReason:'end_turn',usage:{inputTokens:1,outputTokens:1,totalTokens:2},metrics:{latencyMs:1}};
  });
  assert.deepEqual(await res.json(),{choices:[{message:{content:'example'}}]});
});
it('sends PCM samples only to the Transcribe adapter and retains final results only',async()=>{
  const route=resolveUsRoute('US','transcription',{US_PHI_TRANSCRIBE_PROVIDER:'aws-transcribe',US_PHI_AWS_REGION:'us-east-2'})!;
  assert.equal(route.id,'aws-transcribe');
  const pcm=Buffer.alloc(640,1);
  const result=await usTranscribe('us-east-2',new Blob([new Uint8Array(pieceWav(pcm))]),'en',AbortSignal.timeout(1000),async(region,input)=>{
    assert.equal(region,'us-east-2');
    assert.equal(input.LanguageCode,'en-US');
    for await(const part of input.AudioStream!) assert.deepEqual(Buffer.from(part.AudioEvent!.AudioChunk!),pcm);
    return transcriptText({TranscriptResultStream:(async function*(){
      yield {TranscriptEvent:{Transcript:{Results:[{IsPartial:true,Alternatives:[{Transcript:'unfinished'}]},{IsPartial:false,Alternatives:[{Transcript:'fixture'}]}]}}};
    })()});
  });
  assert.equal(result,'fixture');
  await assert.rejects(usTranscribe('us-east-2',new Blob([new Uint8Array(pieceWav(pcm))]),'de',AbortSignal.timeout(1000),
    async()=>{assert.fail('Unsupported language reached provider');}),{name:'Error',message:''});
});
for (const country of ['CA','GB'] as const) it(`preserves ${country} legacy provider and model resolution`,()=>{
  const before=[gatewayUrl(),flashModel(),anthropicModel()];
  const env={US_PHI_CHAT_PROVIDER:'aws-bedrock',US_PHI_ALLOWED_PROVIDERS:''};
  assert.equal(resolveUsRoute(country,'chat',env),null);
  assert.equal(resolveUsRoute(country,'transcription',env),null);
  assert.deepEqual([gatewayUrl(),flashModel(),anthropicModel()],before);
});
