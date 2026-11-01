import { Router, type Express } from 'express';
import { authenticate, limiter, requirePaidSubscription } from '../middleware.js';
import { createDrugLookup } from './drug-products.js';
const lookup = createDrugLookup();
export function healthCanadaDrugRoutes(app: Express): void {
  const router = Router();
  router.post('/clinical/health-canada-drugs/search', authenticate, requirePaidSubscription, limiter(30, 60_000), async (request, response) => {
    const body = request.body ?? {};
    const query = String(body.query || '').trim();
    const details = body.drugCode !== undefined;
    if (details ? !Number.isSafeInteger(body.drugCode) || body.drugCode <= 0 : query.length < 2 || query.length > 120) {
      return void response.status(400).json({ error: details ? 'Choose a valid product' : 'Enter a drug name between 2 and 120 characters' });
    }
    try {
      if (details) return void response.json(await lookup.details(body.drugCode));
      response.json({ query, source: 'Health Canada Drug Product Database', sourceUrl: 'https://health-products.canada.ca/dpd-bdpp/', products: await lookup.search(query) });
    } catch (error) {
      request.log?.warn({ err: error }, 'Health Canada drug lookup failed');
      response.status(502).json({ error: 'Health Canada drug information is temporarily unavailable. Please retry.' });
    }
  });
  app.use(router);
}
