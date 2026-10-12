import { describe,it,expect } from 'vitest';
import { checkEvidence,normalizeClaims,type GroundedClaim } from './grounding';
import { buildReviewSources } from './reviewSources';
import { buildFindings } from './reviewFindings';
const claim:GroundedClaim={text:'The patient reports taking Drug A 5 mg',section:'subjective',status:'intake',evidence:'Drug A 5 mg'};
describe('patient-reported evidence',()=>{
  it('keeps intake separate from recording and clinical findings',()=>{
    const checked=checkEvidence([claim],{transcript:'No medication discussed',intake:{medications:'I take Drug A 5 mg'}});
    expect(checked[0]).toMatchObject({status:'intake',evidenceVerified:true});
    const sources=buildReviewSources({transcript:'No medication discussed',intake:{intakeId:'i',submittedAt:'2026-10-01',answers:{medications:'I take Drug A 5 mg'}}});
    const finding=buildFindings(checked,[],sources,claim.text)[0];expect(finding.kind).toBe('intake');expect(finding.source.status).toBe('located');
    expect(checkEvidence([{...claim,status:'supported'}],{transcript:'No medication discussed',intake:{medications:claim.evidence}})[0].status).toBe('unsupported');
  });
  it('requires a unique exact original answer and preserves non-Latin scripts',()=>{
    expect(checkEvidence([claim],{transcript:'',intake:{a:claim.evidence,b:claim.evidence}})[0].status).toBe('unsupported');
    expect(checkEvidence([claim],{transcript:'',intake:{a:'Drug A 0.5 mg'}})[0].status).toBe('unsupported');
    expect(checkEvidence([{...claim,evidence:'頭痛が三日続いています'}],{transcript:'',intake:{a:'頭痛が三日続いています'}})[0].evidenceVerified).toBe(true);
  });
  it('accepts the dedicated status without treating patient data as chart evidence',()=>{
    expect(normalizeClaims({claims:[claim]})[0].status).toBe('intake');
    expect(checkEvidence([{...claim,status:'chart'}],{transcript:'',chart:'',intake:{a:claim.evidence}})[0].status).toBe('unsupported');
  });
});
