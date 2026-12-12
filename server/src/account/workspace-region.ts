import type { Express, Request } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { withActor, type Actor, type Executor } from '../db.js';
import { authenticate } from '../middleware.js';

const preference = z.enum(['auto', 'practice', 'CA', 'US', 'GB', 'international']);
const change = z.object({ preference, previous: preference }).strict();

export function signInCountryHint(req: Request): string | null {
  const header = config.SIGN_IN_COUNTRY_HEADER;
  if (!header) return null;
  const value = req.get(header)?.trim().toUpperCase();
  // These providers use XX or T1 for unmatched or anonymous traffic.
  return value && /^[A-Z]{2}$/.test(value) && value !== 'XX' && value !== 'ZZ' ? value : null;
}

// Same membership precedence as src/lib/practice.ts, including the tie breaker.
export async function regionalPractice(tx: Executor, actor: Actor) {
  const { rows } = await tx.query<{ id: string; name: string; country: string; subdivision: string | null; role: string }>(
    `SELECT p.id,p.name,p.country,p.subdivision,m.role FROM public.practice_members m
     JOIN public.practices p ON p.id=m.practice_id
     WHERE m.user_id=$1 AND m.is_active IS DISTINCT FROM false
     ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'provider' THEN 2
                  WHEN 'staff' THEN 3 ELSE 4 END, m.joined_at ASC NULLS LAST, p.id LIMIT 1`, [actor.userId],
  );
  return rows[0] ?? null;
}

export async function accountRegion(tx: Executor, actor: Actor) {
  const practice = await regionalPractice(tx, actor);
  const profile = (await tx.query<{ country: string | null; province: string | null; featured_region: string }>(
    'SELECT country,province,featured_region FROM public.profiles WHERE user_id=$1', [actor.userId],
  )).rows[0];
  return {
    practiceCountry: practice?.country ?? null, practiceSubdivision: practice?.subdivision ?? null,
    profileCountry: profile?.country ?? null, profileProvince: profile?.province ?? null,
    preference: profile?.featured_region ?? 'auto',
  };
}

export function workspaceRegionRoutes(app: Express) {
  app.get('/account/workspace-region', authenticate, async (req, res) => {
    const state = await withActor(req.actor, tx => accountRegion(tx, req.actor));
    res.set('Cache-Control', 'private, no-store').json({ ...state, signInCountry: signInCountryHint(req) });
  });
  app.put('/account/workspace-region', authenticate, async (req, res) => {
    const body = change.safeParse(req.body);
    if (!body.success) { res.status(400).json({ error: 'Choose a supported featured region.' }); return; }
    const saved = await withActor(req.actor, async tx => {
      // Replaying a successful write is safe. A stale tab cannot overwrite a newer choice.
      const result = await tx.query(
        `INSERT INTO public.profiles AS p (user_id,country,featured_region)
         SELECT $1,NULL,$2 WHERE $3='auto' OR EXISTS (SELECT 1 FROM public.profiles WHERE user_id=$1)
         ON CONFLICT(user_id) DO UPDATE SET featured_region=excluded.featured_region
         WHERE p.featured_region IN ($2,$3) RETURNING user_id`, [req.actor.userId, body.data.preference, body.data.previous],
      );
      return result.rowCount ? accountRegion(tx, req.actor) : null;
    });
    if (!saved) { res.status(409).json({ error: 'The region setting changed or the profile is unavailable. Reload it and try again.' }); return; }
    res.set('Cache-Control', 'private, no-store').json({ ...saved, signInCountry: signInCountryHint(req) });
  });
}
