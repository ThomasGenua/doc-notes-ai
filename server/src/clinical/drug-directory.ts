const BASE = 'https://health-products.canada.ca/api/drug';
const LIMIT = 8;
type RecordRow = Record<string, unknown>;
type Product = RecordRow & { drug_code: number; drug_identification_number?: string; brand_name?: string; company_name?: string };
const array = <T>(value: T | T[] | null | undefined): T[] => value == null ? [] : Array.isArray(value) ? value : [value];
const summary = (row: Product) => ({
  drugCode: row.drug_code, din: row.drug_identification_number ?? null, brandName: row.brand_name ?? null,
  company: row.company_name ?? null, descriptor: row.descriptor ?? null, drugClass: row.class_name ?? null,
  ingredients: [], statuses: [], routes: [], detailsLoaded: false,
});

/** Public product metadata only; never cache arbitrary search terms or patient data. */
export function createDrugDirectory(fetcher: typeof fetch = fetch, now: () => number = Date.now) {
  const cache = new Map<string, { expires: number; data: unknown }>();
  const inFlight = new Map<string, Promise<unknown>>();
  async function get<T>(path: string, params: Record<string, string>, signal: AbortSignal): Promise<T> {
    const url = new URL(BASE + '/' + path + '/');
    url.searchParams.set('lang', 'en'); url.searchParams.set('type', 'json');
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const key = params.id && /^\d+$/.test(params.id) ? path + ':' + params.id : null;
    if (key) {
      const hit = cache.get(key);
      if (hit && hit.expires > now()) return hit.data as T;
      cache.delete(key);
      if (inFlight.has(key)) return inFlight.get(key) as Promise<T>;
    }
    const download = (async () => {
      const response = await fetcher(url, { headers: { Accept: 'application/json' }, signal });
      if (!response.ok) throw new Error('Drug directory unavailable');
      const data: unknown = await response.json();
      if (key) {
        if (cache.size >= 256) cache.delete(cache.keys().next().value!);
        cache.set(key, { expires: now() + 15 * 60_000, data });
      }
      return data;
    })();
    if (key) inFlight.set(key, download);
    try { return await download as T; }
    finally { if (key) inFlight.delete(key); }
  }
  return {
    async search(query: string) {
      // One deadline across both search and identifier resolution, not 10s per wave.
      const signal = AbortSignal.timeout(4500);
      const din = /^\d{8}$/.test(query);
      const results = await Promise.allSettled([
        get<Product | Product[]>('drugproduct', din ? { din: query } : { brandname: query }, signal),
        din ? Promise.resolve([]) : get<RecordRow | RecordRow[]>('activeingredient', { ingredientname: query }, signal),
      ]);
      if (results.every(result => result.status === 'rejected') || (din && results[0]!.status === 'rejected')) throw new Error('Drug search unavailable');
      let partial = results.some(result => result.status === 'rejected');
      const byCode = new Map<number, Product>();
      const brand = results[0];
      if (brand?.status === 'fulfilled') for (const row of array(brand.value as Product | Product[])) {
        if (Number.isSafeInteger(row.drug_code) && row.drug_code > 0) byCode.set(row.drug_code, row);
      }
      const ingredients = results[1];
      const missing = ingredients?.status === 'fulfilled'
        ? [...new Set(array(ingredients.value as RecordRow | RecordRow[]).map(row => Number(row.drug_code)))]
          .filter(code => Number.isSafeInteger(code) && code > 0 && !byCode.has(code)).slice(0, Math.max(0, LIMIT - byCode.size))
        : [];
      const resolved = await Promise.allSettled(missing.map(code => get<Product | Product[]>('drugproduct', { id: String(code) }, signal)));
      for (const result of resolved) {
        if (result.status === 'rejected') { partial = true; continue; }
        for (const row of array(result.value)) if (Number.isSafeInteger(row.drug_code) && row.drug_code > 0) byCode.set(row.drug_code, row);
      }
      return { query, source: 'Health Canada Drug Product Database', sourceUrl: 'https://health-products.canada.ca/dpd-bdpp/',
        partial, products: [...byCode.values()].slice(0, LIMIT).map(summary) };
    },
    async details(drugCode: number) {
      const signal = AbortSignal.timeout(4500), params = { id: String(drugCode) };
      const [ingredients, statuses, routes] = await Promise.all([
        get<RecordRow | RecordRow[]>('activeingredient', params, signal),
        get<RecordRow | RecordRow[]>('status', params, signal),
        get<RecordRow | RecordRow[]>('route', params, signal),
      ]);
      return {
        drugCode, detailsLoaded: true,
        ingredients: array(ingredients).map(row => ({ name: row.ingredient_name ?? null, strength: row.strength ?? null, strengthUnit: row.strength_unit ?? null })),
        statuses: array(statuses).map(row => String(row.status ?? '')).filter(Boolean),
        routes: array(routes).map(row => String(row.route_of_administration_name ?? '')).filter(Boolean),
      };
    },
  };
}
