import { refuseLegacyEgress } from '../ai/legacy-egress.js';
import { Router, type Express } from 'express';
import { authenticate, limiter, requirePaidSubscription } from '../middleware.js';
import { createDrugDirectory } from './drug-directory.js';
import { coverageRequest, loadOntarioIndex, ontarioListing } from './ontario-formulary.js';
import { findOntarioProducts, pickerRequest } from './ontario-picker.js';

const directory = createDrugDirectory();
/** Patient-free product lookup; details load only for a selected product. */
export function healthCanadaDrugRoutes(app: Express): void {
  const router = Router();
  const access = [authenticate, requirePaidSubscription, limiter(30, 60_000)];
  router.post('/clinical/health-canada-drugs/ontario-presentation',...access,async(req,res)=>{
    const b=coverageRequest.safeParse(req.body);if(!b.success){res.status(400).json({error:'Exact DIN required.'});return;}
    try{res.json({product:await directory.presentation(b.data.din)});}
    catch{res.status(503).json({error:'Could not verify product details.'});}
  });
  router.post('/clinical/health-canada-drugs/ontario-products', ...access, async (request,response)=>{
    const parsed=pickerRequest.safeParse(request.body);
    if(!parsed.success){response.status(400).json({error:'Supply only a drug name and search source.'});return;}
    await refuseLegacyEgress(request.actor, 'Health Canada search');
    try{response.json(await findOntarioProducts(parsed.data,await loadOntarioIndex(),directory));}
    catch{response.status(503).json({error:'Product search unavailable. Use the exact identifier or retry.'});}
  });
  router.post('/clinical/health-canada-drugs/ontario-coverage', ...access, async (request, response) => {
    const parsed = coverageRequest.safeParse(request.body);
    if (!parsed.success) { response.status(400).json({error:'Supply only an eight-digit DIN.'}); return; }
    try { response.json(ontarioListing(parsed.data.din, await loadOntarioIndex())); }
    catch { response.status(503).json({error:'The Ontario formulary snapshot is unavailable.'}); }
  });
  router.post('/clinical/health-canada-drugs/search', ...access, async (request, response) => {
    const query = typeof request.body?.query === 'string' ? request.body.query.trim() : '';
    if (query.length < 2 || query.length > 120) {
      response.status(400).json({ error: 'Enter a drug name between 2 and 120 characters' }); return;
    }
    await refuseLegacyEgress(request.actor, 'Health Canada search');
    try { response.json(await directory.search(query)); }
    catch { response.status(502).json({ error: 'Health Canada drug information is temporarily unavailable. Please retry.' }); }
  });
  router.post('/clinical/health-canada-drugs/details', ...access, async (request, response) => {
    const code: unknown = request.body?.drugCode;
    if (typeof code !== 'number' || !Number.isSafeInteger(code) || code <= 0) {
      response.status(400).json({ error: 'Select a valid product' }); return;
    }
    try { response.json(await directory.details(code)); }
    catch { response.status(502).json({ error: 'Product details are temporarily unavailable. Please retry.' }); }
  });
  app.use(router);
}
