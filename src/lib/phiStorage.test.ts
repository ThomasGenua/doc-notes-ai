// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import {
  PHI_BROWSER_STORES,
  PURGED_BROWSER_STORES,
  RETAINED_BROWSER_STORES,
  MIGRATED_BROWSER_STORES,
  NON_PHI_BROWSER_KEYS,
  PURGED_SESSION_KEYS,
  clearPhiBrowserStorage,
} from './phiStorage';
import { setEvidenceSnippet } from '../utils/evidenceSnippetBus';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('clearPhiBrowserStorage', () => {
  it('removes the stores that have a copy elsewhere', () => {
    for (const store of PURGED_BROWSER_STORES) localStorage.setItem(store.key, '["data"]');

    clearPhiBrowserStorage();

    for (const store of PURGED_BROWSER_STORES) {
      expect(localStorage.getItem(store.key), `${store.key} survived sign-out`).toBeNull();
    }
  });

  it('does not destroy records the browser is the only custodian of', () => {
    // Deleting a clinician's only record of a patient's HLA-B*5701 status is a
    // worse outcome than the exposure it prevents: the exposure needs someone
    // with access to the machine, the loss happens on every sign-out.
    //
    // Asserted over both non-purged partitions rather than RETAINED alone,
    // because RETAINED is currently empty — every store in it has been given a
    // table — and a loop over an empty list is a test that checks nothing.
    const custodial = [...RETAINED_BROWSER_STORES, ...MIGRATED_BROWSER_STORES];
    expect(custodial.length, 'nothing to check: both non-purged lists are empty').toBeGreaterThan(0);

    for (const store of custodial) localStorage.setItem(store.key, '["record"]');

    clearPhiBrowserStorage();

    for (const store of custodial) {
      expect(localStorage.getItem(store.key), `${store.key} was destroyed at sign-out`).toBe('["record"]');
    }
  });

  it('does not destroy a migrated store the importer has not drained yet', () => {
    // A clinician who signs out before ever opening the PGx view still has the
    // only copy of those panels in the browser. Purging on the strength of
    // "there is a table for this now" would lose them exactly as surely as
    // purging the retained set. The importer clears each key itself, after the
    // rows are in Postgres.
    for (const store of MIGRATED_BROWSER_STORES) localStorage.setItem(store.key, '["panel"]');

    clearPhiBrowserStorage();

    for (const store of MIGRATED_BROWSER_STORES) {
      expect(localStorage.getItem(store.key), `${store.key} was destroyed before import`).toBe('["panel"]');
    }
  });

  it('leaves preferences alone', () => {
    // Clearing a clinician's language or country on every sign-out would make
    // the purge annoying enough to be removed, which is how mitigations die.
    for (const key of NON_PHI_BROWSER_KEYS) localStorage.setItem(key, 'pref');
    clearPhiBrowserStorage();
    for (const key of NON_PHI_BROWSER_KEYS) expect(localStorage.getItem(key)).toBe('pref');
  });

  it('clears the rest when one key cannot be removed', () => {
    // A partial purge is exactly what leaves the sensitive store behind, so a
    // failure on one key must not abort the loop.
    for (const store of PURGED_BROWSER_STORES) localStorage.setItem(store.key, 'x');
    const original = Storage.prototype.removeItem;
    let firstCall = true;
    Storage.prototype.removeItem = function (key: string) {
      if (firstCall) { firstCall = false; throw new Error('storage unavailable'); }
      return original.call(this, key);
    };

    try {
      expect(() => clearPhiBrowserStorage()).not.toThrow();
    } finally {
      Storage.prototype.removeItem = original;
    }

    const remaining = PURGED_BROWSER_STORES.filter((s) => localStorage.getItem(s.key) !== null);
    expect(remaining.length).toBeLessThanOrEqual(1);
  });

  it('is safe to run when nothing is stored', () => {
    expect(() => clearPhiBrowserStorage()).not.toThrow();
  });

  it('removes the Evidence excerpts a tab is carrying, under the keys the bus really writes', () => {
    // Written through the bus rather than by key name, so renaming the bus's
    // keys without updating PURGED_SESSION_KEYS fails here instead of leaving
    // the excerpt in the next person's tab.
    for (const target of ['cds', 'treatment'] as const) {
      setEvidenceSnippet(target, { text: 'an excerpt quoting the chart', savedAt: 0 });
    }
    expect(sessionStorage.length).toBe(2);

    clearPhiBrowserStorage();

    expect(sessionStorage.length, 'an Evidence excerpt survived sign-out').toBe(0);
  });
});

