// Read-only editorial handoff. No votes, review dates, signatures or approvals are generated.
import {readFileSync} from 'node:fs';
import {editorialPacket} from '../src/lib/guidanceEditorialPackets';
import {editorialCandidates} from '../src/lib/guidanceEditorialIntake';
import {guidanceDigest} from '../src/lib/canadianGuidance';
const [mode,...args]=process.argv.slice(2);
if(mode==='check'&&args.length===1){
  const candidates=editorialCandidates(JSON.parse(readFileSync(args[0],'utf8')) as unknown);
  for(const item of candidates)console.log(item.id,await guidanceDigest(item),item.question);
}else if(mode==='packet'&&args.length>=1&&args.length<=3){
  for(const category of args){
    const p=editorialPacket(category);if(!p)throw Error('Unknown fixed topic category.');
    console.log(JSON.stringify({category,...p,reviewDue:null,reviewStatus:'planning only; no clinical sign-off'},null,2));
  }
}else{console.error('Use packet CATEGORY [CATEGORY ...] (up to three) or check CANDIDATES.json');process.exitCode=2;}
