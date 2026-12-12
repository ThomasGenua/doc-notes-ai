import { useEffect, useState } from 'react';
import { parsePublicPrices, type PublicPrices } from '@/lib/publicPrices';

// This is a public, credential-free read. Never load the clinical API during prerender.
const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080';
type Offer = {
  trialNoteLimit: number | null;
  prices: PublicPrices;
  regionalPrices?: { US: PublicPrices; GB: PublicPrices };
  signInCountry?: string;
  homepageAnalytics?: boolean;
};
const unknown: Offer = { trialNoteLimit: null, prices: {} };
let cached = unknown;
let until = 0;
let pending: Promise<Offer> | null = null;

function ask(): Promise<Offer> {
  if (Date.now() < until) return Promise.resolve(cached);
  if (pending) return pending;
  // An older WebView or a disabled fetch must not take down the public pages.
  pending = Promise.resolve().then(() => fetch(`${API_URL}/billing/offer`, {
    credentials: 'omit', signal: globalThis.AbortSignal?.timeout?.(5000),
  }))
    .then(async response => {
      if (!response.ok) return unknown;
      const body = await response.json();
      const limit = body?.trialNoteLimit;
      return {
        trialNoteLimit: Number.isSafeInteger(limit) && limit >= 0 ? limit as number : null,
        prices: parsePublicPrices(body?.prices, 'cad'),
        ...(body?.regionalPrices && {
          regionalPrices: {
            US: parsePublicPrices(body.regionalPrices.US, 'usd'),
            GB: parsePublicPrices(body.regionalPrices.GB, 'gbp'),
          },
        }),
        ...(body?.homepageAnalytics === true && { homepageAnalytics: true }),
        ...(typeof body?.signInCountry === 'string' && { signInCountry: body.signInCountry }),
      };
    })
    .catch(() => unknown)
    .then(offer => {
      cached = offer;
      until = Date.now() + (offer.prices.pro_monthly ? 60_000 : 10_000);
      pending = null;
      return offer;
    });
  return pending;
}

export function usePublicOffer(): Offer {
  const [offer, setOffer] = useState(() => Date.now() < until ? cached : unknown);
  useEffect(() => {
    let mounted = true;
    const refresh = () => { void ask().then(value => { if (mounted) setOffer(value); }); };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { mounted = false; window.removeEventListener('focus', refresh); };
  }, []);
  return offer;
}

export function useTrialOffer(): number | null { return usePublicOffer().trialNoteLimit; }

export function resetTrialOfferForTests(): void { cached = unknown; until = 0; pending = null; }
