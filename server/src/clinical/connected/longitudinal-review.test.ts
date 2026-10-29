import {it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {discrepancies,treatmentResponse,validateLongitudinal,retainLongitudinal,type LongitudinalPayload} from './longitudinal-review.js';
import type {CareSource} from './care-cases.js';
const a:CareSource={id:randomUUID(),kind:'note',label:'First',date:null,hash:'a'.repeat(64),content:'Synthetic plan recorded last month.'},b:CareSource={...a,id:randomUUID(),kind:'checkin',content:'Patient reports a different actual use.'};
const row=()=>({id:randomUUID(),topic:'Reported use differs',left:{sourceId:a.id,quote:a.content,context:'historical' as const,eventOn:null},right:{sourceId:b.id,quote:b.content,context:'reported' as const,eventOn:null},status:'pending' as const,resolution:'',followupItemId:null});
it('requires two different sources and exact unambiguous quotes',()=>{
  const p:LongitudinalPayload={items:[],discrepancies:[row()]};validateLongitudinal('discrepancy',p,[a,b],false);
  assert.throws(()=>validateLongitudinal('discrepancy',p,[a,{...b,content:b.content+b.content}],false),/unambiguous/);
  const same=row();same.right.sourceId=a.id;assert.throws(()=>validateLongitudinal('discrepancy',{...p,discrepancies:[same]},[a,b],false),/different/);
  assert.throws(()=>validateLongitudinal('discharge',p,[a,b],false),/matching/);
});
it('cannot close pending or unresolved discrepancies without a resolved follow-up',()=>{
  const d=discrepancies.parse([row()])[0]!,p:LongitudinalPayload={items:[],discrepancies:[d]};
  assert.throws(()=>validateLongitudinal('discrepancy',p,[a,b],true),/Review every/);
  d.status='unresolved';d.resolution='Confirm with patient';assert.throws(()=>validateLongitudinal('discrepancy',p,[a,b],true),/follow-up/);
  d.followupItemId=randomUUID();p.items=[{id:d.followupItemId,decision:'done'}];validateLongitudinal('discrepancy',p,[a,b],true);
  assert.throws(()=>retainLongitudinal(p,{items:[],discrepancies:[]}),/Retain/);
});
it('requires outcome and an explicit explanation for absent treatment follow-up',()=>{
  const r=treatmentResponse.parse({change:'Recorded synthetic change',startedOn:'2026-10-01',sourceId:a.id,quote:a.content,question:'What happened afterwards?',observations:[],conclusion:'',missingFollowup:''});
  const p={items:[],treatmentResponse:r};validateLongitudinal('response',p,[a],false);
  assert.throws(()=>validateLongitudinal('response',p,[a],true),/outcome/);
  r.conclusion='Unable to assess';r.missingFollowup='No follow-up source yet';validateLongitudinal('response',p,[a],true);
  assert.equal(treatmentResponse.safeParse({...r,startedOn:'2026-02-30'}).success,false);
});
