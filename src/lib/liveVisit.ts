import { findCue, specialtySteps, type Specialty } from './specialtyReview';
import { visitEvidenceTopics } from './visitEvidenceTopic';

// Matching drives navigation only. Do not infer clinical status from presence, silence or negation.
export function liveVisit(text: string, specialty: Specialty, canadian: boolean) {
  const questions = Array.from(text.matchAll(/[^.!?\n]{2,240}\?/gu))
    .slice(-4)
    .reverse()
    .map((m) => ({ start: m.index!, end: m.index! + m[0].length, excerpt: m[0].trim() }));
  const cues = specialtySteps[specialty].map((id) => ({ id, hit: findCue(text, id) }));
  const topics = canadian ? visitEvidenceTopics(text.slice(-2000)) : [];
  return { questions, cues, topics };
}
