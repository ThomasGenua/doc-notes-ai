import { useEffect, useState } from 'react';
import { browserRegion, resourceRegion, REGION_LABELS, type ResourceRegion } from './workspaceRegion';
import { usePublicOffer } from '@/hooks/useTrialOffer';

type Selection = 'auto' | ResourceRegion;
const PUBLIC_REGION_KEY = 'gptdoc.public.region';
export function publicSelection(): Selection {
  try {
    const value = localStorage.getItem(PUBLIC_REGION_KEY);
    if (value && Object.prototype.hasOwnProperty.call(REGION_LABELS, value)) return value as ResourceRegion;
  } catch {
    /* Storage is optional on the public site. */
  }
  return 'auto';
}
export function usePublicMarket() {
  const offer = usePublicOffer();
  const [selection, setSelection] = useState<Selection>('auto');
  const [device, setDevice] = useState<ResourceRegion | null>(null);
  useEffect(() => {
    const read = () => setSelection(publicSelection());
    read();
    setDevice(browserRegion());
    window.addEventListener('storage', read);
    return () => window.removeEventListener('storage', read);
  }, []);
  const automatic = resourceRegion(offer.signInCountry) ?? device ?? 'international';
  const region = selection === 'auto' ? automatic : selection;
  function select(value: Selection) {
    setSelection(value);
    try {
      localStorage.setItem(PUBLIC_REGION_KEY, value);
    } catch {
      /* Works for this page. */
    }
  }
  const prices = region === 'US' || region === 'GB' ? (offer.regionalPrices?.[region] ?? {}) : offer.prices;
  return { region, automatic, selection, select, prices, homepageAnalytics: offer.homepageAnalytics, trialNoteLimit: offer.trialNoteLimit };
}
