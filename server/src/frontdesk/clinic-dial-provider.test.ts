import {test} from 'node:test';
import assert from 'node:assert/strict';
import twilio from 'twilio';
import {requireDialCountry,dialSettings,patientNumber,validateDialWebhook,connectPath,bridgeXml,ringDesk} from './clinic-dial-provider.js';
const s={from:'+14165550101',desk:'+14165550102',practice:'00000000-0000-4000-8000-000000000001',origin:'https://example.invalid',account:'AC'+'a'.repeat(32),token:'synthetic-token-long-enough-for-test'};
test('calling is off by default, with no client-supplied destination or extension',()=>{
  assert.equal(dialSettings({}),null);assert.equal(patientNumber('(416) 555-0133'),'+14165550133');
  for(const v of ['911','4165550133 x2','+441234567890',null])assert.equal(patientNumber(v),null);
  assert.match(bridgeXml(s,'+14165550133'),/do-not-record/);
});
test('signed clinic keypad confirmation is bound to the configured URL, account and call',()=>{
  const id=s.practice,body={AccountSid:s.account,CallSid:'CA'+'b'.repeat(32),Digits:'1'};
  const sign=twilio.getExpectedTwilioSignature(s.token,s.origin+connectPath(id),body);
  assert.ok(validateDialWebhook(s,id,sign,body));assert.ok(!validateDialWebhook(s,id,'',body));
  assert.ok(!validateDialWebhook(s,id,sign,{...body,Digits:'2'}));assert.ok(!validateDialWebhook(s,id,sign,{...body,CallSid:'CA'+'c'.repeat(32)}));
});
test('the first carrier request contains only clinic numbers, requires a keypad response and requests no recording',async t=>{
  const sid='CA'+'c'.repeat(32);
  const fake=t.mock.method(globalThis,'fetch',async (_url:string,init:RequestInit)=>{
    const form=init.body as URLSearchParams;assert.equal(form.get('To'),s.desk);assert.equal(form.get('From'),s.from);
    assert.equal(form.get('Record'),'false');assert.equal(init.redirect,'error');
    assert.deepEqual([...form.keys()].sort(),['From','Record','Timeout','To','Twiml']);
    const xml=form.get('Twiml')!;assert.match(xml,/<Gather /);assert.match(xml,/numDigits="1"/);
    assert.ok(xml.includes(s.origin+connectPath(s.practice)));assert.doesNotMatch(xml,/<Number>|<Dial|<Record/);
    return Response.json({sid});
  });
  assert.equal(await ringDesk(s,s.practice),sid);assert.equal(fake.mock.callCount(),1);
});

test('refuses US or unresolved practices before reserving or bridging a call',()=>{
  for (const country of ['US',undefined]) assert.throws(()=>requireDialCountry(country),/CLINIC_DIAL_ENABLED=false/);
  for (const country of ['CA','GB']) assert.doesNotThrow(()=>requireDialCountry(country));
});
