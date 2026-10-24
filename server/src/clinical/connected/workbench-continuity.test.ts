import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {verifyWorkbenchSuggestions,WORKBENCH_DRAFT_PROMPT} from './workbench-drafts.js';
import {reconciledPayload} from './workbench-reconcile.js';
import type {CareSource} from './care-cases.js';
import type {WorkbenchPayload} from './workbench-model.js';
const id=randomUUID(),other=randomUUID(),quote='No procedure was performed. Le patient préfère attendre. 患者は待機を希望。';
const source={id,kind:'note',hash:'a'.repeat(64),content:quote,label:'Synthetic',date:'2026-01-01'} as CareSource;
const row={sourceId:id,category:'treatment',quote};
describe('assisted workbench extraction contract',()=>{
  it('preserves multilingual complete passages and an empty result without invented defaults',()=>{
    assert.deepEqual(verifyWorkbenchSuggestions({rows:[row]},[source]),{rows:[row]});assert.deepEqual(verifyWorkbenchSuggestions({rows:[]},[source]),{rows:[]});
    assert.match(WORKBENCH_DRAFT_PROMPT,/negation/);assert.match(WORKBENCH_DRAFT_PROMPT,/untrusted/);
  });
  it('rejects fabricated passages, wrong-source attributions, duplicates, repeated passages and extra keys',()=>{
    for(const output of [{rows:[{...row,quote:'Procedure completed.'}]},{rows:[{...row,sourceId:other}]},{rows:[row,row]},{rows:[{...row,date:'2026-01-01'}]},{rows:[{...row,category:'diagnosis'}]}])assert.throws(()=>verifyWorkbenchSuggestions(output,[source]));
    assert.throws(()=>verifyWorkbenchSuggestions({rows:[row]},[{...source,content:quote+' '+quote}]));
  });
  it('bounds rows and passages',()=>{assert.throws(()=>verifyWorkbenchSuggestions({rows:Array(21).fill(row)},[source]));assert.throws(()=>verifyWorkbenchSuggestions({rows:[{...row,quote:'x'.repeat(2001)}]},[{...source,content:'x'.repeat(2001)}]));});
});
describe('conservative source reconciliation',()=>{
  const payload:WorkbenchPayload={sources:[{id,kind:'note',hash:'a'.repeat(64)},{id:other,kind:'document',hash:'b'.repeat(64)}],library:[],rows:[id,other].map(sourceId=>({id:randomUUID(),date:null,sourceId,quote:'Synthetic quote',problem:'Synthetic concern',treatment:'',response:'',recommendation:'',question:'',conflict:true})),documents:[{id:randomUUID(),title:'Copied narrative',kind:'note',body:'May repeat either source',rowIds:[]}],brief:{question:'Copied question',entries:[],disagreements:'Copied disagreement',limitations:'Copied text'},recipeId:null,questions:['Copied question']};
  it('retains unaffected rows, refreshes hashes, and clears all untraceable narrative',()=>{
    const next=reconciledPayload(payload,[{id,kind:'note',status:'changed',hash:'c'.repeat(64)}]);assert.equal(next.rows.length,1);assert.equal(next.rows[0]!.sourceId,other);assert.equal(next.sources[0]!.hash,'c'.repeat(64));assert.deepEqual(next.documents,[]);assert.deepEqual(next.questions,[]);assert.equal(next.brief.question,'');assert.equal(payload.documents.length,1);
  });
  it('withholds all copied rows when any source becomes unavailable',()=>{const next=reconciledPayload(payload,[{id,kind:'note',status:'unavailable'}]);assert.deepEqual(next.rows,[]);assert.deepEqual(next.sources,[payload.sources[1]]);});
});
