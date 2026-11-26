import type { Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { withActor } from '../db.js';
import { InstructionError, uuid } from '../instructions/shared.js';
import { workspaceAction } from './workspaces.js';
import { workspaceFailure } from './failure.js';
import { phraseInput } from './validation.js';
import { recordingUploadAction } from './recording-uploads.js';
import { clinicCheckRoutes } from './clinic-check.js';
import { clinicUploadRoutes } from './clinic-upload.js';

export function scribeRoutes(app: Express): void {
  clinicCheckRoutes(app, authenticate, limiter(3, 60000));
  clinicUploadRoutes(app, authenticate, limiter(3, 60000), limiter(12, 60000));
  app.post('/scribe/recordings/:action', authenticate, limiter(120, 60000), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await recordingUploadAction(req.actor, String(req.params.action), req.body ?? {})); }
    catch (error) {
      if (error instanceof InstructionError) return res.status(error.status).json({ error: error.message });
      // Never emit signed URLs, keys, audio, patient IDs or provider bodies.
      req.log.error('recording operation could not be confirmed');
      res.status(503).json({ error: 'Recording operation could not be confirmed. Keep your audio and retry explicitly.' });
    }
  });
  app.post('/scribe/workspace/:action', authenticate, limiter(120, 60000), async (req, res) => {
    try { res.json(await workspaceAction(req.actor, String(req.params.action), req.body ?? {})); }
    catch (error) {
      const refusal = workspaceFailure(error);
      if (refusal) return res.status(refusal.status).json({ error: refusal.message });
      req.log.error('workspace operation failed');
      res.status(500).json({ error: 'Workspace operation could not be confirmed' });
    }
  });
  app.post('/scribe/phrases/:action', authenticate, limiter(60, 60000), async (req, res) => {
    const action = String(req.params.action);
    const body = req.body ?? {};
    if (!['list', 'save', 'delete'].includes(action)) return res.status(400).json({ error: 'Unknown phrase action' });
    const parsed = action === 'save' ? phraseInput.safeParse({ shortcut: body.shortcut, body: body.body, spokenTrigger:body.spokenTrigger }) : null;
    if (parsed && !parsed.success) return res.status(400).json({ error: 'Use a shortcut such as .followup and text of at most 5000 characters' });
    if (action !== 'list' && (!uuid(body.id) || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0)) return res.status(400).json({ error: 'A phrase ID and version are required' });
    const result = await withActor(req.actor, async tx => {
      if (action === 'list') return (await tx.query('SELECT id,shortcut,body,version,spoken_trigger AS "spokenTrigger" FROM public.scribe_phrases WHERE physician_id=$1 ORDER BY shortcut', [req.actor.userId])).rows;
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`phrase:${req.actor.userId}:${body.id}`]);
      if (action === 'delete') {
        const result = await tx.query('DELETE FROM public.scribe_phrases WHERE id=$1 AND physician_id=$2 AND version=$3 RETURNING id', [body.id, req.actor.userId, body.expectedVersion]);
        if (!result.rowCount) throw new InstructionError(409, 'Phrase changed. Reload before deleting.');
        return { deleted: true };
      }
      // Caller-generated IDs make a lost create response safely retryable.
      const prior = (await tx.query('SELECT * FROM public.scribe_phrases WHERE id=$1 AND physician_id=$2 FOR UPDATE', [body.id, req.actor.userId])).rows[0];
      const alias=parsed!.data!.spokenTrigger===undefined?(prior?.spoken_trigger??null):parsed!.data!.spokenTrigger;
      if (prior && prior.shortcut === parsed!.data!.shortcut && prior.body === parsed!.data!.body && prior.spoken_trigger===alias)
        return {id:prior.id,shortcut:prior.shortcut,body:prior.body,version:prior.version,spokenTrigger:alias};
      if ((prior?.version ?? 0) !== body.expectedVersion) throw new InstructionError(409, 'Phrase changed. Reload before saving.');
      const args=[body.id,req.actor.userId,parsed!.data!.shortcut,parsed!.data!.body,alias];
      const sql=prior?'UPDATE public.scribe_phrases SET shortcut=$3,body=$4,spoken_trigger=$5,version=version+1,updated_at=now() WHERE id=$1 AND physician_id=$2':
        'INSERT INTO public.scribe_phrases(id,physician_id,shortcut,body,spoken_trigger) VALUES($1,$2,$3,$4,$5)';
      return (await tx.query(sql+' RETURNING id,shortcut,body,version,spoken_trigger AS "spokenTrigger"',args)).rows[0];
    }).catch(e=>{if(e instanceof InstructionError){res.status(e.status).json({error:e.message});return;}
      if((e as {code?:string}).code==='23505'){res.status(409).json({error:'Choose a different shortcut or spoken trigger.'});return;}throw e;});
    if(res.headersSent)return;
    res.json(result);
  });
}
