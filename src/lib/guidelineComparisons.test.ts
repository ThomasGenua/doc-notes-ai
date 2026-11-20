import {expect,it} from 'vitest';
import {guidelinePairs,pairDigest,reviewedPair} from './guidelineComparisons';
it('pairs two independent issuer sources for five real questions and distinguishes source dates from access',()=>{
  expect(new Set(guidelinePairs.map(p=>p.id)).size).toBe(5);
  for(const p of guidelinePairs){
    expect(new Set(p.sources.map(s=>s.issuer)).size).toBe(2);
    for(const s of p.sources){expect(new URL(s.url).protocol).toBe('https:');expect(s.scope&&s.boundary&&s.position).toBeTruthy();}
    expect(p.conclusion).not.toBe(p.distinction);
  }
});
it('fails closed on a missing, duplicated, expired, premature, or changed comparison release',async()=>{
  const pair=guidelinePairs[0],r={topicId:pair.id,reviewRecord:'TEST-ONLY',sha256:await pairDigest(pair),reviewedOn:'2026-11-21',expiresOn:'2026-11-24'};
  expect(await reviewedPair(pair,'2026-11-21',[r])).toBe(r);
  for(const rs of [[],[r,r],[{...r,reviewedOn:'2026-11-19'}],[{...r,topicId:'other'}]])expect(await reviewedPair(pair,'2026-11-22',rs)).toBeNull();
  for(const day of ['2026-11-20','2026-11-24'])expect(await reviewedPair(pair,day,[r])).toBeNull();
  expect(await reviewedPair({...pair,conclusion:'Changed interpretation'},'2026-11-22',[r])).toBeNull();
});
