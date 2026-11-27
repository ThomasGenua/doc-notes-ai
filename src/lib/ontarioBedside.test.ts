import {expect,it} from 'vitest';
import {bedsideCandidates,ontarioPathways} from './ontarioBedside';
import {lookupGuidance,guidanceDigest} from './canadianGuidance';
it('keeps program navigation link-only even during preview, and refuses extra patient qualifiers',async()=>{
  for(const p of ontarioPathways){
    expect(new URL(p.url).host).toBe('www.cancercareontario.ca');
    expect(await lookupGuidance(p.question,'2026-11-27',{preview:true})).toEqual({kind:'program',pathway:p});
    expect((await lookupGuidance(p.question+' with symptoms','2026-11-27')).kind).toBe('unanswered');
  }
});
it('requires a current release for the entire answer, including uncertainty and patient wording',async()=>{
  for(const t of bedsideCandidates){
    expect(t.editorialScope?.excludes).toBeTruthy();
    expect((await lookupGuidance(t.question,'2026-11-27')).kind).toBe('withheld');
    const r={topicId:t.id,sha256:await guidanceDigest(t),reviewRecord:'test-only',reviewedOn:'2026-11-27',expiresOn:'2026-11-28'};
    expect((await lookupGuidance(t.question,r.reviewedOn,{releases:[r]})).kind).toBe('reviewed');
    expect((await lookupGuidance(t.question,r.expiresOn,{releases:[r]})).kind).toBe('withheld');
    if(t.patientCard)expect((await lookupGuidance(t.question,r.reviewedOn,{releases:[r],topics:[{...t,patientCard:{...t.patientCard,unknown:'Edited'}}]})).kind).toBe('withheld');
  }
});
