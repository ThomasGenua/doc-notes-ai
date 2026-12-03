import test from 'node:test';
import assert from 'node:assert/strict';
import { coverageRequest, loadOntarioIndex, ontarioListing, snapshotAgeDays, snapshotNotice, type OntarioIndex } from './ontario-formulary.js';

const index:OntarioIndex={schema:1,effective:'2026-10-30',edition:'fixture',products:{
  '00123456':['Synthetic LU','5 mg','tablet','limited-use','000000001'],
  '00123457':['Synthetic CDI','10 mg','tablet','non-benefit',null],
  '00123458':['Synthetic listed','1 mg','tablet','listed',null],
}};
test('release owners get advance notice without extending coverage freshness',()=>{
  const at=(date:string)=>snapshotNotice('2026-11-30',new Date(date+'T12:00Z'));
  assert.equal(at('2027-01-03').state,'current');
  assert.deepEqual(at('2027-01-04'),{state:'refresh',effective:'2026-11-30',lastUsable:'2027-01-14'});
  assert.equal(at('2027-01-14').state,'refresh');assert.equal(at('2027-01-15').state,'unavailable');
  assert.equal(snapshotNotice('2026-02-30').state,'unavailable');
});
test('only an exact DIN is allowed, including leading zeroes and no patient context',()=>{
  assert.ok(coverageRequest.safeParse({din:'00123456'}).success);
  for(const payload of [{din:123456},{din:'123456'},{din:'00123456',patientId:'private'}]) assert.ok(!coverageRequest.safeParse(payload).success);
});
test('separates LU, non-benefit, listing and no exact match',()=>{
  const now=new Date('2026-11-20T12:00Z');
  for(const [din,status] of [['00123456','limited-use'],['00123457','non-benefit'],['00123458','listed'],['00123459','not-found']]) {
    const result=ontarioListing(din!,index,now);
    assert.equal(result.status,status);
    assert.equal('criteriaGroup' in result ? result.criteriaGroup:null,status==='limited-use'?'000000001':null);
  }
});
test('does not disclose old or future classifications, including Toronto midnight boundary',()=>{
  for(const instant of ['2026-10-30T02:00Z','2026-12-15T05:00Z']) assert.deepEqual(ontarioListing('00123456',index,new Date(instant)),{din:'00123456',effective:index.effective,status:'outdated'});
  assert.equal(ontarioListing('00123456',index,new Date('2026-12-15T04:59Z')).status,'limited-use');
  assert.equal(ontarioListing('00123456',index,new Date('2026-10-30T03:59:59Z')).status,'outdated');
  assert.equal(ontarioListing('00123456',index,new Date('2026-10-30T04:00:00Z')).status,'limited-use');
});
test('reports the snapshot age in Ontario calendar days and fails closed at 45, 46 and a future date',()=>{
  // 2026-10-30 is day 0; 2026-12-15T04:59Z is still Dec 14 in Toronto (day 45).
  assert.equal(snapshotAgeDays('2026-10-30',new Date('2026-10-30T12:00Z')),0);
  assert.equal(snapshotAgeDays('2026-10-30',new Date('2026-12-15T04:59Z')),45);
  assert.equal(snapshotAgeDays('2026-10-30',new Date('2026-12-15T05:00Z')),46);
  assert.equal(snapshotAgeDays('2026-12-01',new Date('2026-11-27T12:00Z')),-4);
  for(const malformed of ['not-a-date','2026-13-99','']) assert.ok(Number.isNaN(snapshotAgeDays(malformed,new Date('2026-11-20T12:00Z'))));
});
test('packaged release opens from the same relative path in source and compiled service', async()=>{
  const current=await loadOntarioIndex(); assert.ok(Object.keys(current.products).length>5000);
  assert.ok(Object.values(current.products).some(p=>p[3]==='limited-use'&&/^\d{9}$/.test(p[4]??'')));
});
