import { guidanceDigest } from '../src/lib/canadianGuidance';
import { guidanceTopics } from '../src/lib/canadianGuidanceCatalog';

// Read-only handoff to a human reviewer; never generates an approval.
for (const topic of guidanceTopics) {
  console.log(topic.id, await guidanceDigest(topic), topic.question);
}