describe('the inventory itself', () => {
  it('lists no key twice, and no key in two partitions at once', () => {
    const phi = PHI_BROWSER_STORES.map((s) => s.key);
    expect(new Set(phi).size).toBe(phi.length);
    expect(phi.filter((k) => (NON_PHI_BROWSER_KEYS as readonly string[]).includes(k))).toEqual([]);

    const purged = new Set(PURGED_BROWSER_STORES.map((s) => s.key));
    const retained = RETAINED_BROWSER_STORES.map((s) => s.key);
    expect(retained.filter((k) => purged.has(k))).toEqual([]);

    const migrated = MIGRATED_BROWSER_STORES.map((s) => s.key);
    expect(migrated.filter((k) => purged.has(k))).toEqual([]);
    expect(migrated.filter((k) => retained.includes(k))).toEqual([]);

    const nonPhi = NON_PHI_BROWSER_KEYS as readonly string[];
    expect(PURGED_SESSION_KEYS.filter((k) => phi.includes(k) || nonPhi.includes(k))).toEqual([]);
  });

  it('names the importer that drains each migrated store', () => {
    // These are the only entries removed by something other than sign-out, so
    // the entry has to say what does it — otherwise the next reader sees a key
    // in neither purge list and assumes it was forgotten.
    for (const store of MIGRATED_BROWSER_STORES) {
      expect(store.holds, `${store.key} does not name what clears it`).toMatch(/import/i);
    }
  });

  it('records why each retained store cannot be purged', () => {
    // Moving one of these into the purge list without first giving it a home
    // in the database is how a clinician loses a record. Saying so in the
    // entry is the only thing standing between the two lists.
    for (const store of RETAINED_BROWSER_STORES) {
      expect(store.holds, `${store.key} does not say why it is retained`).toMatch(/only copy/i);
    }
  });

  it('says what each store holds, so the exposure can be judged', () => {
    for (const store of PHI_BROWSER_STORES) {
      expect(store.holds.length, `${store.key} has no description`).toBeGreaterThan(10);
    }
  });

  it('accounts for every key the application writes, to either storage', () => {
    // The purge is only as good as the inventory. A feature that starts
    // storing patient data under a new key would otherwise leave it behind at
    // sign-out silently — this fails the build instead, and the fix is to
    // classify the key rather than to edit this test.
    const sources = globSync('src/**/*.{ts,tsx}', { cwd: process.cwd() })
      .map(file => file.replace(/\\/g, '/'))
      .filter((f) => !f.endsWith('.test.ts') && !f.endsWith('.test.tsx'));

    // Without this the test passes by finding nothing, which is the failure
    // mode of every check that scans a tree.
    expect(sources.length).toBeGreaterThan(100);

    const texts = new Map(sources.map((f) => [f, readFileSync(f, 'utf8')]));
    const constantDecl = (name: string) =>
      new RegExp(`\\bconst\\s+${name}\\s*(?::[^=]+)?=\\s*['"]([^'"]+)['"]`);

    // Every string constant in the tree, so a key imported from another module
    // (PracticeEncounter's PRACTICE_KEY) resolves like one declared locally.
    const constants = new Map<string, Set<string>>();
    for (const text of texts.values()) {
      for (const m of text.matchAll(/\bconst\s+([A-Z_][A-Z0-9_]*)\s*(?::[^=]+)?=\s*['"]([^'"]+)['"]/g)) {
        constants.set(m[1], (constants.get(m[1]) ?? new Set<string>()).add(m[2]));
      }
    }

    const written = new Set<string>();
    const computed: string[] = [];
    for (const [file, text] of texts) {
      for (const m of text.matchAll(/\b(?:localStorage|sessionStorage)\.setItem\(\s*([^,]+?)\s*,/g)) {
        const arg = m[1];
        const literal = /^['"]([^'"]+)['"]$/.exec(arg);
        if (literal) {
          written.add(literal[1]);
          continue;
        }
        if (/^[A-Z_][A-Z0-9_]*$/.test(arg)) {
          const local = constantDecl(arg).exec(text);
          const anywhere = constants.get(arg);
          const value = local?.[1] ?? (anywhere?.size === 1 ? [...anywhere][0] : undefined);
          if (value) {
            written.add(value);
            continue;
          }
        }
        computed.push(`${file}: ${arg}`);
      }
    }

    const known = new Set<string>([
      ...PHI_BROWSER_STORES.map((s) => s.key),
      ...NON_PHI_BROWSER_KEYS,
      ...PURGED_SESSION_KEYS,
      // Session plumbing rather than stored records.
      'demo_mode',
    ]);

    expect(written.size).toBeGreaterThan(5);

    const unclassified = [...written].filter((k) => !known.has(k));
    expect(unclassified, `unclassified browser storage keys: ${unclassified.join(', ')}`).toEqual([]);

    // A key computed at runtime cannot be held against the inventory by reading
    // it. Each such write is listed with where its keys are accounted for, and
    // a new one fails here until someone does the same for it.
    expect(computed.sort()).toEqual([
      // Per-user/practice display-unit preference. The value is a country code only.
      "src/hooks/useCountry.tsx: usPreferenceKey",
      // gptdoc.evidenceSnippet.{cds,treatment}: PURGED_SESSION_KEYS, and the
      // bus-level test above proves the two agree.
      'src/utils/evidenceSnippetBus.ts: KEY(target)',
    ]);
  });
});
