import { requireAccountCapability } from '../authz/accountCapabilities.js';
import { Router, type Express } from 'express';
import { authenticate, limiter, requirePaidSubscription } from '../middleware.js';

const DPD_BASE = 'https://health-products.canada.ca/api/drug';
const MAX_RESULTS = 8;

type DpdProduct = {
  drug_code: number;
  drug_identification_number?: string;
  brand_name?: string;
  descriptor?: string;
  class_name?: string;
  company_name?: string;
};

function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

async function dpd<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${DPD_BASE}/${path}/`);
  url.searchParams.set('lang', 'en');
  url.searchParams.set('type', 'json');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Health Canada DPD returned ${response.status}`);
  return await response.json() as T;
}

/**
 * Looks up current Canadian product records from Health Canada's public DPD.
 * Only the drug search term leaves GPTDoc; patient symptoms and diagnoses never
 * go to this external database.
 */
export function healthCanadaDrugRoutes(app: Express): void {
  const router = Router();

  router.post(
    '/clinical/health-canada-drugs/search',
    authenticate,
    requireAccountCapability('clinical'),
    requirePaidSubscription,
    limiter(30, 60_000),
    async (request, response) => {
      const query = String((request.body as { query?: string })?.query || '').trim();
      if (query.length < 2 || query.length > 120) {
        return void response.status(400).json({ error: 'Enter a drug name between 2 and 120 characters' });
      }

      try {
        const isDin = /^\d{8}$/.test(query);
        const [brandMatches, ingredientMatches] = await Promise.all([
          dpd<DpdProduct | DpdProduct[]>('drugproduct', isDin ? { din: query } : { brandname: query }),
          dpd<{ drug_code: number } | Array<{ drug_code: number }>>('activeingredient', { ingredientname: query }),
        ]);

        const byCode = new Map<number, DpdProduct>();
        for (const product of asArray(brandMatches)) {
          if (product.drug_code) byCode.set(product.drug_code, product);
        }

        const missingCodes = asArray(ingredientMatches)
          .map((ingredient) => ingredient.drug_code)
          .filter((code) => code && !byCode.has(code))
          .slice(0, MAX_RESULTS);
        const ingredientProducts = await Promise.all(
          missingCodes.map((code) => dpd<DpdProduct | DpdProduct[]>('drugproduct', { id: String(code) })),
        );
        for (const value of ingredientProducts) {
          for (const product of asArray(value)) {
            if (product.drug_code) byCode.set(product.drug_code, product);
          }
        }

        const products = [...byCode.values()].slice(0, MAX_RESULTS);
        const enriched = await Promise.all(products.map(async (product) => {
          const [ingredients, statuses, routes] = await Promise.all([
            dpd<Record<string, unknown> | Array<Record<string, unknown>>>('activeingredient', { id: String(product.drug_code) }),
            dpd<Record<string, unknown> | Array<Record<string, unknown>>>('status', { id: String(product.drug_code) }),
            dpd<Record<string, unknown> | Array<Record<string, unknown>>>('route', { id: String(product.drug_code) }),
          ]);
          return {
            drugCode: product.drug_code,
            din: product.drug_identification_number || null,
            brandName: product.brand_name || null,
            descriptor: product.descriptor || null,
            drugClass: product.class_name || null,
            company: product.company_name || null,
            ingredients: asArray(ingredients).map((item) => ({
              name: item.ingredient_name || null,
              strength: item.strength || null,
              strengthUnit: item.strength_unit || null,
            })),
            statuses: asArray(statuses).map((item) => String(item.status || '')).filter(Boolean),
            routes: asArray(routes).map((item) => String(item.route_of_administration_name || '')).filter(Boolean),
          };
        }));

        return void response.json({
          query,
          source: 'Health Canada Drug Product Database',
          sourceUrl: 'https://health-products.canada.ca/dpd-bdpp/',
          products: enriched,
        });
      } catch (error) {
        request.log?.warn({ err: error }, 'Health Canada drug lookup failed');
        return void response.status(502).json({ error: 'Health Canada drug information is temporarily unavailable' });
      }
    },
  );

  app.use(router);
}
