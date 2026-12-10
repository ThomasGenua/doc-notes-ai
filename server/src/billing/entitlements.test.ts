import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { plansForAccount } from './plans.js';

it('meters typed notes for all four paid plans and excludes staff transcription in SQL', {
  skip: !process.env.DATABASE_URL || !process.env.DATABASE_ADMIN_URL,
}, async () => {
  const { adminPool, pool } = await import('../db.js');
  const { reserveUsage, releaseUsage } = await import('./entitlements.js');
  const ids = { doctor: randomUUID(), admin_staff: randomUUID() };
  try {
    for (const role of ['doctor', 'admin_staff'] as const) {
      const id = ids[role];
      await adminPool.query(`INSERT INTO public.users (id,email,platform_role,professional_verification_status)
        VALUES ($1,$2,$3,$4)`, [id, id + '@example.test', role, role === 'doctor' ? 'verified' : 'not_required']);
      for (const key of plansForAccount(role)) {
        for (const status of ['trialing', 'active', 'canceled', 'incomplete']) {
          await adminPool.query(`INSERT INTO public.gptdoc_subscriptions (user_id,plan_key,status) VALUES ($1,$2,$3)
            ON CONFLICT (user_id) DO UPDATE SET plan_key=EXCLUDED.plan_key,status=EXCLUDED.status`, [id, key, status]);
          const allowed = status === 'active' || status === 'trialing';
          const note = await reserveUsage(id, 'ai_note', 1);
          assert.equal(note.allowed, allowed);
          if (note.allowed) {
            assert.equal(note.planKey, key);
            await releaseUsage(note.id);
          }
          const audio = await reserveUsage(id, 'transcription_second', 1);
          assert.equal(audio.allowed, allowed && role === 'doctor');
          if (audio.allowed) await releaseUsage(audio.id);
        }
        const { rows } = await adminPool.query('SELECT trial_used_at FROM public.gptdoc_subscriptions WHERE user_id=$1', [id]);
        assert.ok(rows[0].trial_used_at, 'trial history survives canceling and starting another checkout');
      }
    }
    await adminPool.query("UPDATE public.gptdoc_subscriptions SET plan_key='admin_monthly', status='trialing' WHERE user_id=$1", [ids.doctor]);
    assert.equal((await reserveUsage(ids.doctor, 'ai_note', 1)).allowed, false);
  } finally {
    await adminPool.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [Object.values(ids)]);
    await Promise.all([...new Set([pool, adminPool])].map(db => db.end()));
  }
});
