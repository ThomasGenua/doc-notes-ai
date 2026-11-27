import { guidanceDigest } from '../src/lib/canadianGuidance';
import { guidanceTopics } from '../src/lib/canadianGuidanceCatalog';
import {ontarioPathways} from '../src/lib/ontarioBedside';

// Read-only handoff to a human reviewer; never generates an approval.
for (const topic of guidanceTopics) {
  console.log(topic.id, await guidanceDigest(topic), topic.question);
  if(process.argv.includes('--packet')){
    console.log(JSON.stringify({status:'CANDIDATE — not released for patient care',scope:topic.editorialScope,uncertainty:topic.uncertainty,
      sources:topic.findings,patientDiscussion:topic.patientCard??null},null,2));
  }
}
if(process.argv.includes('--packet'))console.log('Source navigation only (not releases):',JSON.stringify(ontarioPathways,null,2));
