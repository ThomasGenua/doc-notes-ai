// Public product data only. No patient data is accepted or cached here.
const BASE = 'https://health-products.canada.ca/api/drug';
const MAX_RESULTS = 8;
const TTL = 5 * 60_000;
type Product = { drug_code: number; drug_identification_number?: string; brand_name?: string; descriptor?: string; class_name?: string; company_name?: string };
const array = <T>(value: T | T[] | null): T[] => value ? Array.isArray(value) ? value : [value] : [];

export function createDrugLookup(fetcher: typeof fetch = fetch, now = Date.now) {
  const cache = new Map<string, { expires: number; value: unknown }>();
  const pending = new Map<string, Promise<unknown>>();
  async function dpd<T>(path: string, params: Record<string, string>): Promise<T[]> {
    const url = new URL(`${BASE}/${path}/`);
    url.search = new URLSearchParams({ lang: 'en', type: 'json', ...params }).toString();
    const key = url.href;
    const cached = cache.get(key);
    if (cached && cached.expires > now()) return cached.value as T[];
    cache.delete(key);
    const inflight = pending.get(key);
    if (inflight) return inflight as Promise<T[]>;
    const promise = (async () => {
      const response = await fetcher(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(6_000) });
      if (!response.ok) throw new Error(`Health Canada DPD returned ${response.status}`);
      const value = array(await response.json() as T | T[] | null);
      if (cache.size >= 256) cache.delete(cache.keys().next().value!);
      cache.set(key, { expires: now() + TTL, value });
      return value;
    })();
    pending.set(key, promise);
    try { return await promise; } finally { pending.delete(key); }
  }
  return {
    async search(query: string) {
      const isDin = /^\d{8}$/.test(query);
      const [brands, ingredients] = await Promise.all([
        dpd<Product>('drugproduct', isDin ? { din: query } : { brandname: query }),
        isDin ? Promise.resolve([]) : dpd<{ drug_code: number }>('activeingredient', { ingredientname: query }),
      ]);
      const byCode = new Map(brands.filter(p => p.drug_code).map(p => [p.drug_code, p]));
      const missing = [...new Set(ingredients.map(i => i.drug_code))]
        .filter(code => code && !byCode.has(code)).slice(0, Math.max(0, MAX_RESULTS - byCode.size));
      for (const batch of await Promise.all(missing.map(id => dpd<Product>('drugproduct', { id: String(id) })))) {
        for (const product of batch) if (product.drug_code) byCode.set(product.drug_code, product);
      }
      // Do not hold the results behind 24 metadata requests. Details load when
      // the clinician selects a product; empty arrays are explicitly not loaded.
      return [...byCode.values()].slice(0, MAX_RESULTS).map(p => ({
        drugCode: p.drug_code, din: p.drug_identification_number || null,
        brandName: p.brand_name || null, descriptor: p.descriptor || null,
        drugClass: p.class_name || null, company: p.company_name || null,
        ingredients: [], statuses: [], routes: [], detailsLoaded: false,
      }));
    },
    async details(drugCode: number) {
      const params = { id: String(drugCode) };
      const [ingredients, statuses, routes] = await Promise.all([
        dpd<Record<string, unknown>>('activeingredient', params),
        dpd<Record<string, unknown>>('status', params),
        dpd<Record<string, unknown>>('route', params),
      ]);
      return {
        drugCode, detailsLoaded: true,
        ingredients: ingredients.map(i => ({ name: i.ingredient_name || null, strength: i.strength || null, strengthUnit: i.strength_unit || null })),
        statuses: statuses.map(i => String(i.status || '')).filter(Boolean),
        routes: routes.map(i => String(i.route_of_administration_name || '')).filter(Boolean),
      };
    },
  };
}
