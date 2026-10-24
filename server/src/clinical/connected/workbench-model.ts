import { z } from 'zod';
import { digest, id, WorkflowError } from './shared.js';
import { calendarDay } from './daily-shared.js';
import type { CareSource } from './care-cases.js';

const text = z.string().trim().max(2000);
const unique = <T extends { id: string }>(items: T[]) => new Set(items.map(i => i.id)).size === items.length;
export const workbenchReference = z.object({ id, kind: z.enum(['note','document','lab','prescription','referral']), hash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export const libraryReference = z.object({ id, hash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export const reviewRow = z.object({ id, date: calendarDay.nullable(), problem: text, treatment: text, response: text, recommendation: text, question: text,
  conflict: z.boolean(), sourceId: id, quote: z.string().trim().min(1).max(2500) }).strict();
export const workbenchPayload = z.object({
  sources: z.array(workbenchReference).max(20).refine(unique),
  library: z.array(libraryReference).max(20).refine(unique),
  rows: z.array(reviewRow).max(60).refine(unique),
  documents: z.array(z.object({ id, kind: z.enum(['note','referral','instructions']), title: z.string().trim().min(1).max(180),
    body: z.string().max(6000), rowIds: z.array(id).max(60).refine(v => new Set(v).size === v.length) }).strict()).max(6).refine(unique),
  brief: z.object({ question: text, entries: z.array(z.object({ id, libraryId: id, quote: z.string().trim().min(1).max(2500), summary: text }).strict()).max(20).refine(unique), disagreements: text, limitations: text }).strict(),
  recipeId: id.nullable(), questions: z.array(z.string().trim().min(1).max(1000)).max(20),
}).strict();
export type WorkbenchPayload = z.infer<typeof workbenchPayload>;
export const steps = ['review','documents','evidence','consultation'] as const;
export const libraryContent = z.object({
  body: z.string().trim().min(1).max(12000), sourceUrl: z.url().max(1000).refine(v => v.startsWith('https://')),
  revision: z.string().trim().min(1).max(180), province: z.string().trim().min(1).max(100),
  owner: z.string().trim().min(1).max(180), publishedOn: calendarDay, reviewBy: calendarDay,
  approvalReference: z.string().trim().max(300), permissionConfirmed: z.literal(true), noPatientData: z.literal(true),
  steps: z.array(z.enum(steps)).max(4).refine(v => new Set(v).size === v.length),
  requiredSources: z.array(z.enum(['note','document','lab','prescription','referral'])).max(5).refine(v => new Set(v).size === v.length),
}).strict();
export interface LibraryItem { id: string; kind: 'playbook'|'evidence'|'recipe'; name: string; content: z.infer<typeof libraryContent>; hash: string; version: number }
export interface Prepared { text: string; hash: string }
export function exactPassage(content: string | undefined, quote: string) {
  if (!content || !quote || !content.includes(quote) || content.indexOf(quote) !== content.lastIndexOf(quote)) throw new WorkflowError(422, 'Use one exact, unambiguous passage from the selected current source.');
}
export function validateWorkbench(payload: WorkbenchPayload, sources: CareSource[], library: LibraryItem[]) {
  for (const row of payload.rows) {
    exactPassage(sources.find(s => s.id === row.sourceId)?.content, row.quote);
    if (![row.problem,row.treatment,row.response,row.recommendation,row.question].some(v => v.length)) throw new WorkflowError(400, 'Add at least one recorded observation or unresolved question to each row.');
  }
  for (const doc of payload.documents) if (doc.rowIds.some(id => !payload.rows.some(r => r.id === id))) throw new WorkflowError(400, 'A linked document names a missing review row.');
  for (const entry of payload.brief.entries) {
    const resource = library.find(i => i.id === entry.libraryId && i.kind === 'evidence');
    exactPassage(resource?.content.body, entry.quote);
  }
  if (payload.recipeId && !library.some(i => i.id === payload.recipeId && i.kind === 'recipe')) throw new WorkflowError(400, 'Choose a current approved recipe from the linked library.');
}
export function rowText(row: WorkbenchPayload['rows'][number]) {
  return [`Date: ${row.date ?? 'Not recorded'}`, ...(['problem','treatment','response','recommendation','question'] as const).map(k => `${k}: ${row[k] || 'Not recorded — not a negative finding'}`),
    `Conflicting evidence flagged: ${row.conflict ? 'Yes — unresolved' : 'No flag recorded; not proof of agreement'}`,
    `Source ID: ${row.sourceId}\nExact passage: ${row.quote}`].join('\n');
}
/** Deterministic assembly only. Never writes a signed note or infers clinical facts. */
export function documentCandidates(payload: WorkbenchPayload): Record<string, Prepared> {
  return Object.fromEntries(payload.documents.map(doc => {
    const text = ['UNSIGNED WORKBENCH DRAFT — clinician review required', `${doc.kind}: ${doc.title}`, doc.body,
      ...doc.rowIds.map(id => rowText(payload.rows.find(r => r.id === id)!))].join('\n\n');
    return [doc.id, { text, hash: digest({ text, sources: payload.sources, library: payload.library }) }];
  }));
}
export function stepHash(payload: WorkbenchPayload, index: number) { return digest({ payload, index }); }
export function stepBlockers(payload: WorkbenchPayload, recipe: LibraryItem, index: number, prepared: Record<string, Prepared>, approvals: Record<string, string>) {
  const blockers: string[] = [];
  if (recipe.content.requiredSources.some(kind => !payload.sources.some(s => s.kind === kind))) blockers.push('Required source types are missing.');
  if (recipe.content.steps.slice(0,index).some((_,i) => approvals[`step:${i}`] !== stepHash(payload,i))) blockers.push('Review earlier recipe steps first.');
  const step = recipe.content.steps[index];
  if (!step) blockers.push('Recipe step not found.');
  if (step === 'review' && !payload.rows.length) blockers.push('Add source-linked review rows. Questions and conflicts remain unresolved after preparation.');
  const candidates = documentCandidates(payload);
  if (step === 'documents' && (!payload.documents.length || payload.documents.some(d => prepared[d.id]?.hash !== candidates[d.id]?.hash || approvals[d.id] !== candidates[d.id]?.hash))) blockers.push('Apply and review every linked draft.');
  if (step === 'evidence' && (!payload.brief.question || !payload.brief.entries.length || !payload.brief.limitations || !payload.brief.disagreements)) blockers.push('Record the question, evidence, disagreements (or none identified) and limitations.');
  if (step === 'consultation' && (!payload.questions.length || !payload.rows.length)) blockers.push('Select review rows and consultation questions. Completion prepares a packet; it does not share it.');
  return blockers;
}
