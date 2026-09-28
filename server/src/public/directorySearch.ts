import { Router, type Express } from 'express';
import { limiter } from '../middleware.js';
import { withoutActor } from '../db.js';
import { directorySearchTerm, escapeIlike } from './ilike.js';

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
 */
export function directorySearchRoutes(app: Express): void {
  const router = Router();

  // Generous relative to the AI route below: this is a read-only query
  // against an indexed table, not a paid inference call, so the limit exists
  // to slow scraping rather than to bound cost.
  router.get('/public/doctors', limiter(30, 60_000), async (req, res) => {
    const city = directorySearchTerm(req.query.city);
    const region = directorySearchTerm(req.query.region);
    const specialty = directorySearchTerm(req.query.specialty);
    const acceptingOnly = req.query.acceptingOnly === 'true';

    // A bare "list everyone who opted in" is not a search, and a directory
    // with real coverage would make that a meaningful privacy leak of who is
    // listed at all. Requiring one filter of at least two characters keeps
    // this a lookup rather than a dump — `a` and `%` match nearly every row.
    if (!city && !region && !specialty) {
      return void res
        .status(400)
        .json({ error: 'Provide a city, region, or specialty to search.' });
    }

    const { rows } = await withoutActor((tx) =>
      tx.query<ListingRow>(
        `SELECT physician_id, display_name, specialty, city, region,
                accepting_new_patients, contact_url, bio
           FROM public.physician_directory_listings
          WHERE listed_publicly = true
            AND ($1::text IS NULL OR city ILIKE '%' || $1 || '%' ESCAPE '\\')
            AND ($2::text IS NULL OR region ILIKE '%' || $2 || '%' ESCAPE '\\')
            AND ($3::text IS NULL OR specialty ILIKE '%' || $3 || '%' ESCAPE '\\')
            AND (NOT $4 OR accepting_new_patients)
          ORDER BY display_name
          LIMIT 50`,
        [city && escapeIlike(city), region && escapeIlike(region), specialty && escapeIlike(specialty), acceptingOnly],
      ),
    );

    res.json({ doctors: rows });
  });

  app.use(router);
}

interface ListingRow {
  physician_id: string;
  display_name: string;
  specialty: string;
  city: string;
  region: string;
  accepting_new_patients: boolean;
  contact_url: string;
  bio: string;
}

