import { Router, type Express } from 'express';
import { limiter } from '../middleware.js';
import { withoutActor } from '../db.js';
import { escapeIlike } from './ilike.js';

/**
 * The unauthenticated half of "find a doctor near you": a stranger with no
 * account searching physicians who opted in.
 *
 * No `authenticate` here on purpose — that is what makes it findable by
 * someone who has never signed in, which is the whole point. Nothing PHI-
 * shaped reaches this route: it reads one deliberately narrow, public-safe
 * table (physician_directory_listings) and nothing else.
 *
 * Read through withoutActor() rather than withActor(), the same choice
 * auth/service.ts makes for login and registration: there is no actor here
 * to scope by, so the filter that matters — listed_publicly = true — is
 * written explicitly in the SQL rather than left to RLS to enforce alone.
 * The table's own RLS policy makes the same restriction the backstop, not
 * the only gate; see the migration.
 *
 * The account behind a listing is read too. Suspending a clinician, or turning
 * down their licence, left them here as a doctor accepting new patients — and
 * a suspended one cannot sign in to take the listing down.
 */
/**
 * The shortest text a filter may be. One filter is required so this is a
 * lookup rather than a dump, but a lone "a" in `city` matches (ILIKE, substring)
 * most of the directory, which is the same list-everyone-who-opted-in leak with
 * an extra step. City and specialty are names; a region is a two-letter
 * province code.
 */
export const MIN_SEARCH_TEXT = 3;
export const MIN_REGION_TEXT = 2;

export function directorySearchRoutes(app: Express): void {
  const router = Router();

  // Generous relative to the AI route below: this is a read-only query
  // against an indexed table, not a paid inference call, so the limit exists
  // to slow scraping rather than to bound cost.
  router.get('/public/doctors', limiter(30, 60_000), async (req, res) => {
    const city = strParam(req.query.city);
    const region = strParam(req.query.region);
    const specialty = strParam(req.query.specialty);
    const acceptingOnly = req.query.acceptingOnly === 'true';

    // A bare "list everyone who opted in" is not a search, and a directory
    // with real coverage would make that a meaningful privacy leak of who is
    // listed at all. Requiring one filter keeps this a lookup rather than a
    // dump — a visitor who does not know their doctor's city or specialty is
    // not this route's problem to solve.
    if (!city && !region && !specialty) {
      return void res
        .status(400)
        .json({ error: 'Provide a city, region, or specialty to search.' });
    }
    if (
      (city && city.length < MIN_SEARCH_TEXT) ||
      (specialty && specialty.length < MIN_SEARCH_TEXT) ||
      (region && region.length < MIN_REGION_TEXT)
    ) {
      return void res.status(400).json({
        error: `Enter at least ${MIN_SEARCH_TEXT} letters of a city or specialty, or a province.`,
      });
    }

    const { rows } = await withoutActor((tx) =>
      tx.query<ListingRow>(
        // No physician_id: an account id is not a listing field, and this
        // route answers anyone.
        `SELECT l.display_name, l.specialty, l.city, l.region,
                l.accepting_new_patients, l.contact_url, l.bio
           FROM public.physician_directory_listings l
           JOIN public.users u ON u.id = l.physician_id
          WHERE l.listed_publicly = true
            AND u.is_active
            AND u.professional_verification_status NOT IN ('suspended', 'rejected')
            AND ($1::text IS NULL OR l.city ILIKE '%' || $1 || '%' ESCAPE '\\')
            AND ($2::text IS NULL OR l.region ILIKE '%' || $2 || '%' ESCAPE '\\')
            AND ($3::text IS NULL OR l.specialty ILIKE '%' || $3 || '%' ESCAPE '\\')
            AND (NOT $4 OR l.accepting_new_patients)
          ORDER BY l.display_name
          LIMIT 50`,
        [city && escapeIlike(city), region && escapeIlike(region), specialty && escapeIlike(specialty), acceptingOnly],
      ),
    );

    res.json({ doctors: rows });
  });

  app.use(router);
}

interface ListingRow {
  display_name: string;
  specialty: string;
  city: string;
  region: string;
  accepting_new_patients: boolean;
  contact_url: string;
  bio: string;
}

function strParam(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 200) : null;
}
