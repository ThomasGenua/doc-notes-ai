import type { Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { DocumentTextError } from './extract.js';
import { documentTextAction } from './service.js';
import { documentPagePreview } from './preview.js';
import { documentReviewQueue } from './queue.js';

export function documentTextRoutes(app: Express): void {
  app.post('/clinical/document-text/queue', authenticate, limiter(12, 60_000), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await documentReviewQueue(req.actor, req.body ?? {})); }
    catch (error) {
      if (error instanceof DocumentTextError) return res.status(error.status).json({ error: error.message });
      req.log.error('document queue could not be read');
      res.status(500).json({ error: 'Document review queue could not be loaded.' });
    }
  });
  app.post('/clinical/document-text/preview', (_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    next();
  }, authenticate, limiter(12, 60_000), async (req, res) => {
    try {
      await documentPagePreview(req.actor, req.body ?? {}, image => res.set('Content-Type', image.contentType).send(image.bytes));
    } catch (error) {
      if (res.headersSent) return;
      if (error instanceof DocumentTextError) return res.status(error.status).json({ error: error.message });
      req.log.error('document page preview failed');
      res.status(500).json({ error: 'Original page preview could not be confirmed.' });
    }
  });
  app.post('/clinical/document-text/:action', authenticate, limiter(60, 60_000), async (req, res) => {
    try { res.json(await documentTextAction(req.actor, String(req.params.action), req.body ?? {})); }
    catch (error) {
      if (error instanceof DocumentTextError) return res.status(error.status).json({ error: error.message });
      req.log.error('document text operation failed');
      res.status(500).json({ error: 'Document review could not be confirmed.' });
    }
  });
}
