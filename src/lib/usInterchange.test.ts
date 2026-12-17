import { expect,it } from 'vitest';
import { generateEDI837P,generateBatchEDI837P } from '@/components/medical/_archive/edi837Generator';
import { parseERA835 } from '@/components/medical/_archive/era835Parser';
import { assessClaimReadiness } from '@/components/medical/_archive/claimReadiness';
import type { EDI837ClaimData } from '@/components/medical/_archive/edi';

const date = new Date(2026,1,28);
const address = {street:'1 Test',city:'Albany',state:'NY',zip:'12201'};
const org = {name:'Clinic',npi:'1234567893',taxId:'123456789',address,taxonomyCode:'207Q00000X'};
const claim: EDI837ClaimData = {
  interchange:{senderId:'CLINIC',receiverId:'PAYER',senderQualifier:'ZZ',receiverQualifier:'ZZ',controlNumber:'17',date},
  submitter:org,receiver:{name:'Payer',electronicPayerId:'123'},billingProvider:org,
  subscriber:{firstName:'A',lastName:'Fixture',memberId:'123',dateOfBirth:date,address,gender:'U',relationshipCode:'19',payerResponsibilityCode:'P'},
  patient:{firstName:'B',lastName:'Fixture',dateOfBirth:date,address,gender:'U',relationshipToSubscriber:'19'},
  claim:{claimId:'TEST',totalCharge:60,serviceDate:date,placeOfService:'11',frequencyCode:'1',providerSignatureOnFile:true,releaseInfoCode:'I',assignmentAccepted:'N',providerAssignmentCode:'A',filingIndicator:'CI'},
  diagnoses:[{code:'J06.9',qualifier:'ABK'}],serviceLines:[{lineNumber:1,cptCode:'99213',charge:60,units:2,serviceDate:date,diagnosisPointers:[1],placeOfService:'11'}],
};
it('balances single and batched envelopes and nests the payer before the dependent',()=>{
  for (const output of [generateEDI837P(claim),generateBatchEDI837P({...claim,claims:[claim,claim]})]) {
    expect(output.success).toBe(true);
    const file=output.content!;
    expect(file[105]).toBe('~');
    const segments=file.trim().split('~').map(s=>s.trim().split('*')).filter(s=>s[0]);
    expect(segments[0][15]).toBe('T');
    expect(segments.at(-1)).toEqual(['IEA','1',segments[0][13]]);
    expect(segments.at(-2)).toEqual(['GE',String(output.claimCount),segments[1][6]]);
    let start=0;
    segments.forEach((s,i)=>{
      if (s[0]==='ST') start=i;
      if (s[0]==='SE') expect(s).toEqual(['SE',String(i-start+1),segments[start][2]]);
    });
    expect(segments.find(s=>s[0]==='CLM')?.slice(6,10)).toEqual(['Y','A','N','I']);
    expect(segments.find(s=>s[0]==='SBR')?.[9]).toBe('CI');
    expect(file.indexOf('NM1*PR')).toBeLessThan(file.indexOf('HL*3*2*23'));
    expect(file).toContain('PRV*BI*PXC*207Q00000X~');
    expect(file).toContain('NM1*85*2*CLINIC*****XX*1234567893~');
    expect(file).toContain('SV1*HC:99213*60.00*UN*2');
  }
});
it('refuses reserved separators, missing claims, invalid NPIs and unbalanced lines',()=>{
  expect(generateEDI837P({...claim,billingProvider:{...org,npi:'1234567897'}}).success).toBe(false);
  expect(generateEDI837P({...claim,claim:{...claim.claim,claimId:'BAD^ID'}}).success).toBe(false);
  expect(generateEDI837P({...claim,claim:{...claim.claim,totalCharge:1}}).success).toBe(false);
  expect(generateBatchEDI837P({...claim,claims:[]}).success).toBe(false);
  expect(assessClaimReadiness({claim:{id:'a',patientName:'Fixture',serviceDate:date,totalBilled:2,claimData:{serviceLines:[null]}}}).isValid).toBe(false);
});
it('parses claim and service CAS triplets with alternate separators and refuses malformed envelopes',()=>{
  const isa=generateEDI837P(claim).content!.split('~')[0];
  const segments=['ST*835*0001','BPR*I*40*C*CHK','CLP*A*1*60*40*5','CAS*CO*45*10*1*96*5','SVC*HC:99213*60*40','CAS*PR*1*5*2','SE*7*0001'];
  const file=[isa,'GS*HP*A*B*20260228*1200*2*X*005010X221A1',...segments,'GE*1*2','IEA*1*000000017'].join('~')+'~';
  const parsed=parseERA835(file.replace(/\*/g,'|').replace(/~/g,'!').replace(/:/g,'>'));
  expect(parsed?.claims[0].adjustments.map(a=>a.amount)).toEqual([10,5]);
  expect(parsed?.claims[0].serviceLine[0].adjustments[0]).toMatchObject({reasonCode:'1',amount:5,quantity:2});
  expect(parseERA835(file.replace('CLP*A*1','CLP*A*22'))).toBeNull();
  for(const bad of ['text',file.replace('SE*7','SE*5'),file.replace('GE*1*2','GE*1*3'),file.replace('PR*1*5','PR*1*oops')]) expect(parseERA835(bad)).toBeNull();
});
