import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {emptyEncounter,encounterPayload,followupText,replacementCandidate,sourceHash} from './encounter-model.js';
describe('encounter preparation — deterministic rules',()=>{
  it('replaces exactly once without fuzzy, case, accent or unit normalization',()=>{
    assert.equal(replacementCandidate('Take 0.5 mg daily','0.5 mg','1 mg').after,'Take 1 mg daily');
    assert.equal(replacementCandidate('Céphalées','Cephalees','Headache').eligible,false);
    assert.equal(replacementCandidate('not performed','performed','planned').after,'not planned');
    assert.equal(replacementCandidate('5 mg','0.5 mg','1 mg').eligible,false);
  });
  it('refuses repeated and overlapping matches',()=>{
    assert.equal(replacementCandidate('abc abc','abc','def').eligible,false);
    assert.equal(replacementCandidate('aaaa','aaa','bbb').eligible,false);
    assert.throws(()=>replacementCandidate('test','test','test'));
  });
  it('keeps old findings out of the generated follow-up insertion',()=>{
    const payload=emptyEncounter();payload.followup={priorId:randomUUID(),priorHash:'a'.repeat(64),since:'Patient reports change',findings:'Exam today',next:'Clinician plan'};
    const output=followupText(payload,'2026-01-01');assert.match(output,/prior record dated 2026-01-01/);assert.match(output,/Exam today/);assert.ok(!output.includes('normal'));
  });
  it('bounds agenda entries and rejects unknown fields and duplicate ids',()=>{
    const id=randomUUID(),row={id,label:'Concern',state:'open',outcome:''};
    assert.equal(encounterPayload.safeParse({...emptyEncounter(),agenda:[row,row]}).success,false);
    assert.equal(encounterPayload.safeParse({...emptyEncounter(),approved:true}).success,false);
    assert.equal(encounterPayload.safeParse({...emptyEncounter(),agenda:[{...row,state:'complete'}]}).success,false);
  });
  it('binds source freshness to addenda as well as note content',()=>{
    assert.notEqual(sourceHash({notes:'source'},[]),sourceHash({notes:'source'},[{body:'correction'}]));
  });
});
