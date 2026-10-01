import { createHash } from 'node:crypto';
import { withActor, type Actor } from '../db.js';
import { InstructionError, uuid } from '../instructions/shared.js';
import { normalizeFaxNumber } from '../fax/provider.js';
import { contactInput } from './validation.js';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const clean = (value: string | undefined) => (value ?? '').trim();
const phone = (value: string | undefined, label: string) => {
  const text = clean(value);
  if (!text) return '';
  const normalized = normalizeFaxNumber(text);
  if (!normalized) throw new InstructionError(400, `${label} must be a 10-digit number`);
  return normalized;
};

export async function contactAction(actor: Actor, action: string, body: Record<string, unknown>) {
  if (action === 'contact-list') {
    return withActor(actor, async tx => {
      const rows = (await tx.query(
        `SELECT id,name,organization,specialty,address,phone,fax,notes,requirements,status,favorite,last_verified_on,last_used_at,version,updated_at
           FROM public.referral_contacts WHERE physician_id=$1 AND ($2::boolean OR status='active')
          ORDER BY favorite DESC, last_used_at DESC NULLS LAST, name ASC LIMIT 200`,
        [actor.userId, body.includeArchived === true])).rows;
      return { items: rows };
    });
  }
  if (action === 'contact-archive' || action === 'contact-restore') {
    if (!uuid(body.id) || !Number.isSafeInteger(body.expectedVersion)) throw new InstructionError(400, 'Invalid recipient');
    return withActor(actor, async tx => {
      const row = (await tx.query(
        `UPDATE public.referral_contacts SET status=$3, version=version+1, updated_at=now()
          WHERE id=$1 AND physician_id=$2 AND version=$4 RETURNING id,status,version`,
        [body.id, actor.userId, action === 'contact-archive' ? 'archived' : 'active', body.expectedVersion])).rows[0];
      if (!row) throw new InstructionError(409, 'Recipient changed in another tab. Reload it before editing.');
      return row;
    });
  }
  if (action !== 'contact-save') throw new InstructionError(400, 'Unknown letter action');
  const parsed = contactInput.safeParse(body);
  if (!parsed.success) throw new InstructionError(400, 'Invalid recipient');
  const value = parsed.data;
  const fax = phone(value.fax, 'Fax number');
  const tel = phone(value.phone, 'Phone number');
  const payloadHash = sha(JSON.stringify([value.name, clean(value.organization), clean(value.specialty), clean(value.address), tel, fax, clean(value.notes), clean(value.requirements), Boolean(value.favorite), value.lastVerifiedOn ?? null]));
  return withActor(actor, async tx => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`referral-contact:${value.id}`]);
    const prior = (await tx.query('SELECT * FROM public.referral_contacts WHERE id=$1 AND physician_id=$2 FOR UPDATE', [value.id, actor.userId])).rows[0];
    if (prior && prior.mutation_id === value.mutationId) {
      if (prior.payload_hash !== payloadHash) throw new InstructionError(409, 'Mutation key was reused for different contents');
      return prior;
    }
    if ((prior?.version ?? 0) !== value.expectedVersion) {
      throw new InstructionError(409, 'Recipient changed in another tab. Reload it before editing.');
    }
    const nameKey = value.name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!value.confirmDuplicate) {
      const similar = (await tx.query<{ id: string; name: string }>(
        `SELECT id, name FROM public.referral_contacts
          WHERE physician_id=$1 AND id<>$2 AND status='active'
            AND (lower(regexp_replace(name, '\\s+', ' ', 'g'))=$3 OR ($4 <> '' AND fax=$4))
          LIMIT 3`,
        [actor.userId, value.id, nameKey, fax])).rows;
      if (similar.length) throw new InstructionError(409, 'A similar recipient already exists');
    }
    if (prior) {
      return (await tx.query(`UPDATE public.referral_contacts SET name=$3, organization=$4, specialty=$5, address=$6, phone=$7, fax=$8,
          notes=$9, requirements=$10, favorite=$11, last_verified_on=$12, version=version+1, mutation_id=$13, payload_hash=$14, updated_at=now()
        WHERE id=$1 AND physician_id=$2 RETURNING *`,
      [value.id, actor.userId, value.name.trim(), clean(value.organization), clean(value.specialty), clean(value.address), tel, fax,
        clean(value.notes), clean(value.requirements), Boolean(value.favorite), value.lastVerifiedOn ?? null, value.mutationId, payloadHash])).rows[0];
    }
    return (await tx.query(`INSERT INTO public.referral_contacts
        (id,physician_id,name,organization,specialty,address,phone,fax,notes,requirements,favorite,last_verified_on,mutation_id,payload_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [value.id, actor.userId, value.name.trim(), clean(value.organization), clean(value.specialty), clean(value.address), tel, fax,
      clean(value.notes), clean(value.requirements), Boolean(value.favorite), value.lastVerifiedOn ?? null, value.mutationId, payloadHash])).rows[0];
  });
}
