/**
 * Mints a lab integration key for one physician.
 *
 *   npm run lab-key:create -- doctor@example.com "Provincial Lab Co"
 *
 * The plaintext key is printed once, here, and never stored — only its
 * SHA-256 hash is written to lab_integration_keys. Hand it to the lab as the
 * X-Lab-Interface-Key value; there is no way to recover it afterward, so if
 * it's lost the fix is to create a new one and revoke this row, not to look
 * this one up.
 *
 * Runs as the ADMIN role: minting a credential that identifies a physician is
 * an operator action, the same reasoning pilot-report.ts uses for reading
 * pilot metrics, not something reachable through the API role's RLS-scoped
 * connection.
 */
import { randomBytes, createHash } from 'node:crypto';
import pg from 'pg';

const url = process.env.DATABASE_ADMIN_URL;
if (!url) {
  console.error('create-lab-integration-key: DATABASE_ADMIN_URL is required');
  process.exit(2);
}

const [, , email, label] = process.argv;
if (!email) {
  console.error('Usage: npm run lab-key:create -- <physician-email> [label]');
  process.exit(2);
}

const pool = new pg.Pool({ connectionString: url });

async function main() {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM public.users WHERE email = $1`,
    [email],
  );
  const user = rows[0];
  if (!user) {
    console.error(`create-lab-integration-key: no user found for ${email}`);
    process.exitCode = 1;
    return;
  }

  const key = randomBytes(32).toString('base64url');
  const keyHash = createHash('sha256').update(key).digest('hex');

  await pool.query(
    `INSERT INTO public.lab_integration_keys (physician_id, key_hash, label)
     VALUES ($1, $2, $3)`,
    [user.id, keyHash, label ?? null],
  );

  console.log(`Lab integration key created for ${email}${label ? ` (${label})` : ''}.`);
  console.log('Send this to the lab as the X-Lab-Interface-Key header value.');
  console.log('It is shown once and cannot be recovered — only its hash is stored:');
  console.log('');
  console.log(key);
}

main()
  .catch((err) => {
    console.error('create-lab-integration-key: failed', err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
