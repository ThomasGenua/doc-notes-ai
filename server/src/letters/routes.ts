import type { Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { InstructionError } from '../instructions/shared.js';
import { letterAction } from './service.js';

export function letterRoutes(app: Express): void {
  app.post('/clinical/letters/:action', authenticate, limiter(120, 60000), async (req, res) => {
    try { res.json(await letterAction(req.actor, String(req.params.action), req.body ?? {})); }
    catch (error) {
      if (error instanceof InstructionError) return res.status(error.status).json({ error: error.message });
      req.log.error('chart letter operation failed');
      res.status(500).json({ error: 'Chart letter operation could not be confirmed' });
    }
  });
}
