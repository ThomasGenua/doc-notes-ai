import {test} from 'node:test';
import assert from 'node:assert/strict';
import twilio from 'twilio';
import {dialSettings,patientNumber,validateDialWebhook,connectPath,bridgeXml} from './clinic-dial-provider.js';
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
