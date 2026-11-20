// Read-only reviewer packet: no database connection, no release or approval is created.
import {guidelinePairs,pairDigest} from '../src/lib/guidelineComparisons';
async function print(){
  for(const p of guidelinePairs){
    console.log('\n# '+p.question+'\nTopic: '+p.id+'\nSources checked: '+p.checked+'\nSHA-256: '+await pairDigest(p));
    for(const s of p.sources)console.log('\n'+[s.issuer,s.jurisdiction,s.title,s.url,s.version??'Page revision not identified',s.scope,s.boundary,s.position].join('\n'));
    console.log('\n'+p.distinction+'\nComparison to review: '+p.conclusion);
  }
}
void print().catch(()=>{console.error('Could not prepare reviewer packet');process.exitCode=1;});
