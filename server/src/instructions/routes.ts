import type { Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { enqueueInstruction, instructionAction, retryInstruction, listInstructions, InstructionError } from './service.js';

export function instructionRoutes(app: Express): void {
  app.post('/instructions/:action', authenticate, limiter(120, 60_000), async (req, res) => {
    try {
      const body = req.body ?? {};
      if (req.params.action === 'list') return res.json(await listInstructions(req.actor, body.patientId, body.noteId ?? undefined));
      if (req.params.action === 'enqueue') return res.status(202).json(await enqueueInstruction(req.actor, body));
      if (req.params.action === 'retry') return res.status(202).json(await retryInstruction(req.actor, body.id, body));
      return res.json(await instructionAction(req.actor, body.id, String(req.params.action), body));
    } catch (error) {
      if (error instanceof InstructionError) return res.status(error.status).json({ error: error.message });
      req.log.error('instruction operation failed');
      return res.status(500).json({ error: 'Instruction operation could not be confirmed' });
    }
  });
}
