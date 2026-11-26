import type { Express, Request, RequestHandler, Response } from 'express';
import { checkInteractions, parseInteractionQuery } from './drug-interactions.js';

/**
 * `POST /terminology/interactions`
 *
 * The handler is exported separately from its registration so the request
 * boundary can be tested over real HTTP without a database: the shipped route
 * adds `authenticate` and the per-clinician limiter, and those are existing,
 * separately tested middleware. The handler itself never reads `req.actor`;
 * the only data it forwards is the allow-listed drug set.
 */
export async function interactionHandler(request: Request, response: Response): Promise<void> {
  const parsed = parseInteractionQuery(request.body);
  if (!parsed.ok) {
    response.status(400).json({ error: parsed.error });
    return;
  }

  try {
    response.json(await checkInteractions(parsed.query));
  } catch {
    // checkInteractions is written not to throw, but a provider seam must not
    // turn an unexpected failure into an empty 200 that reads as "clear".
    response.status(503).json({
      error: 'The interaction check could not be completed. No interaction data is available.',
    });
  }
}

export function interactionRoutes(app: Express, guards: RequestHandler[]): void {
  app.post('/terminology/interactions', ...guards, (request, response) => {
    void interactionHandler(request, response);
  });
}
