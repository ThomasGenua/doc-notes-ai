import {signedLayout} from './layout-history.js';
import { createHash } from 'node:crypto';
import type { Express } from 'express';
import { withActor, type Actor, type Executor } from '../db.js';
import { authenticate, limiter } from '../middleware.js';
import { InstructionError, uuid } from '../instructions/shared.js';
import { SOAP_SECTIONS, readSections } from '../ai/sections.js';
import { readLanguage } from '../ai/language.js';
import { documentationRulesToPrompt } from '../ai/style.js';

export const DOCUMENTATION_RULES = ['bullets', 'prose', 'expand-vitals', 'numbered-plan', 'concise-vitals-line', 'uppercase-headings','space-sections'] as const;
export type DocumentationRule = (typeof DOCUMENTATION_RULES)[number];
export interface DocumentationPreference {
  id: string; rule_id: DocumentationRule; enabled: boolean; previous_enabled: boolean | null; version: number;
}
export interface DocumentationState {
  preferences: DocumentationPreference[];
  observations: Array<{ rule_id: DocumentationRule; count: number }>;
  language: string;
  reviewed?:number;
}
interface Scope { key: string; language: string }
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** Headings are used transiently to identify the exact structure; only its hash is stored. */
export function documentationScope(rawSections: unknown, rawLanguage: unknown): Scope {
  const parsed = readSections(rawSections);
  const language = readLanguage(rawLanguage);
  if (parsed.error || language.error) throw new InstructionError(400, 'Invalid documentation preference scope');
  const headings = (parsed.sections ?? SOAP_SECTIONS).map(s => s.heading.trim().toLowerCase());
  return { key: digest(JSON.stringify(headings)), language: language.code ?? '*' };
}
function rule(value: unknown): DocumentationRule {
  if (typeof value !== 'string' || !(DOCUMENTATION_RULES as readonly string[]).includes(value)) {
    throw new InstructionError(400, 'Choose a supported presentation rule');
  }
  return value as DocumentationRule;
}
async function noteScope(tx: Executor, actor: Actor, noteId: unknown): Promise<Scope> {
  if (!uuid(noteId)) throw new InstructionError(400, 'Choose a saved note');
  const note = (await tx.query<{ sections: unknown; note_language: string | null }>(
    'SELECT sections,note_language FROM public.patient_notes WHERE id=$1 AND physician_id=$2', [noteId, actor.userId],
  )).rows[0];
  if (!note) throw new InstructionError(404, 'Note not found');
  return documentationScope(note.sections, note.note_language);
}
async function state(tx: Executor, actor: Actor, scope: Scope): Promise<DocumentationState> {
  const values = [actor.userId, scope.key, scope.language];
  const preferences = (await tx.query<DocumentationPreference>(
    'SELECT id,rule_id,enabled,previous_enabled,version FROM public.physician_documentation_preferences WHERE physician_id=$1 AND scope_key=$2 AND language=$3 ORDER BY rule_id', values,
  )).rows;
  const observations = (await tx.query<{ rule_id: DocumentationRule; count: number }>(
    'SELECT rule_id,count(*)::int AS count FROM public.physician_documentation_observations WHERE physician_id=$1 AND scope_key=$2 AND language=$3 GROUP BY rule_id ORDER BY rule_id', values,
  )).rows;
  return { preferences, observations, language: scope.language };
}

