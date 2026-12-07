import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { benchmarkPacket, prepareBenchmark, scoreBenchmark } from './evidence-benchmark.js';

it('keeps the Ontario packet compatible and requires a reviewed, unflagged matching passage', async () => {
  const cases=prepareBenchmark('CA');
  const legacy=await readFile(new URL('../../../scripts/fixtures/ontario-evidence-questions.json',import.meta.url),'utf8');
  assert.deepEqual(cases.map(c=>c.question),JSON.parse(legacy));
  for (const region of ['CA','US','GB','international'] as const) assert.equal(benchmarkPacket.parse(prepareBenchmark(region)).length,25);
  const item={...cases[0]!,decisiveSource:'Fictional reference',decisivePmid:'12345',reviewedAnswer:'Fictional answer',supportingPassage:'Exact passage',answerSupported:true as const};
  const source={pmid:'12345',title:'Fictional reference',abstract:'Exact passage',notices:[] as string[],publicationTypes:[],hash:'a'.repeat(64),openAccessExcerpt:null,url:'https://pubmed.ncbi.nlm.nih.gov/12345/'};
  const snapshot={queryUsed:'example',total:'1',retrievedAt:new Date().toISOString(),sources:[source]};
  const snapshots=new Map([[item.question,snapshot]]);
  assert.equal(scoreBenchmark([item],snapshots).verifiedAndSupported,1);
  source.notices.push('Correction');
  assert.equal(scoreBenchmark([item],snapshots).verifiedAndSupported,0);
  assert.equal(scoreBenchmark([item],new Map()).reviewed,0);
});

it('compares the selected full-text excerpt with the current linked PMC record before drafting',{skip:!process.env.DATABASE_URL || !process.env.JWT_SIGNING_KEY},async t=>{
  const { parseMedline } = await import('./research.js');
  const { loadBriefSources, extractPmcOpenAccessExcerpt } = await import('./research-deep.js');
  const medline='PMID- 12345\nTI  - Fictional study\nAB  - This abstract contains only fictional evaluation text.\nPMC - PMC12345\n';
  const xml='<article><body><p>'+('Fictional evidence for software testing. '.repeat(6))+'</p></body></article>';
  const source=parseMedline(medline,['12345'])[0]!;
  const selected={pmid:source.pmid,hash:source.hash,openAccessExcerpt:extractPmcOpenAccessExcerpt(xml)};
  t.mock.method(globalThis,'fetch',async(input:URL)=>{
    assert.equal(input.hostname,'eutils.ncbi.nlm.nih.gov');
    return new Response(input.searchParams.get('db')==='pmc'?xml:medline);
  });
  assert.ok(selected.openAccessExcerpt);
  assert.equal((await loadBriefSources([selected]))[0]!.openAccessExcerpt,selected.openAccessExcerpt);
  await assert.rejects(loadBriefSources([{...selected,openAccessExcerpt:'A different fictional passage.'}]),{status:409});
});
