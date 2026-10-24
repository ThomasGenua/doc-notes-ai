import { Router, type Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { withActor } from '../db.js';

/**
 * A physician's own row in the public find-a-doctor directory.
 *
 * This is the authenticated half of the feature: a physician viewing and
 * editing their own listing from Settings. The public, unauthenticated half —
 * the search a stranger runs — lives in public/directorySearch.ts and reads
 * this same table through withoutActor() rather than through this route.
 *
 * Every query here is scoped by `withActor`, so RLS (physician_id =
 * auth.uid()) is the enforcement, the same as everywhere else a caller
 * manages their own row. Nothing here can read or write another physician's
 * listing, and there is no admin override — a support request to fix someone
 * else's listing goes through the database directly, not this route.
 */
export function directoryListingRoutes(app: Express): void {
  const router = Router();

  router.get('/account/directory-listing', authenticate, limiter(30, 60_000), async (req, res) => {
    const { rows } = await withActor(req.actor, (tx) =>
      tx.query<ListingRow>(
        `SELECT physician_id, listed_publicly, display_name, specialty, city, region,
                accepting_new_patients, contact_url, bio
           FROM public.physician_directory_listings
          WHERE physician_id = $1`,
        [req.actor.userId],
      ),
    );

    // No row yet is not an error — most physicians will never have opted in.
    // The frontend renders this exactly like a freshly opted-out listing.
    res.json(rows[0] ?? emptyListing());
  });

  router.put('/account/directory-listing', authenticate, limiter(20, 60_000), async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const problem = validateListing(body);
    if (problem) {
      return void res.status(400).json({ error: problem });
    }

    const listing = normalizeListing(body);

    const { rows } = await withActor(req.actor, (tx) =>
      tx.query<ListingRow>(
        `INSERT INTO public.physician_directory_listings
           (physician_id, listed_publicly, display_name, specialty, city, region,
            accepting_new_patients, contact_url, bio, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
         ON CONFLICT (physician_id) DO UPDATE SET
           listed_publicly = EXCLUDED.listed_publicly,
           display_name = EXCLUDED.display_name,
           specialty = EXCLUDED.specialty,
           city = EXCLUDED.city,
           region = EXCLUDED.region,
           accepting_new_patients = EXCLUDED.accepting_new_patients,
           contact_url = EXCLUDED.contact_url,
           bio = EXCLUDED.bio,
           updated_at = now()
         RETURNING physician_id, listed_publicly, display_name, specialty, city, region,
                   accepting_new_patients, contact_url, bio`,
        [
          req.actor.userId,
          listing.listedPublicly,
          listing.displayName,
          listing.specialty,
          listing.city,
          listing.region,
          listing.acceptingNewPatients,
          listing.contactUrl,
          listing.bio,
        ],
      ),
    );

    res.json(rows[0]);
  });

  app.use(router);
}

interface ListingRow {
  physician_id: string;
  listed_publicly: boolean;
  display_name: string;
  specialty: string;
  city: string;
  region: string;
  accepting_new_patients: boolean;
  contact_url: string;
  bio: string;
}

function emptyListing(): Omit<ListingRow, 'physician_id'> {
  return {
    listed_publicly: false,
    display_name: '',
    specialty: '',
    city: '',
    region: '',
    accepting_new_patients: true,
    contact_url: '',
    bio: '',
  };
}

const MAX_LENGTHS = { displayName: 200, specialty: 200, city: 200, region: 200, contactUrl: 500, bio: 1000 };

/**
 * Mirrors the database CHECK constraint deliberately. A physician turning the
 * listing on with an empty display name would otherwise be told by a 500 from
 * the constraint, naming a table they have never heard of — validating the
 * same rule here means the error they see says which field to fill in.
 */
function validateListing(body: Record<string, unknown>): string | null {
  const listedPublicly = body.listedPublicly === true;
  const str = (key: string) => (typeof body[key] === 'string' ? (body[key] as string).trim() : '');

  for (const [key, max] of Object.entries(MAX_LENGTHS)) {
    if (str(key).length > max) return `${key} must be ${max} characters or fewer.`;
  }

  // The contact link renders as an href on a public page. A javascript: URL
  // is not caught by length or by HTML escaping.
  const contactUrl = str('contactUrl');
  if (contactUrl && !/^https?:\/\//i.test(contactUrl)) {
    return 'Contact link must start with http:// or https://.';
  }

  if (listedPublicly) {
    const required: Array<keyof typeof MAX_LENGTHS> = ['displayName', 'specialty', 'city', 'region'];
    const missing = required.filter((key) => str(key).length === 0);
    if (missing.length > 0) {
      return `A public listing needs a name, specialty, city and region. Missing: ${missing.join(', ')}.`;
    }
  }

  return null;
}

function normalizeListing(body: Record<string, unknown>) {
  const str = (key: string) => (typeof body[key] === 'string' ? (body[key] as string).trim() : '');
  return {
    listedPublicly: body.listedPublicly === true,
    displayName: str('displayName'),
    specialty: str('specialty'),
    city: str('city'),
    region: str('region'),
    acceptingNewPatients: body.acceptingNewPatients !== false,
    contactUrl: str('contactUrl'),
    bio: str('bio'),
  };
}
