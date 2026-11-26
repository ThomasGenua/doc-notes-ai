import { randomUUID } from 'node:crypto';
const db = await import('./src/db.js');
const { canAccessChart } = await import('./src/authz/coverage.js');
const uid = randomUUID(); const pid = randomUUID();
await db.withoutActor(async (tx) => {
  await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [uid, `probe-${uid}@test.local`]);
  await tx.query('INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,%s,%s)'.replace(/%s/g,"'P'"), [pid, uid]);
});
process.env.PILOT_TENANCY_MODE = 'team-coverage';
console.log('owner access =', await canAccessChart({ userId: uid, email: 'x' }, pid, { write: false }));
const raw = await db.adminPool.query('select physician_id, (physician_id=$2) as is_owner from public.patients where id=$1', [pid, uid]);
console.log('row =', raw.rows);
await db.withoutActor(async (tx) => { await tx.query("SET LOCAL app.allow_destructive_purge='on'"); });
await db.pool.end(); await db.adminPool.end?.();
