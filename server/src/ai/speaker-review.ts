import { randomUUID } from 'node:crypto';
export type SpeakerRole = 'clinician' | 'patient' | 'caregiver' | 'interpreter' | 'other';
export interface SpeakerState { roles: Record<string, SpeakerRole>; links: Record<string, string> }
export class SpeakerReviewError extends Error { constructor(public status: number, message: string) { super(message); } }
const roles = new Set(['clinician', 'patient', 'caregiver', 'interpreter', 'other']);
export function changeSpeakerReview(available: readonly string[], current: SpeakerState, body: Record<string, unknown>): SpeakerState {
  const ids = body.speakerIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 90 || new Set(ids).size !== ids.length
    || ids.some(id => typeof id !== 'string' || !available.includes(id))) throw new SpeakerReviewError(400, 'Select actual voices from this recording.');
  if (!['assign', 'link', 'unlink'].includes(String(body.action))) throw new SpeakerReviewError(400, 'Invalid speaker review action.');
  const next = { roles: { ...current.roles }, links: { ...current.links } };
  const groups = new Set(ids.map(id => next.links[id]).filter(Boolean));
  const members = available.filter(id => ids.includes(id) || (next.links[id] && groups.has(next.links[id])));
  if (body.action === 'unlink') {
    for (const id of ids) delete next.links[id];
    for (const group of groups) {
      const remaining = available.filter(id => next.links[id] === group);
      if (remaining.length < 2) for (const id of remaining) delete next.links[id];
    }
    return next;
  }
  if (body.action === 'link' && ids.length < 2) throw new SpeakerReviewError(400, 'Select at least two voices after listening to them.');
  let role = body.role;
  if (role !== undefined && role !== null && (typeof role !== 'string' || !roles.has(role))) throw new SpeakerReviewError(400, 'Invalid speaker role.');
  if (body.action === 'assign' && role === undefined) throw new SpeakerReviewError(400, 'Choose a role or clear the assignment.');
  if (body.action === 'link') {
    if (role === undefined) {
      const existing = new Set(members.map(id => next.roles[id]).filter(Boolean));
      if (existing.size > 1) throw new SpeakerReviewError(409, 'Selected voices have different roles. Choose one role explicitly before linking.');
      role = existing.values().next().value ?? null;
    }
    const group = randomUUID();
    for (const id of members) next.links[id] = group;
  }
  for (const id of members) {
    if (role === null) delete next.roles[id];
    else next.roles[id] = role as SpeakerRole;
  }
  return next;
}
