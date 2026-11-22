import {test} from 'node:test';
import assert from 'node:assert/strict';
import {findOntarioProducts,pickerRequest} from './ontario-picker.js';
import type {OntarioIndex} from './ontario-formulary.js';
import {createDrugDirectory} from './drug-directory.js';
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
test('resolves an unlisted DIN to a complete human-drug presentation and retains the concentration denominator',async()=>{
  const make=(bad:boolean)=>createDrugDirectory(async input=>{
    const u=new URL(String(input)),part=u.pathname.split('/').filter(Boolean).at(-1);assert.equal(u.hostname,'health-products.canada.ca');
    const row=part==='drugproduct'?{drug_code:7,drug_identification_number:'00999999',brand_name:'Synthetic',class_name:'Human',number_of_ais:'1'}:
      part==='form'?{drug_code:7,pharmaceutical_form_name:'Solution'}:{drug_code:bad?9:7,ingredient_name:'Synthetic A',strength:'20',strength_unit:'mg',dosage_value:'5',dosage_unit:'mL'};
    return new Response(JSON.stringify([row]),{headers:{'Content-Type':'application/json'}});
  });
  assert.deepEqual(await make(false).presentation('00999999'),{din:'00999999',name:'Synthetic',strength:'Synthetic A 20 mg / 5 mL',form:'Solution',directoryVerified:true});
  assert.equal(await make(true).presentation('00999999'),null);assert.equal(await make(false).presentation('00000001'),null);
});
