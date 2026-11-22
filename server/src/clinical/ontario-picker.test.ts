import {test} from 'node:test';
import assert from 'node:assert/strict';
import {findOntarioProducts,pickerRequest} from './ontario-picker.js';
import type {OntarioIndex} from './ontario-formulary.js';
const index:OntarioIndex={schema:1,edition:'test',effective:'2026-11-01',products:{
  '00123456':['Sample','5 mg','tab','listed',null],'00123457':['Sample','10 mg','tab','non-benefit',null]}};
test('local name lookup shows both identities without classifications or egress; only deliberate directory search uses the provider',async()=>{
  let calls=0;const directory={search:async(query:string)=>{calls++;assert.equal(query,'ingredient');return {partial:true,products:[{din:'00123457',brandName:'Sample'},{din:'00999999',brandName:'Unknown'},{din:'00123457',brandName:'Duplicate'}]};}};
  const now=new Date('2026-11-05T12:00Z');
  const a=await findOntarioProducts({query:'sam',source:'ontario'},index,directory,now);
  assert.deepEqual(a.items.map(p=>[p.din,p.strength]),[['00123456','5 mg'],['00123457','10 mg']]);assert.ok(a.items.every(p=>!('status' in p)));assert.equal(calls,0);
  const b=await findOntarioProducts({query:'ingredient',source:'directory'},index,directory,now);
  assert.equal(calls,1);assert.equal(b.partial,true);assert.deepEqual(b.items.map(p=>p.form),['tab','']);
  assert.equal((await findOntarioProducts({query:'sam',source:'ontario'},index,directory,new Date('2027-01-01'))).items.length,0);
  assert.equal(pickerRequest.safeParse({source:'directory',query:'sample',patientId:'private'}).success,false);
});
