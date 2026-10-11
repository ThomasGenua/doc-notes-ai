import type { Express } from 'express';
import { z } from 'zod';
import { authenticate, limiter } from '../../middleware.js';
import { WorkflowError, id, parse } from './shared.js';
import { askChart, readSources, sourceCatalog, selection } from './sources.js';
import { withActor } from '../../db.js';
import { pdfAction } from './pdf-service.js';
import { medicationAction } from './medications.js';
import { resultAction } from './results.js';
import { intakeAction } from './intake.js';
export function connectedWorkflowRoutes(app: Express) {
  app.post('/clinical/connected/:group/:action', authenticate, limiter(30, 60000), async (req, res) => {
    try {
      const group = String(req.params.group), action = String(req.params.action), body: unknown = req.body ?? {};
      if (group === 'pdf') return res.json(await pdfAction(req.actor, action, body));
      if (group === 'medications') return res.json(await medicationAction(req.actor, action, body));
      if (group === 'results') return res.json(await resultAction(req.actor, action, body));
      if (group === 'intake') return res.json(await intakeAction(req.actor, action, body));
      if (group === 'chart' && action === 'ask') return res.json(await askChart(req.actor, body));
      if (group === 'chart' && action === 'source') {
        const input = parse(z.object({ patientId: id, source: selection }).strict(), body);
        if (input.source.length !== 1) throw new WorkflowError(400, 'Open one source at a time.');
        return res.json(await withActor(req.actor, async tx => ({ source: (await readSources(tx, req.actor, input.patientId, input.source))[0] })));
      }
      if (group === 'chart' && action === 'sources') {
        const input = parse(z.object({ patientId: id, query: z.string().trim().max(100).default('') }).strict(), body);
        return res.json(await sourceCatalog(req.actor, input.patientId, input.query));
      }
      throw new WorkflowError(400, 'Unknown clinical workflow.');
    } catch (error) {
      if (error instanceof WorkflowError) return res.status(error.status).json({ error: error.message });
      req.log.error('Connected clinical workflow could not be confirmed');
      return res.status(409).json({ error: 'Operation could not be confirmed. Reload the current record before changing it.' });
    }
  });
}