/** The request accepts IDs only. It cannot store a raw edit, phrase or patient fact. */
export async function documentationAction(actor: Actor, action: string, body: Record<string, unknown>): Promise<DocumentationState> {
  const allowed = ['noteId', 'ruleIds', 'ruleId', 'expectedVersion', 'preferenceId', 'mutationId', 'enabled'];
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new InstructionError(400, 'Only presentation rule identifiers may be submitted');
  if (!['list', 'observe', 'save', 'undo', 'delete','learn'].includes(action)) throw new InstructionError(404, 'No such preference operation');
  return withActor(actor, async tx => {
    const scope = await noteScope(tx, actor, body.noteId);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['documentation:' + actor.userId]);
    if (action === 'list') return state(tx, actor, scope);
    if (action === 'learn') {
      const rows = (
        await tx.query<{
          id: string;
          sections: unknown;
          note_language: string | null;
          ai_draft: string;
          notes: string;
        }>(
          `SELECT n.id,n.sections,n.note_language,n.ai_draft,n.notes FROM public.patient_notes n
       JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=$1 AND p.archived_at IS NULL
       WHERE n.physician_id=$1 AND n.signed_by=$1 AND n.signed_at IS NOT NULL AND n.status='approved'
         AND n.ai_draft IS NOT NULL AND n.notes IS NOT NULL AND n.ai_draft<>n.notes
         AND length(n.notes)<=100000 AND length(n.ai_draft)<=100000
         AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.patient_id=p.id AND d.physician_id=$1
          AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
       ORDER BY n.signed_at DESC,n.id LIMIT 40`,
          [actor.userId],
        )
      ).rows;
      const keys: string[] = [],
        rules: DocumentationRule[] = [];
      let reviewed = 0;
      for (const row of rows) {
        let past: Scope;
        try {
          past = documentationScope(row.sections, row.note_language);
        } catch {
          continue;
        }
        if (scope.key !== past.key || scope.language !== past.language) continue;
        reviewed++;
        for (const rule of signedLayout(row.ai_draft, row.notes)) {
          keys.push(digest(actor.userId + ':' + row.id));
          rules.push(rule);
        }
      }
      await tx.query(
        `INSERT INTO public.physician_documentation_observations(physician_id,scope_key,language,rule_id,encounter_key)
        SELECT $1,$2,$3,c.rule,c.key FROM unnest($4::text[],$5::text[]) AS c(rule,key)
        WHERE NOT EXISTS(SELECT FROM public.physician_documentation_observations o
         WHERE o.physician_id=$1 AND o.scope_key=$2 AND o.language=$3 AND o.rule_id=c.rule AND o.encounter_key=c.key)
        LIMIT greatest(0,2000-(SELECT count(*) FROM public.physician_documentation_observations WHERE physician_id=$1))
        ON CONFLICT DO NOTHING`,
        [actor.userId, scope.key, scope.language, rules, keys],
      );
      if (rows.length)
        await tx.query(
          `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id)
        SELECT $1,$1,'view','documentation_layout',n.id,n.patient_id FROM public.patient_notes n WHERE n.physician_id=$1 AND n.id=ANY($2::uuid[])`,
          [actor.userId, rows.map((r) => r.id)],
        );
      return { ...(await state(tx, actor, scope)), reviewed };
    }
    if (action === 'observe') {
      if (!Array.isArray(body.ruleIds) || body.ruleIds.length > DOCUMENTATION_RULES.length) throw new InstructionError(400, 'Invalid presentation observations');
      const rules = [...new Set(body.ruleIds.map(rule))];
      if (rules.includes('bullets') && rules.includes('prose')) throw new InstructionError(400, 'Choose one presentation format');
      if (rules.includes('expand-vitals') && scope.language !== 'en') throw new InstructionError(400, 'Vital abbreviation preference requires an English note');
      const total = (await tx.query<{ count: number }>('SELECT count(*)::int AS count FROM public.physician_documentation_observations WHERE physician_id=$1', [actor.userId])).rows[0]?.count ?? 0;
      if (total >= 2000) throw new InstructionError(400, 'Observation limit reached. Delete unused preferences to clear their observations.');
      for (const id of rules) await tx.query(
        `INSERT INTO public.physician_documentation_observations(physician_id,scope_key,language,rule_id,encounter_key)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [actor.userId, scope.key, scope.language, id, digest(actor.userId + ':' + String(body.noteId))],
      );
      return state(tx, actor, scope);
    }
    const id = rule(body.ruleId);
    if (id === 'expand-vitals' && scope.language !== 'en') throw new InstructionError(400, 'Vital abbreviation preference requires an English note');
    if (!uuid(body.mutationId) || !Number.isInteger(body.expectedVersion) || Number(body.expectedVersion) < 0) throw new InstructionError(400, 'A version and retry identifier are required');
    const values = [actor.userId, scope.key, scope.language, id];
    const previous = (await tx.query<DocumentationPreference & { mutation_id: string }>(
      'SELECT id,rule_id,enabled,previous_enabled,version,mutation_id FROM public.physician_documentation_preferences WHERE physician_id=$1 AND scope_key=$2 AND language=$3 AND rule_id=$4 FOR UPDATE', values,
    )).rows[0];
    if (previous?.mutation_id === body.mutationId) return state(tx, actor, scope);
    // A repeated DELETE after a lost response is already complete. A recreated
    // preference still has to pass the expected-version check below.
    if (action === 'delete' && !previous) {
      // An unapproved suggestion may also be dismissed to clear its metadata.
      if (body.expectedVersion === 0) await tx.query('DELETE FROM public.physician_documentation_observations WHERE physician_id=$1 AND scope_key=$2 AND language=$3 AND rule_id=$4', values);
      return state(tx, actor, scope);
    }
    // The ID matters as well as the version: deleting and creating the same
    // rule starts a new record whose version may otherwise match a stale tab.
    if (previous && (previous.id !== body.preferenceId || !uuid(body.preferenceId))) throw new InstructionError(409, 'Preferences changed. Reload before changing them.');
    if ((previous?.version ?? 0) !== body.expectedVersion) throw new InstructionError(409, 'Preferences changed. Reload before changing them.');
    if (action === 'delete') {
      await tx.query('DELETE FROM public.physician_documentation_preferences WHERE physician_id=$1 AND scope_key=$2 AND language=$3 AND rule_id=$4', values);
      await tx.query('DELETE FROM public.physician_documentation_observations WHERE physician_id=$1 AND scope_key=$2 AND language=$3 AND rule_id=$4', values);
      return state(tx, actor, scope);
    }
    let enabled: boolean;
    if (action === 'undo') {
      if (!previous || previous.previous_enabled === null) throw new InstructionError(409, 'No previous preference change is available');
      enabled = previous.previous_enabled;
    } else {
      if (typeof body.enabled !== 'boolean') throw new InstructionError(400, 'Choose whether the preference is enabled');
      enabled = body.enabled;
    }
    if (!previous) {
      const count = (await tx.query<{ count: number }>('SELECT count(*)::int AS count FROM public.physician_documentation_observations WHERE physician_id=$1 AND scope_key=$2 AND language=$3 AND rule_id=$4', values)).rows[0]?.count ?? 0;
      if (count < 2) throw new InstructionError(400, 'A repeated edit in two different notes is needed before approval');
      const total = (await tx.query<{ count: number }>('SELECT count(*)::int AS count FROM public.physician_documentation_preferences WHERE physician_id=$1', [actor.userId])).rows[0]?.count ?? 0;
      if (total >= 200) throw new InstructionError(400, 'Preference limit reached');
    }
    if (enabled && (id === 'bullets' || id === 'prose')) {
      const conflict = (await tx.query('SELECT id FROM public.physician_documentation_preferences WHERE physician_id=$1 AND scope_key=$2 AND language=$3 AND enabled AND rule_id IN (\'bullets\',\'prose\') AND rule_id<>$4', values)).rowCount;
      if (conflict) throw new InstructionError(409, 'Disable the other format preference first');
    }
    if (previous) await tx.query(
      'UPDATE public.physician_documentation_preferences SET previous_enabled=enabled,enabled=$5,version=version+1,mutation_id=$6,updated_at=now() WHERE physician_id=$1 AND scope_key=$2 AND language=$3 AND rule_id=$4',
      [...values, enabled, body.mutationId],
    );
    else await tx.query(
      'INSERT INTO public.physician_documentation_preferences(physician_id,scope_key,language,rule_id,enabled,previous_enabled,mutation_id) VALUES ($1,$2,$3,$4,$5,false,$6)',
      [...values, enabled, body.mutationId],
    );
    return state(tx, actor, scope);
  });
}

/** Only generation calls use these. Revising or signing an existing note does not. */
export async function documentationPreferencePrompt(actor: Actor, body: Record<string, unknown>): Promise<string> {
  const scope = documentationScope(body.sections, body.noteLanguage);
  const rules = await withActor(actor, async tx => (await tx.query<{ rule_id: DocumentationRule }>(
    'SELECT rule_id FROM public.physician_documentation_preferences WHERE physician_id=$1 AND scope_key=$2 AND language=$3 AND enabled ORDER BY rule_id',
    [actor.userId, scope.key, scope.language],
  )).rows.map(row => row.rule_id));
  return documentationRulesToPrompt(rules);
}
export function documentationPreferenceRoutes(app: Express): void {
  app.post('/documentation/preferences/:action', authenticate, limiter(90, 60_000), async (req, res) => {
    try { res.json(await documentationAction(req.actor, String(req.params.action), req.body ?? {})); }
    catch (error) {
      if (error instanceof InstructionError) return res.status(error.status).json({ error: error.message });
      req.log.error('documentation preference operation failed');
      res.status(500).json({ error: 'Could not confirm documentation preference change' });
    }
  });
}
