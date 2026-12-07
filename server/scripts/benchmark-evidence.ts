/** Uses the same patient-free retrieval and database rate limiter as the workbench. */
import { readFile, writeFile, mkdir, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  benchmarkFile, benchmarkPacket, benchmarkRegion, benchmarkSnapshot, prepareBenchmark, scoreBenchmark,
  type BenchmarkSnapshot,
} from '../src/clinical/connected/evidence-benchmark.js';

const usage = 'Use prepare PACKET.json [CA|US|GB|international], run PACKET.json RESULTS_DIR, or score PACKET.json RESULTS_DIR.';
async function main() {
  const [mode, file, argument] = process.argv.slice(2);
  if (!file) throw Error(usage);
  if (mode === 'prepare') {
    const items = prepareBenchmark(benchmarkRegion.parse(argument ?? 'CA'));
    await writeFile(file, JSON.stringify(items,null,2), {flag:'wx', mode:0o600});
    return;
  }
  if (!argument || !['run','score'].includes(mode ?? '')) throw Error(usage);
  const input: unknown = JSON.parse(await readFile(file, 'utf8'));
  const worksheet = Array.isArray(input) ? null : benchmarkFile.parse(input);
  const items = worksheet?.cases ?? benchmarkPacket.parse(input);
  const snapshots = new Map<string,BenchmarkSnapshot>(worksheet?.snapshots.map(s=>[s.question,s.snapshot]));
  if (mode === 'run') {
    if (items.some(item => !item.confirmedPatientFree || !item.decisiveSource)) throw Error('Confirm each question is patient-free and record its clinician-selected decisive reference first.');
    await mkdir(argument,{recursive:true,mode:0o700});
  }
  let closeDatabase: (()=>Promise<void>) | undefined;
  try {
    for (const [index,item] of items.entries()) {
      if (snapshots.has(item.question)) continue;
      const path = join(argument,createHash('sha256').update(item.question).digest('hex')+'.json');
      try {
        snapshots.set(item.question,benchmarkSnapshot.parse(JSON.parse(await readFile(path,'utf8'))));
        continue;
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      if (mode !== 'run') continue;
      const {researchDeepAction} = await import('../src/clinical/connected/research-deep.js');
      const {pool,adminPool} = await import('../src/db.js');
      closeDatabase = async () => { await pool.end(); if (adminPool !== pool) await adminPool.end(); };
      let result: BenchmarkSnapshot;
      try {
        result = benchmarkSnapshot.parse(await researchDeepAction({userId:randomUUID(),email:'benchmark@example.invalid'},'deep-search',{
          question:item.question,confirmed:true,noPatientData:true,includePmcOpenAccess:true,maxResults:8,
        }));
      } catch { throw Error(`Question ${index+1} could not be retrieved. Check provider access and database setup, then resume using the same directory.`); }
      const tmp = path+'.'+randomUUID();
      await writeFile(tmp,JSON.stringify(result,null,2),{flag:'wx',mode:0o600});
      try { await link(tmp,path); } finally { await unlink(tmp); }
      snapshots.set(item.question,result);
    }
    console.log(JSON.stringify(scoreBenchmark(items,snapshots),null,2));
  } finally { await closeDatabase?.(); }
}
main().catch(error=>{ console.error(error.message); process.exitCode=1; });
