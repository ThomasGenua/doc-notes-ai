import { readFile, stat } from 'node:fs/promises';
import pg from 'pg';
import { databaseTls } from '../src/databaseTls.js';
import { exchangeManifest, provisionExchange } from '../src/clinical/connected/exchange-provisioning.js';

const [path] = process.argv.slice(2);
if (!process.env.DATABASE_ADMIN_URL || !path)
  throw Error(
    'Use clinical:exchange MANIFEST.json or clinical:exchange pending with operator database credentials.',
  );
const db = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL, ssl: databaseTls() });
try {
  await db.connect();
  if (path === 'pending') {
    console.log(
      JSON.stringify(
        (
          await db.query(
            "SELECT id,name,specialty,region,version,headings,instructions FROM private.community_templates WHERE state='pending' ORDER BY created_at LIMIT 100",
          )
        ).rows,
        null,
        2,
      ),
    );
  } else {
    if ((await stat(path)).size > 25 * 1024 * 1024) throw Error('Manifest exceeds 25 MB.');
    const data = exchangeManifest.parse(JSON.parse(await readFile(path, 'utf8')));
    await db.query('BEGIN');
    await provisionExchange(db, data);
    await db.query('COMMIT');
    console.log('Applied', data.action);
  }
} catch {
  await db.query('ROLLBACK').catch(() => {});
  console.error('No operation confirmed. Check the manifest, operator credentials and current revision.');
  process.exitCode = 1;
} finally {
  await db.end();
}
