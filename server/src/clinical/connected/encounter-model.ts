import { z } from 'zod';
import { digest, id, WorkflowError } from './shared.js';

const text = z.string().trim().max(3000);
export const encounterPayload = z.object({
  agenda: z.array(z.object({ id, label: z.string().trim().min(1).max(180),
    state: z.enum(['open','discussed','deferred','follow-up']), outcome: text }).strict()).max(20)
    .refine(rows => new Set(rows.map(r => r.id)).size === rows.length),
  followup: z.object({ priorId: id.nullable(), priorHash: z.string().length(64).nullable(),
    since: text, findings: text, next: text }).strict(),
  pack: z.object({ id, version: z.number().int().positive() }).strict().nullable(),
}).strict();
export type EncounterPayload = z.infer<typeof encounterPayload>;
export const emptyEncounter = (): EncounterPayload => ({ agenda: [], followup: {priorId:null,priorHash:null,since:'',findings:'',next:''},pack:null });

/** Literal replacements only: no model, fuzzy matching, inferred dose or translated text. */
export function replacementCandidate(before: string, find: string, replacement: string) {
  if (!find.trim() || find === replacement) throw new WorkflowError(400,'Choose different original and corrected wording.');
  const first = before.indexOf(find);
  if (first < 0) return {before,after:before,eligible:false,reason:'Original wording not found'};
  if (before.indexOf(find,first+1) !== -1) return {before,after:before,eligible:false,reason:'Repeated wording: edit this draft individually'};
  return {before,after:before.slice(0,first)+replacement+before.slice(first+find.length),eligible:true,reason:''};
}
export function followupText(payload: EncounterPayload, sourceDate: string) {
  const f=payload.followup;
  // Historical source stays beside the editor, never copied into today's findings.
  return [`Follow-up review — prior record dated ${sourceDate}`, 'Changes since the prior visit (clinician entered):',f.since,
    'Today’s findings (clinician entered):',f.findings,'Next steps (clinician entered):',f.next].join('\n');
}
export const sourceHash = (note: unknown, addenda: unknown[]) => digest({note,addenda});
