import {expect,it} from 'vitest';
import {editorialPackets,verifiedPacketAnswers} from './guidanceEditorial';
import {editorialCandidates} from './guidanceEditorialIntake';
import {demandTopics} from './guidanceDiscovery';
import {lookupGuidance,guidanceDigest} from './canadianGuidance';
import {guidanceTopics} from './canadianGuidanceCatalog';
it('has at least two exact scoped editorial questions with official source links for every eligible vote',()=>{
  expect(Object.keys(editorialPackets).sort()).toEqual(Object.keys(demandTopics).sort());
  for(const p of Object.values(editorialPackets)){expect(p.questions.length).toBeGreaterThanOrEqual(2);expect(p.population&&p.excludes).toBeTruthy();expect(p.sources.every(u=>u.startsWith('https://'))).toBe(true);}
});
it('only labels exact questions available with a current digest-bound release and withholds expired or changed content',async()=>{
  const q=editorialPackets.sleep.questions,day='2026-11-01',release={topicId:guidanceTopics[0].id,sha256:await guidanceDigest(guidanceTopics[0]),reviewedOn:'2026-10-01',expiresOn:'2026-11-02',reviewRecord:'synthetic-test'};
  expect(await verifiedPacketAnswers(q,day,[])).toHaveLength(0);expect(await verifiedPacketAnswers(q,day,[release])).toHaveLength(1);
  expect(await verifiedPacketAnswers(q,'2026-11-02',[release])).toHaveLength(0);expect(await verifiedPacketAnswers(q,day,[{...release,sha256:'0'.repeat(64)}])).toHaveLength(0);
});
it('validates an editorial artifact without publishing it or reusing a release across populations',async()=>{
  const question=editorialPackets['blood-pressure'].questions[0],raw={category:'blood-pressure',question,withdrawn:false,
    finding:{...guidanceTopics[0].findings[0],summary:'Synthetic test only',passage:'Synthetic test only'}};
  const [topic]=editorialCandidates([raw]);
  expect((await lookupGuidance(question,'2026-11-01',{topics:[topic],releases:[]})).kind).toBe('withheld');
  expect(()=>editorialCandidates([{...raw,question:'Other question'}])).toThrow();expect(()=>editorialCandidates([raw,raw])).toThrow();
  expect(()=>editorialCandidates([{...raw,finding:{...raw.finding,licence:'Rights unknown'}}])).toThrow();
});
