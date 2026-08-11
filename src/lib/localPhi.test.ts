import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { clearLocalPhiCaches } from './localPhi';

/**
 * A stand-in for localStorage. The suite runs in the node environment, so
 * there is no DOM one; assigning a minimal implementation is cheaper than
 * pulling jsdom in for three methods.
 */
function fakeStorage(seed: Record<string, string> = {}) {
  const store = new Map(Object.entries(seed));
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
}

const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function install(storage: unknown) {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original);
  else delete (globalThis as Record<string, unknown>).localStorage;
});

describe('clearLocalPhiCaches', () => {
  it('removes keys that hold data derived from PHI', () => {
    const storage = fakeStorage({
      ehr_search_history: '["Margaret Okonkwo"]',
      ehr_saved_searches: '[{"query":"diabetic"}]',
      pdf_export_history: '[{"noteId":"abc"}]',
    });
    install(storage);

    clearLocalPhiCaches();

    expect(storage.store.size).toBe(0);
  });

  it('removes retired keys so browsers that loaded the old build do not keep the data', () => {
    // These are no longer written by any code. Removing the feature stopped
    // new writes but did not reach into browsers that already had rows.
    const storage = fakeStorage({
      ehr_device_readings_v1: '[{"value":128}]',
      direct_messages_v1: '[{"body":"margins clear"}]',
      lov_proms_v1: '[{"patientName":"Jane Doe","total":18}]',
      ehr_pgx_panels_v1: '[{"patientName":"Jane Doe"}]',
      vaccine_lots_v1: '[{"lot":"AB123"}]',
    });
    install(storage);

    clearLocalPhiCaches();

    expect(storage.store.size).toBe(0);
  });

  it('leaves preference-only keys alone', () => {
    // Clearing these would carry no privacy benefit and would make the app
    // feel broken when a clinician signs back in.
    const storage = fakeStorage({
      theme: 'dark',
      language: 'fr',
      default_pdf_template: 'letterhead',
      sidebar_collapsed: 'true',
      ehr_search_history: '["Margaret Okonkwo"]',
    });
    install(storage);

    clearLocalPhiCaches();

    expect([...storage.store.keys()].sort()).toEqual([
      'default_pdf_template',
      'language',
      'sidebar_collapsed',
      'theme',
    ]);
  });

  it('completes even when storage throws, so sign-out is never blocked', () => {
    // Private browsing and quota errors both throw from removeItem. Sign-out
    // failing because a cache could not be cleared would be a worse outcome
    // than the cache surviving.
    install({
      removeItem: () => {
        throw new Error('QuotaExceededError');
      },
    });

    expect(() => clearLocalPhiCaches()).not.toThrow();
  });
});
