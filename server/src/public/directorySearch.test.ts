import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * The unauthenticated half of "find a doctor near you". The claim that
 * matters is what a stranger with no account can and cannot see: opted-in
 * listings are found by their fields, everything else about a physician's
 * account — including a physician who has never opted in — is invisible,
 * and a bare request with no filter is refused rather than treated as
 * "list everyone".
 *
 * Requires a database, gated like the other integration tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('the public doctor directory search', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  const physicianIds: string[] = [];

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.physician_directory_listings WHERE physician_id = ANY($1)`, [
        physicianIds,
      ]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1)`, [physicianIds]);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  async function seedListing(overrides: Partial<{
    listed_publicly: boolean;
    display_name: string;
    specialty: string;
    city: string;
    region: string;
    accepting_new_patients: boolean;
  }>): Promise<string> {
    const id = randomUUID();
    physicianIds.push(id);
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
        [id, `directory-search-${id}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.physician_directory_listings
           (physician_id, listed_publicly, display_name, specialty, city, region, accepting_new_patients)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          overrides.listed_publicly ?? true,
          overrides.display_name ?? 'Dr. Test Physician',
          overrides.specialty ?? 'Family Medicine',
          overrides.city ?? 'Ottawa',
          overrides.region ?? 'ON',
          overrides.accepting_new_patients ?? true,
        ],
      );
    });
    return id;
  }

  const search = (query: string) => fetch(`${baseUrl}/public/doctors?${query}`);

  it('needs no bearer token', async () => {
    await seedListing({ city: 'Kingston' });
    const res = await search('city=Kingston');
    assert.equal(res.status, 200);
  });

  it('refuses a bare request with no filter, rather than listing everyone', async () => {
    const res = await search('');
    assert.equal(res.status, 400);
  });

  it('finds a listed physician by city', async () => {
    const id = await seedListing({ city: `Uniqueville-${randomUUID()}`, display_name: 'Dr. Findable' });
    const city = (await db.withoutActor((tx) =>
      tx.query<{ city: string }>(`SELECT city FROM public.physician_directory_listings WHERE physician_id = $1`, [id]),
    )).rows[0]!.city;

    const res = await search(`city=${encodeURIComponent(city)}`);
    const body = (await res.json()) as { doctors: Array<{ display_name: string }> };
    assert.ok(body.doctors.some((d) => d.display_name === 'Dr. Findable'));
  });

  it('never returns a physician who has not opted in', async () => {
    const marker = `Notlisted-${randomUUID()}`;
    await seedListing({ listed_publicly: false, city: marker, display_name: 'Dr. Hidden' });

    const res = await search(`city=${encodeURIComponent(marker)}`);
    const body = (await res.json()) as { doctors: Array<{ display_name: string }> };
    assert.equal(body.doctors.some((d) => d.display_name === 'Dr. Hidden'), false);
  });

  it('drops a listing whose account is suspended or whose licence was turned down, and keeps one still in review', async () => {
    const marker = `Standing-${randomUUID()}`;
    const names = async () => {
      const body = (await (await search(`city=${encodeURIComponent(marker)}`)).json()) as { doctors: Array<{ display_name: string }> };
      return body.doctors.map((d) => d.display_name).sort();
    };
    const account = async (display_name: string, change: string) => {
      const id = await seedListing({ city: marker, display_name });
      await db.withoutActor((tx) => tx.query(`UPDATE public.users SET ${change} WHERE id = $1`, [id]));
    };
    await account('Dr. In Review', `professional_verification_status = 'pending'`);
    await account('Dr. Verified', `professional_verification_status = 'verified'`);
    await account('Dr. Suspended', `is_active = false`);
    await account('Dr. Licence Suspended', `professional_verification_status = 'suspended'`);
    await account('Dr. Turned Down', `professional_verification_status = 'rejected'`);
    assert.deepEqual(await names(), ['Dr. In Review', 'Dr. Verified']);
  });

  it('filters accepting-new-patients only when asked', async () => {
    const marker = `Accepting-${randomUUID()}`;
    await seedListing({ city: marker, accepting_new_patients: true, display_name: 'Dr. Open' });
    await seedListing({ city: marker, accepting_new_patients: false, display_name: 'Dr. Full' });

    const all = (await (await search(`city=${encodeURIComponent(marker)}`)).json()) as {
      doctors: Array<{ display_name: string }>;
    };
    assert.equal(all.doctors.length, 2);

    const acceptingOnly = (await (
      await search(`city=${encodeURIComponent(marker)}&acceptingOnly=true`)
    ).json()) as { doctors: Array<{ display_name: string }> };
    assert.equal(acceptingOnly.doctors.length, 1);
    assert.equal(acceptingOnly.doctors[0]!.display_name, 'Dr. Open');
  });

  it('a wildcard is not a request to list every opted-in physician', async () => {
    const marker = `Wild-${randomUUID()}`;
    await seedListing({ city: marker, display_name: 'Dr. Wildcard Target' });

    // Long enough to be accepted, so the escaping (not the length rule) is
    // what keeps it from matching every row.
    const res = await search('city=%25%25%25');
    assert.equal(res.status, 200);
    const body = (await res.json()) as { doctors: Array<{ display_name: string }> };
    assert.equal(
      body.doctors.some((d) => d.display_name === 'Dr. Wildcard Target'),
      false,
    );
  });

  it('a one- or two-letter city or specialty is refused, not answered with most of the directory', async () => {
    await seedListing({ city: 'Kingston', specialty: 'Dermatology', display_name: 'Dr. Broad Match' });
    for (const query of ['city=a', 'city=ki', 'specialty=d', 'specialty=de', 'city=%25', 'region=O', 'city=a&region=ON']) {
      const res = await search(query);
      assert.equal(res.status, 400, query);
      const body = (await res.json()) as { error: string; doctors?: unknown };
      assert.match(body.error, /at least 3 letters/, query);
      assert.equal(body.doctors, undefined, query);
    }
  });

  it('a short filter is padded with whitespace to nothing, not to a match', async () => {
    const res = await search('city=%20%20a%20%20');
    assert.equal(res.status, 400);
  });

  it('a province code and a three-letter name are enough', async () => {
    // Exactly at the minimum: accepted. Whether a seeded row is in the first
    // 50 by name is not the point here, so the shortest forms only check status.
    for (const query of ['region=ON', 'city=Ely', 'specialty=ENT']) {
      assert.equal((await search(query)).status, 200, query);
    }
    const marker = `Ent-${randomUUID()}`;
    await seedListing({ specialty: marker, display_name: 'Dr. Short Enough' });
    const body = (await (await search(`specialty=${encodeURIComponent(marker)}`)).json()) as {
      doctors: Array<{ display_name: string }>;
    };
    assert.ok(body.doctors.some((d) => d.display_name === 'Dr. Short Enough'));
  });

  it('does not expose the physician account email or id, only the listing fields', async () => {
    const marker = `NoEmail-${randomUUID()}`;
    await seedListing({ city: marker });
    const body = (await (await search(`city=${encodeURIComponent(marker)}`)).json()) as {
      doctors: Array<Record<string, unknown>>;
    };
    assert.equal('email' in body.doctors[0]!, false);
    // An account id is what a practice owner needed to enrol someone (0047).
    assert.equal('physician_id' in body.doctors[0]!, false);
  });
});
