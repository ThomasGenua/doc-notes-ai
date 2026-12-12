import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { z } from 'zod';
import { limiter } from '../middleware.js';

const optIn = z.object({ consent: z.literal(true) }).strict();

// Only a fixed public page event can cross this boundary. Never send the
// caller's IP, request headers, referrer, cookies, account ID or actual URL.
export function landingAnalyticsRoutes(app: Express, secret?: string, send = fetch) {
  if (!secret) return;
  app.post('/public/homepage-visit', limiter(6, 60_000), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.get('authorization') || req.get('cookie') || req.get('sec-gpc') === '1' || req.get('dnt') === '1'
      || Object.keys(req.query).length || !optIn.safeParse(req.body).success) return res.sendStatus(400);
    const url = new URL('https://www.google-analytics.com/mp/collect');
    url.searchParams.set('measurement_id', 'G-PCTRFTYNWW');
    url.searchParams.set('api_secret', secret);
    try {
      const response = await send(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: randomUUID(),
          consent: { ad_user_data: 'DENIED', ad_personalization: 'DENIED' },
          events: [{ name: 'page_view', params: { page_location: 'https://gptdoc.ai/', page_title: 'GPTDoc' } }],
        }),
      });
      res.sendStatus(response.ok ? 204 : 503);
    } catch {
      // Transport errors can contain the provider URL and secret.
      res.sendStatus(503);
    }
  });
}
