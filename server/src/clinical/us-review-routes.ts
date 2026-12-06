import { Router, type Express } from 'express';
import { z } from 'zod';
import { withActor } from '../db.js';
import { authenticate, limiter, requireClinicalAccess } from '../middleware.js';
import { auditReview, confirmedReview, signedReview, usBillingEnabled } from '../ai/usSignedReview.js';

export function usReviewRoutes(app: Express) {
  const router = Router();
  router.use(authenticate, requireClinicalAccess, limiter(60, 60_000));
  router.use((_req, res, next) => { if (!usBillingEnabled()) res.sendStatus(404); else next(); });
  router.param('id', (_req, res, next, id) => { if (!z.uuid().safeParse(id).success) res.sendStatus(404); else next(); });
  router.get('/:id', async (req, res) => {
    const result = await withActor(req.actor, async tx => {
      const row = await signedReview(tx, req.actor, req.params.id);
      if (!row) return null;
      await auditReview(tx, req.actor, row.note_id, row.patient_id, 'view', 'review_opened', row.revision);
      return { revision: row.revision, review: row.confirmed };
    });
    if (!result) return void res.sendStatus(404);
    res.json(result);
  });
  router.put('/:id', async (req, res) => {
    const input = z.object({ revision: z.number().int().nonnegative(), review: confirmedReview }).strict().safeParse(req.body);
    if (!input.success) return void res.status(400).json({ error: 'Check the service date, place, codes, modifiers and units.' });
    const { revision, review } = input.data;
    const status = await withActor(req.actor, async tx => {
      const row = await signedReview(tx, req.actor, req.params.id);
      if (!row) return 404;
      if (review.codes.some(c => !row.notes.includes(c.quote))) return 400;
      const keys = review.codes.map(c => [c.system,c.code,...(c.system === 'CPT' ? c.modifiers : [])].join('/'));
      if (new Set(keys).size !== keys.length) return 400;
      const updated = await tx.query('UPDATE private.us_signed_reviews SET confirmed=$3, revision=revision+1 WHERE note_id=$1 AND revision=$2',
        [row.note_id,revision,JSON.stringify(review)]);
      if (!updated.rowCount) return 409;
      await auditReview(tx, req.actor, row.note_id, row.patient_id, 'update', 'clinician_confirmed_codes', revision + 1);
      return 200;
    });
    if (status !== 200) return void res.status(status).json({ error: 'Confirmation could not be saved. Reload the signed note review.' });
    res.json({ revision: revision + 1, review });
  });

  router.post('/:id/export', async (req, res) => {
    const input = z.object({ format: z.enum(['pdf','csv']), revision: z.number().int().positive() }).strict().safeParse(req.body);
    if (!input.success) return void res.sendStatus(400);
    const result = await withActor(req.actor, async tx => {
      const row = await signedReview(tx, req.actor, req.params.id);
      if (!row) return { status: 404 } as const;
      if (row.revision !== input.data.revision) return { status: 409 } as const;
      const confirmed = row.confirmed;
      if (!confirmed || !['CPT','ICD-10-CM'].every(system => confirmed.codes.some(c => c.system === system))) return { status: 422 } as const;
      const { rows: [details] } = await tx.query(`SELECT pr.name AS practice,pr.address AS practice_address,pr.npi AS practice_npi,
        f.full_name AS provider,f.individual_npi AS provider_npi,
        pt.first_name,pt.last_name,to_char(pt.date_of_birth,'YYYY-MM-DD') AS date_of_birth,pt.address,pt.us_state,pt.us_zip
        FROM public.practices pr JOIN public.profiles f ON f.user_id=$2 JOIN public.patients pt ON pt.id=$3 AND pt.physician_id=$2
        WHERE pr.id=$1 AND pr.country='US' AND private.valid_npi(pr.npi) AND private.valid_npi(f.individual_npi)`, [row.practice_id,req.actor.userId,row.patient_id]);
      if (!details?.practice_npi || !details.provider_npi || !details.provider) return { status: 422 } as const;
      const { rows: insurance } = await tx.query(`SELECT is_primary,payer_name,member_id,group_number,subscriber_name,relationship_to_patient,plan_type
        FROM public.patient_insurance WHERE patient_id=$1 AND physician_id=$2
        AND (effective_date IS NULL OR effective_date <= $3::date) AND (termination_date IS NULL OR termination_date >= $3::date)
        ORDER BY is_primary DESC,id`, [row.patient_id,req.actor.userId,confirmed.date]);
      await auditReview(tx,req.actor,row.note_id,row.patient_id,'export','download_' + input.data.format,row.revision);
      return { status: 200, data: { details, insurance, date: confirmed.date, pos: confirmed.pos,
        codes: confirmed.codes.map(c => c.system === 'CPT' ? { system: c.system, code: c.code, modifiers: c.modifiers, units: c.units } : { system: c.system, code: c.code }) } } as const;
    }, { repeatableRead: true });
    if (result.status !== 200) return void res.status(result.status).json({ error: 'Check the saved review, both NPIs and confirmed diagnosis and procedure codes.' });
    res.json(result.data);
  });
  app.use('/us-billing/notes', router);
}
