import { supabase } from '@/integrations/supabase/client';
import { AUTO_FIRE_REOFFER_DAYS, autoFireMatches, type AutoFireBundle, type BundleItem } from './orderBundles';
import type { MatchedOrderSet } from '@/components/medical/OrderSetFireDialog';

export interface AutoFireOffer {
  matches: MatchedOrderSet[];
  /** The problems that triggered the offer, as written on the chart. */
  problems: string[];
}

type OrderSetRow = AutoFireBundle & { name: string; diagnosis: string | null; icd_code: string | null; orders: BundleItem[] };

/**
 * Looks up the clinician's auto-fire order sets that match problems just added
 * to a chart. Returns the offer to show, or null when nothing matches. It only
 * reads: nothing is written until the clinician applies or dismisses the offer.
 */
export async function findAutoFireOffer(physicianId: string, patientId: string, problems: readonly string[]): Promise<AutoFireOffer | null> {
  if (problems.length === 0) return null;
  const { data: sets, error } = await supabase
    .from('order_sets')
    .select('id, name, icd_code, diagnosis, orders, is_active, auto_fire, trigger_icd_codes, trigger_keywords')
    .eq('physician_id', physicianId)
    .eq('auto_fire', true);
  if (error) throw error;
  const bundles: OrderSetRow[] = (sets ?? []).map((s) => ({ ...s, orders: Array.isArray(s.orders) ? (s.orders as unknown as BundleItem[]) : [] }));
  const candidates = autoFireMatches(problems, bundles);
  if (candidates.length === 0) return null;

  const since = new Date(Date.now() - AUTO_FIRE_REOFFER_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data: recent, error: recentError } = await supabase
    .from('order_set_fires')
    .select('order_set_id')
    .eq('physician_id', physicianId)
    .eq('patient_id', patientId)
    .in('order_set_id', candidates.map((c) => c.bundle.id))
    .gte('created_at', since);
  if (recentError) throw recentError;
  const offered = new Set((recent ?? []).map((r) => r.order_set_id));
  const fresh = candidates.filter((c) => !offered.has(c.bundle.id));
  if (fresh.length === 0) return null;

  return {
    matches: fresh.map(({ bundle }) => ({ id: bundle.id, name: bundle.name, icd_code: bundle.icd_code, diagnosis: bundle.diagnosis, orders: bundle.orders })),
    problems: [...new Set(fresh.flatMap((c) => c.problems))],
  };
}
