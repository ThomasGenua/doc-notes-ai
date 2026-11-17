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

/**
 * Auto-fire: a bundle marked to fire is offered (never applied) when a matching
 * problem is added to a chart. The clinician still sees the same dialog as
 * "Apply to patient", ticks what they want, and confirms; medications still
 * start unticked.
 */
export interface AutoFireBundle extends Bundle {
  is_active?: boolean | null;
  auto_fire?: boolean | null;
  icd_code?: string | null;
  trigger_icd_codes?: readonly string[] | null;
  trigger_keywords?: readonly string[] | null;
}

/** A bundle offered or dismissed for a patient this recently is not offered again. */
export const AUTO_FIRE_REOFFER_DAYS = 30;

const normalizeProblem = (p: string) => p.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Problems on the list after an edit that were not on it before. Compared
 * case- and spacing-insensitively, so retyping an existing entry is not a new
 * problem.
 */
export function addedProblems(before: readonly string[], after: readonly string[]): string[] {
  const had = new Set(before.map(normalizeProblem));
  const added: string[] = [];
  for (const raw of after) {
    const name = raw.trim();
    const key = normalizeProblem(name);
    if (!key || had.has(key)) continue;
    had.add(key);
    added.push(name);
  }
  return added;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A code appears as its own token; "E11" also covers "E11.9", but "E11.9" does not cover "E11.95". */
function mentionsCode(problem: string, code: string): boolean {
  const c = code.trim();
  if (!c) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}.])${escapeRegExp(c)}(?![\\p{L}\\p{N}])`, 'iu').test(problem);
}

/** A keyword matches whole words, so "ra" does not fire on "migraine". */
function mentionsKeyword(problem: string, keyword: string): boolean {
  const k = keyword.trim().replace(/\s+/g, ' ');
  if (!k) return false;
  const pattern = escapeRegExp(k).replace(/ /g, '\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'iu').test(problem);
}

/** Whether one problem, as written on the chart, triggers one bundle. */
export function problemTriggersBundle(problem: string, bundle: AutoFireBundle): boolean {
  if (!bundle.auto_fire || bundle.is_active === false || bundle.orders.length === 0) return false;
  const codes = [bundle.icd_code ?? '', ...(bundle.trigger_icd_codes ?? [])];
  if (codes.some((c) => mentionsCode(problem, c))) return true;
  return (bundle.trigger_keywords ?? []).some((k) => mentionsKeyword(problem, k));
}

/**
 * The bundles to offer for newly added problems, each once, with the problems
 * that triggered it. Bundles in `recentlyOffered` are left out.
 */
export function autoFireMatches<T extends AutoFireBundle>(
  problems: readonly string[],
  bundles: readonly T[],
  recentlyOffered: ReadonlySet<string> = new Set(),
): Array<{ bundle: T; problems: string[] }> {
  const out: Array<{ bundle: T; problems: string[] }> = [];
  for (const bundle of bundles) {
    if (recentlyOffered.has(bundle.id)) continue;
    const hits = problems.filter((p) => problemTriggersBundle(p, bundle));
    if (hits.length) out.push({ bundle, problems: hits });
  }
  return out;
}

/** Counts by kind, for the result line. */
export function bundleCounts(items: readonly BundleItem[]): Record<BundleItemType, number> {
  const counts: Record<BundleItemType, number> = { lab: 0, medication: 0, referral: 0, task: 0 };
  for (const item of items) counts[item.type]++;
  return counts;
}
