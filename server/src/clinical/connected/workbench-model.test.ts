import {it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {documentCandidates,exactPassage,libraryContent,stepBlockers,stepHash,validateWorkbench,workbenchPayload,type LibraryItem,type WorkbenchPayload} from './workbench-model.js';
import type {CareSource as AllCareSource} from './care-cases.js';
import {comparisonText,type StudyComparison} from './research-comparison-model.js';
type CareSource=Omit<AllCareSource,'kind'>&{kind:Exclude<AllCareSource['kind'],'checkin'>};
const source:CareSource={id:randomUUID(),kind:'note',hash:'a'.repeat(64),label:'Synthetic',date:null,content:'No procedure was performed. Review at the next visit.'};
function fixture():WorkbenchPayload{return {sources:[{id:source.id,kind:source.kind,hash:source.hash}],library:[],rows:[{id:randomUUID(),date:null,problem:'Synthetic observation',treatment:'',response:'',recommendation:'',question:'',conflict:false,sourceId:source.id,quote:'No procedure was performed.'}],documents:[],brief:{question:'',entries:[],disagreements:'',limitations:''},recipeId:null,questions:[]};}
const content={body:'Synthetic permitted instructions.',sourceUrl:'https://example.test/reference',revision:'v1',province:'Ontario',owner:'Synthetic clinic',publishedOn:'2026-01-01',reviewBy:'2099-01-01',approvalReference:'Synthetic approval',permissionConfirmed:true as const,noPatientData:true as const,steps:['review','documents','evidence','consultation'] as const,requiredSources:['note'] as const};
const recipe:LibraryItem={id:randomUUID(),kind:'recipe',name:'Synthetic recipe',hash:'b'.repeat(64),version:1,content:{...content,steps:[...content.steps],requiredSources:[...content.requiredSources]}};
it('binds saved structured comparisons to their exact human-readable snapshot and canonical source links',()=>{
  const rows:StudyComparison[]=[{pmid:'123',title:'Synthetic',url:'https://pubmed.ncbi.nlm.nih.gov/123/',hash:'a'.repeat(64),cells:{population:{value:'Synthetic adults',quote:'Adults were observed.'}}}];
  const value={...recipe.content,steps:[],body:comparisonText(rows),studyComparison:rows};assert.equal(libraryContent.safeParse(value).success,true);
  for(const bad of [{...value,body:'Different text'},{...value,studyComparison:[...rows,...rows]},{...value,studyComparison:[{...rows[0],url:'https://evil.test/123/'}]},{...value,studyComparison:[{...rows[0],cells:{population:{value:'Observation',quote:''}}}]}])assert.equal(libraryContent.safeParse(bad).success,false);
});
it('validates bounded structured fields and rejects unknown commands, duplicate rows and invalid dates',()=>{
  const p=fixture();assert.equal(workbenchPayload.safeParse(p).success,true);
  for(const invalid of [{...p,execute:'send'},{...p,rows:[...p.rows,...p.rows]},{...p,rows:[{...p.rows[0],date:'2026-02-30'}]}])assert.equal(workbenchPayload.safeParse(invalid).success,false);
  assert.equal(libraryContent.safeParse({...recipe.content,steps:['send']}).success,false);
});
it('rejects invented and ambiguous evidence but preserves exact multilingual and negated passages',()=>{
  for(const quote of ['No procedure was performed.','Aucun acte effectué.','未実施です。']){exactPassage(quote,quote);assert.throws(()=>exactPassage(`${quote} ${quote}`,quote),{status:422});}
  assert.throws(()=>exactPassage(source.content,'Procedure was performed.'),{status:422});
});
it('validates every row and linked draft against selected source and row IDs',()=>{
  const p=fixture();validateWorkbench(p,[source],[]);assert.throws(()=>validateWorkbench(p,[],[]));
  p.documents=[{id:randomUUID(),kind:'note',title:'Draft',body:'',rowIds:[randomUUID()]}];assert.throws(()=>validateWorkbench(p,[source],[]));
});
it('does not conflate missing fields with negative findings or resolve conflict flags',()=>{
  const p=fixture();p.rows[0]!.conflict=true;p.rows[0]!.question='Unresolved question';p.documents=[{id:randomUUID(),kind:'note',title:'Draft',body:'',rowIds:[p.rows[0]!.id]}];
  const result=documentCandidates(p)[p.documents[0]!.id]!;assert.match(result.text,/Not recorded — not a negative finding/);assert.match(result.text,/Yes — unresolved/);assert.match(result.text,/No procedure was performed/);
  assert.deepEqual(stepBlockers(p,recipe,0,{},{}),[]);assert.equal(p.rows[0]!.conflict,true);
});
it('changes every dependent draft hash but leaves unrelated draft text unchanged',()=>{
  const p=fixture();p.documents=[{id:randomUUID(),kind:'note',title:'A',body:'',rowIds:[p.rows[0]!.id]},{id:randomUUID(),kind:'referral',title:'B',body:'',rowIds:[p.rows[0]!.id]},{id:randomUUID(),kind:'instructions',title:'C',body:'Keep wording',rowIds:[]}];
  const before=documentCandidates(p);p.rows[0]!.response='A documented response';const after=documentCandidates(p);
  for(const d of p.documents.slice(0,2))assert.notEqual(before[d.id]!.hash,after[d.id]!.hash);assert.equal(before[p.documents[2]!.id]!.text,after[p.documents[2]!.id]!.text);
});
it('requires earlier steps, required inputs, applied drafts and exact approvals',()=>{
  const p=fixture();assert.ok(stepBlockers(p,recipe,1,{},{}).length);p.documents=[{id:randomUUID(),kind:'note',title:'A',body:'',rowIds:[p.rows[0]!.id]}];
  const prepared=documentCandidates(p),doc=p.documents[0]!;const approvals={'step:0':stepHash(p,0),[doc.id]:prepared[doc.id]!.hash};
  assert.deepEqual(stepBlockers(p,recipe,1,prepared,approvals),[]);p.rows[0]!.response='Changed';assert.ok(stepBlockers(p,recipe,1,prepared,approvals).length);
});
it('keeps external evidence separate and validates exact citations to evidence-only library entries',()=>{
  const p=fixture();p.brief={question:'Synthetic question',entries:[{id:randomUUID(),libraryId:recipe.id,quote:recipe.content.body,summary:'Manual summary'}],disagreements:'None identified in selected excerpts',limitations:'Selected excerpts only'};
  assert.throws(()=>validateWorkbench(p,[source],[recipe]),{status:422});validateWorkbench(p,[source],[{...recipe,kind:'evidence'}]);
});
