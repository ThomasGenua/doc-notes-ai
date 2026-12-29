import { refuseLegacyEgress } from '../ai/legacy-egress.js';
import type { Express } from 'express';
import { licensedReference, referenceRequest } from './drug-reference.js';
import { withoutActor, withActor, type Actor } from '../db.js';
import { authenticate, limiter } from '../middleware.js';
import { readLanguage } from '../ai/language.js';
import { uuid } from '../instructions/service.js';
import { interactionRoutes } from './interaction-route.js';

export interface Term { id: string; term: string; preferred: string; language: string; enabled: boolean; version: number }
const WORD = /^[\p{L}\p{M}\p{N} .,'’()+/-]+$/u;
export function validateTerm(body: Record<string, unknown>): string | null {
  for (const key of ['term', 'preferred']) {
    const text = body[key];
    if (typeof text !== 'string' || !text.trim() || text.length > 80 || !WORD.test(text)) return 'Use a short term, not instructions or a patient record';
  }
  if (typeof body.enabled !== 'boolean') return 'Choose whether this preference is enabled';
  if (body.language !== '*' && (typeof body.language !== 'string' || readLanguage(body.language).error)) return 'Choose a supported language';
  return null;
}

/** Explicit preferences, never mined from charts. Hint only, not substitutions. */
export async function terminologyHint(actor: Actor, language: string | null): Promise<string> {
  const terms = await withActor(actor, async tx => (await tx.query<{ preferred: string }>(`SELECT preferred FROM public.physician_terminology
    WHERE physician_id=$1 AND enabled AND (language='*' OR language=$2) ORDER BY term LIMIT 50`, [actor.userId, language])).rows);
  return terms.map(term => term.preferred).join(', ').slice(0, 800);
}

export function terminologyRoutes(app: Express): void {
  // Registered before `/terminology/:action` so the dedicated interaction
  // route is not shadowed. Same authentication and per-clinician limiting as
  // the dictionary: an interaction query is a signed-in clinical action.
  interactionRoutes(app, [authenticate, limiter(60, 60_000), async (req,_res,next) => {
    if (process.env.DRUGBANK_API_KEY) await refuseLegacyEgress(req.actor, 'DrugBank');
    next();
  }]);

  app.post('/terminology/drug-reference', authenticate, limiter(20, 60_000), async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const input = referenceRequest.safeParse(req.body);
    if (!input.success) return res.sendStatus(400);
    const clinic = await withoutActor(
      async (tx) =>
        (
          await tx.query(
            `SELECT id,public.clinic_today()::text AS day FROM private.preferred_practice($1)
      WHERE country='CA' AND member_role IN ('owner','admin','provider')`,
            [req.actor.userId],
          )
        ).rows[0],
    );
    if (!clinic) return res.sendStatus(403);
    const reference = await licensedReference(clinic.id, input.data.din, clinic.day);
    if (!reference) return res.status(503).json({ error: 'Current licensed product reference unavailable.' });
    res.json(reference);
  });
  app.post('/terminology/:action', authenticate, limiter(90, 60_000), async (req, res) => {
    const body = req.body ?? {};
    const action = String(req.params.action);
    if (action === 'list') {
      const rows = await withActor(req.actor, async tx => (await tx.query<Term>('SELECT id,term,preferred,language,enabled,version FROM public.physician_terminology WHERE physician_id=$1 ORDER BY term LIMIT 200', [req.actor.userId])).rows);
      return res.json(rows);
    }
    if (!['save', 'undo'].includes(action)) return res.status(404).json({ error: 'No such dictionary operation' });
    if (action === 'save') { const invalid = validateTerm(body); if (invalid) return res.status(400).json({ error: invalid }); }
    if ((body.id != null && !uuid(body.id)) || (action === 'undo' && !uuid(body.id))) return res.status(400).json({ error: 'Invalid dictionary entry' });
    try {
      const result = await withActor(req.actor, async tx => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['terminology:' + req.actor.userId]);
        let previous: Term | null = null;
        if (body.id) {
          previous = (await tx.query<Term>('SELECT id,term,preferred,language,enabled,version FROM public.physician_terminology WHERE id=$1 AND physician_id=$2 FOR UPDATE', [body.id, req.actor.userId])).rows[0] ?? null;
          if (!previous) return { status: 404, error: 'Dictionary entry not found' };
          if (body.expectedVersion !== previous.version) return { status: 409, error: 'Dictionary changed. Reload before editing.' };
        }
        let values = body;
        if (action === 'undo' && previous) {
          const history = (await tx.query<{ previous: Term | null }>('SELECT previous FROM public.physician_terminology_history WHERE entry_id=$1 AND physician_id=$2 AND resulting_version=$3', [previous.id, req.actor.userId, previous.version])).rows[0];
          if (!history) return { status: 409, error: 'No previous revision is available' };
          values = history.previous ?? { ...previous, enabled: false };
        }
        let row: Term;
        if (previous) {
          row = (await tx.query<Term>('UPDATE public.physician_terminology SET term=$3,preferred=$4,language=$5,enabled=$6,version=version+1,updated_at=now() WHERE id=$1 AND physician_id=$2 RETURNING id,term,preferred,language,enabled,version', [previous.id, req.actor.userId, values.term.trim(), values.preferred.trim(), values.language, values.enabled])).rows[0]!;
        } else {
          const count = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM public.physician_terminology WHERE physician_id=$1', [req.actor.userId])).rows[0]?.n ?? 0;
          if (count >= 200) return { status: 400, error: 'Dictionary limit reached (200 entries)' };
          row = (await tx.query<Term>('INSERT INTO public.physician_terminology(physician_id,term,preferred,language,enabled) VALUES ($1,$2,$3,$4,$5) RETURNING id,term,preferred,language,enabled,version', [req.actor.userId, values.term.trim(), values.preferred.trim(), values.language, values.enabled])).rows[0]!;
        }
        await tx.query('INSERT INTO public.physician_terminology_history(entry_id,physician_id,previous,resulting_version,action) VALUES ($1,$2,$3,$4,$5)', [row.id, req.actor.userId, previous ? JSON.stringify(previous) : null, row.version, action]);
        return { status: 200, row };
      });
      return res.status(result.status).json(result.row ?? { error: result.error });
    } catch {
      return res.status(409).json({ error: 'Dictionary change was not saved. Check for a duplicate term and reload.' });
    }
  });
}
