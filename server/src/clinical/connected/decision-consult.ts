import { z } from 'zod';
import { id, WorkflowError } from './shared.js';
import type { CareSource, carePayload } from './care-cases.js';

export const decisionMemory = z.object({
  choice: z.string().trim().min(5).max(2000), rationale: z.string().trim().min(5).max(3000),
  alternatives: z.string().trim().min(1).max(2000), patientPreference: z.string().trim().min(1).max(2000),
  revisitWhen: z.string().trim().min(5).max(2000), sourceId: id.nullable(), quote: z.string().max(2500),
}).strict();
export const consultationReview = z.object({
  referralId: id, reportId: id,
  questions: z.array(z.object({
    id, question: z.string().trim().min(1).max(1000), referralQuote: z.string().trim().min(1).max(2500),
    coverage: z.enum(['pending','answered','partial','not_located']), reportQuote: z.string().max(2500),
    assessment: z.string().max(2000), followupItemId: id.nullable(),
  }).strict()).min(1).max(20).refine(v => new Set(v.map(q => q.id)).size === v.length),
}).strict();
type Payload = z.infer<typeof carePayload>;
function exact(source: CareSource | undefined, quote: string) {
  if (!source || !quote.trim() || !source.content.includes(quote) || source.content.indexOf(quote) !== source.content.lastIndexOf(quote))
    throw new WorkflowError(422, 'Use one exact, unambiguous passage from the selected current source.');
}
export function validateDecisionConsult(kind: string, payload: Payload, sources: CareSource[], closing: boolean) {
  const memory = payload.decisionMemory, review = payload.consultation;
  if ((kind === 'decision') !== !!memory || (kind === 'consultation') !== !!review)
    throw new WorkflowError(400, 'Supply the matching decision or consultation review, not another workflow type.');
  if (memory) {
    if (memory.sourceId) exact(sources.find(s => s.id === memory.sourceId), memory.quote);
    else if (memory.quote) throw new WorkflowError(422, 'Select a source for the decision passage, or remove the passage.');
  }
  if (!review) return;
  const referral = sources.find(s => s.id === review.referralId && s.kind === 'referral');
  const report = sources.find(s => s.id === review.reportId && s.kind === 'document');
  if (!referral || !report) throw new WorkflowError(422, 'Link a same-patient referral and its current approved consultation document.');
  for (const question of review.questions) {
    exact(referral, question.referralQuote);
    if (question.reportQuote) exact(report, question.reportQuote);
    if (['answered','partial'].includes(question.coverage) && !question.reportQuote.trim())
      throw new WorkflowError(422, 'Answered or partial questions require a supporting report passage.');
    if (question.coverage === 'not_located' && question.reportQuote)
      throw new WorkflowError(422, 'Not located cannot claim a supporting answer passage.');
    if (question.coverage !== 'pending' && question.assessment.trim().length < 5)
      throw new WorkflowError(400, 'Record your assessment; a matching passage alone does not establish an answer.');
    const item = payload.items.find(i => i.id === question.followupItemId);
    if (question.followupItemId && !item) throw new WorkflowError(400, 'Retain the question’s linked follow-up review item.');
    if (closing && (question.coverage === 'pending' || (question.coverage !== 'answered' && (!item || !['done','not_required','reject'].includes(item.decision)))))
      throw new WorkflowError(400, 'Review every question and record the actual resolution of partial or not-located answers before closing.');
  }
}
export function retainConsultation(prior: Payload, next: Payload) {
  if (!prior.consultation) return;
  const old = prior.consultation, current = next.consultation;
  if (!current || current.referralId !== old.referralId || current.reportId !== old.reportId || old.questions.some(q => !current.questions.some(n => n.id === q.id)))
    throw new WorkflowError(409, 'Retain the original referral, report and saved questions. Create a new review for a different report.');
}
