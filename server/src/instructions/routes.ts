import { RoutingRefusal } from '../ai/us-routing.js';
import type { Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { enqueueInstruction, instructionAction, retryInstruction, listInstructions, editInstruction, instructionHistory, InstructionError } from './service.js';
import { instructionDraft } from './drafts.js';
import { AiAccessError } from '../billing/access.js';

export function instructionRoutes(app: Express): void {
  app.post('/instructions/:action', authenticate, limiter(120, 60_000), async (req, res) => {
    try {
      const body = req.body ?? {};
      if (String(req.params.action).startsWith('draft-')) return res.json(await instructionDraft(req.actor, String(req.params.action), body));
      if (req.params.action === 'edit') return res.json(await editInstruction(req.actor, body));
      if (req.params.action === 'history') return res.json(await instructionHistory(req.actor, body.id));
      if (req.params.action === 'list') return res.json(await listInstructions(req.actor, body.patientId, body.noteId ?? undefined));
      if (req.params.action === 'enqueue') return res.status(202).json(await enqueueInstruction(req.actor, body));
      if (req.params.action === 'retry') return res.status(202).json(await retryInstruction(req.actor, body.id, body));
      return res.json(await instructionAction(req.actor, body.id, String(req.params.action), body));
    } catch (error) {
      if (error instanceof InstructionError || error instanceof RoutingRefusal) return res.status(error.status).json({ error: error.message });
      if (error instanceof AiAccessError) return res.status(error.status).json({ error: error.message, code: error.code });
      req.log.error('instruction operation failed');
      return res.status(500).json({ error: 'Instruction operation could not be confirmed' });
    }
  });
}
