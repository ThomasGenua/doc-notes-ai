import { describe, expect, it } from 'vitest';
import { addedProblems, autoFireMatches, initialBundleSelection, problemTriggersBundle, type AutoFireBundle } from './orderBundles';

const diabetes: AutoFireBundle = {
  id: 'dm',
  auto_fire: true,
  is_active: true,
  icd_code: 'E11.9',
  trigger_icd_codes: ['E11'],
  trigger_keywords: ['diabetes', 'type 2 DM'],
  orders: [
    { type: 'lab', name: 'HbA1c' },
    { type: 'medication', name: 'Metformin', dosage: '500mg' },
  ],
};

describe('addedProblems', () => {
  it('returns only entries that were not on the list before', () => {
    expect(addedProblems(['Hypertension'], ['Hypertension', 'Type 2 diabetes'])).toEqual(['Type 2 diabetes']);
  });

  it('does not treat a retyped or re-cased entry as new', () => {
    expect(addedProblems(['Type 2 diabetes'], ['  type 2   DIABETES '])).toEqual([]);
  });

  it('treats every entry on a new chart as added, once', () => {
    expect(addedProblems([], ['Asthma', 'asthma', ''])).toEqual(['Asthma']);
  });
});

describe('problemTriggersBundle', () => {
  it('matches a keyword as a whole word, case-insensitively', () => {
    expect(problemTriggersBundle('Type 2 Diabetes mellitus', diabetes)).toBe(true);
    expect(problemTriggersBundle('Prediabetes', diabetes)).toBe(false);
    expect(problemTriggersBundle('Type  2 dm', diabetes)).toBe(true);
  });

  it('matches the bundle code or a trigger code as its own token, with a parent code covering children', () => {
    expect(problemTriggersBundle('DM (E11.9)', { ...diabetes, trigger_keywords: [] })).toBe(true);
    expect(problemTriggersBundle('E11.65 with hyperglycaemia', { ...diabetes, trigger_keywords: [] })).toBe(true);
    expect(problemTriggersBundle('E11.95', { ...diabetes, icd_code: 'E11.9', trigger_icd_codes: [], trigger_keywords: [] })).toBe(false);
    expect(problemTriggersBundle('XE11', { ...diabetes, trigger_keywords: [] })).toBe(false);
  });

  it('never fires a bundle that is not set to auto-fire, is inactive, or is empty', () => {
    expect(problemTriggersBundle('Diabetes', { ...diabetes, auto_fire: false })).toBe(false);
    expect(problemTriggersBundle('Diabetes', { ...diabetes, is_active: false })).toBe(false);
    expect(problemTriggersBundle('Diabetes', { ...diabetes, orders: [] })).toBe(false);
  });
});

describe('autoFireMatches', () => {
  const asthma: AutoFireBundle = { id: 'asthma', auto_fire: true, trigger_keywords: ['asthma'], orders: [{ type: 'task', name: 'Spirometry' }] };

  it('offers each matching bundle once, with the problems that triggered it', () => {
    const matches = autoFireMatches(['Type 2 diabetes', 'Diabetes (E11.9)', 'Gout'], [diabetes, asthma]);
    expect(matches).toEqual([{ bundle: diabetes, problems: ['Type 2 diabetes', 'Diabetes (E11.9)'] }]);
  });

  it('leaves out bundles offered recently for this patient', () => {
    expect(autoFireMatches(['Diabetes', 'Asthma'], [diabetes, asthma], new Set(['dm'])).map((m) => m.bundle.id)).toEqual(['asthma']);
  });

  it('offers a fired bundle with its medications unticked, as Apply to patient does', () => {
    const [{ bundle }] = autoFireMatches(['Diabetes'], [diabetes]);
    expect(initialBundleSelection([bundle])).toEqual({ 'dm:0': true, 'dm:1': false });
  });
});
