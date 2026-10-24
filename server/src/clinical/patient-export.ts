import type { Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { withActor } from '../db.js';
import { collectPatientExport, PatientExportError } from './patient-export-data.js';

export function patientExportRoutes(app: Express) {
  app.post('/patients/:id/access-export', authenticate, limiter(6, 60_000), async (req, res) => {
    const id = String(req.params.id);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return res.status(400).json({ error: 'Invalid patient ID' });
    }
    try {
      const bundle = await withActor(req.actor, tx => collectPatientExport(tx, req.actor.userId, id), { repeatableRead: true });
      return res.json(bundle);
    } catch (error) {
      if (error instanceof PatientExportError) return res.status(error.status).json({ error: error.message });
      req.log.error('patient export failed; no partial bundle returned');
      return res.status(500).json({ error: 'Record export could not be completed. No partial bundle was produced. Please retry.' });
    }
  });
}
