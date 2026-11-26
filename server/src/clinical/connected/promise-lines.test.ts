import {test} from 'node:test';
import assert from 'node:assert/strict';
import {promiseLines} from './promise-lines.js';
test('finds exact explicit clinic commitments once and excludes attributed, conditional and patient work',()=>{
  const q='I’ll call Friday about the result.';
  assert.deepEqual(promiseLines([q,'Patient will call us.','We will call if symptoms return.','Patient said: “I will call.”','We will not call.','Consider referral.','I might refer.','Clinic already called.'].join('\n'),q,'en-CA').map(x=>x.quote),[q]);
  assert.deepEqual(promiseLines(q,null,'fr'),[]);
  assert.deepEqual(promiseLines('Patient:\nI will call the clinic.\nPlan:\nWe will request the record.',null,'en').map(x=>x.quote),['We will request the record.']);
  assert.deepEqual(promiseLines('Family reports: “Tomorrow is fine.\nI will call them.\nNo rush.”',null,null),[]);
});
