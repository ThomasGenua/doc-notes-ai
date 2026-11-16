/**
 * Order bundles (order sets): a saved list of labs, medications, referrals and
 * tasks a clinician applies to one patient at a time.
 *
 * Applying a bundle writes orders, not findings: nothing goes into a note. Labs,
 * referrals and tasks start ticked because they are what the bundle is for;
 * a medication starts unticked, so a prescription is only written for a patient
 * when the clinician ticks it for that patient.
 */
export type BundleItemType = 'lab' | 'medication' | 'referral' | 'task';

export interface BundleItem {
  type: BundleItemType;
  name: string;
  details?: string;
  urgency?: string;
  dosage?: string;
  frequency?: string;
}

export interface Bundle {
  id: string;
  orders: readonly BundleItem[];
}

export const bundleItemKey = (bundleId: string, index: number) => `${bundleId}:${index}`;

/** Which items start ticked when a bundle is opened for a patient. */
export function initialBundleSelection(bundles: readonly Bundle[]): Record<string, boolean> {
  const selected: Record<string, boolean> = {};
  for (const b of bundles) b.orders.forEach((item, i) => { selected[bundleItemKey(b.id, i)] = item.type !== 'medication'; });
  return selected;
}

/** The ticked items of each bundle, in the bundle's order. */
export function selectedBundleItems(bundles: readonly Bundle[], selected: Record<string, boolean>): Array<{ bundleId: string; items: BundleItem[] }> {
  return bundles.map((b) => ({ bundleId: b.id, items: b.orders.filter((_, i) => selected[bundleItemKey(b.id, i)]) }));
}

/** Counts by kind, for the result line. */
export function bundleCounts(items: readonly BundleItem[]): Record<BundleItemType, number> {
  const counts: Record<BundleItemType, number> = { lab: 0, medication: 0, referral: 0, task: 0 };
  for (const item of items) counts[item.type]++;
  return counts;
}
