import { vi } from 'vitest';

/**
 * A stand-in for the browser's `chrome` object, for the EMR helper's tests.
 *
 * It does what the helper relies on the real one doing and no more: session
 * storage that tells its listeners what changed, alarms that are only written
 * down, and the browser's events held as lists, so a test can play the
 * browser's part (a message arriving, the toolbar button, a menu line).
 *
 * storage.local and storage.sync are deliberately absent. A held note must
 * live in memory only, and code that reached for either would throw here
 * rather than quietly write a patient's note to disk.
 *
 * Only tests import this. Nothing in the app does.
 */

type Listener<Args extends unknown[]> = (...args: Args) => unknown;

/** One of the browser's events. The helper adds listeners; a test fires them. */
function browserEvent<Args extends unknown[]>() {
  const listeners: Listener<Args>[] = [];
  return {
    addListener: (listener: Listener<Args>) => {
      listeners.push(listener);
    },
    /** Calls every listener, as the browser would, and returns what each answered. */
    fire: (...args: Args) => listeners.map((listener) => listener(...args)),
    count: () => listeners.length,
  };
}

export interface StorageChange {
  oldValue?: unknown;
  newValue?: unknown;
}

export interface FakeTab {
  id?: number;
  url?: string;
  windowId?: number;
}

export type FakeSender = { id?: string; tab?: FakeTab; frameId?: number; origin?: string; url?: string };

/** The id the browser would give the installed helper. */
export const HELPER_ID = 'emr-helper-under-test';

/** Storage keeps what JSON keeps, so a value that went in is not the object that comes out. */
function stored<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

export function createFakeChrome({ version = '0.1.0' }: { version?: string } = {}) {
  /** What chrome.storage.session holds. */
  const session = new Map<string, unknown>();
  /** Alarms that have been set and not cleared. */
  const alarms = new Map<string, { delayInMinutes?: number }>();
  /** The right-click menu as it stands. */
  const menus: Array<Record<string, unknown>> = [];
  /** Site patterns the clinician has allowed for good. */
  const granted = new Set<string>();
  const onStorageChanged = browserEvent<[Record<string, StorageChange>, string]>();

  const tell = (changes: Record<string, StorageChange>) => {
    if (Object.keys(changes).length > 0) onStorageChanged.fire(changes, 'session');
  };

  const chrome = {
    runtime: {
      id: HELPER_ID,
      lastError: undefined as { message: string } | undefined,
      getManifest: () => ({ version }),
      onMessage: browserEvent<[unknown, FakeSender, (answer: unknown) => void]>(),
      onStartup: browserEvent<[]>(),
      onInstalled: browserEvent<[]>(),
    },
    storage: {
      session: {
        get: async (key: string): Promise<Record<string, unknown>> =>
          session.has(key) ? { [key]: stored(session.get(key)) } : {},
        set: async (items: Record<string, unknown>) => {
          const changes: Record<string, StorageChange> = {};
          for (const [key, value] of Object.entries(items)) {
            const before = session.get(key);
            const after = stored(value);
            // The browser reports a change only when something changed.
            if (session.has(key) && JSON.stringify(before) === JSON.stringify(after)) continue;
            changes[key] = { ...(session.has(key) ? { oldValue: stored(before) } : {}), newValue: stored(after) };
            session.set(key, after);
          }
          tell(changes);
        },
        remove: async (key: string) => {
          if (!session.has(key)) return;
          const before = session.get(key);
          session.delete(key);
          tell({ [key]: { oldValue: before } });
        },
      },
      onChanged: onStorageChanged,
    },
    alarms: {
      create: async (name: string, info: { delayInMinutes?: number }) => {
        alarms.set(name, info);
      },
      clear: async (name: string) => alarms.delete(name),
      onAlarm: browserEvent<[{ name: string }]>(),
    },
    contextMenus: {
      removeAll: vi.fn(async () => {
        menus.length = 0;
      }),
      create: vi.fn((properties: Record<string, unknown>, done?: () => void) => {
        menus.push(properties);
        done?.();
        return properties.id;
      }),
      onClicked: browserEvent<[Record<string, unknown>, FakeTab | undefined]>(),
    },
    action: { onClicked: browserEvent<[FakeTab]>() },
    sidePanel: { open: vi.fn(async (_where: { windowId: number }) => undefined) },
    scripting: {
      /** Types successfully unless a test says otherwise. */
      executeScript: vi.fn(async (_injection: unknown): Promise<Array<{ result?: unknown }>> => [{ result: 'inserted' }]),
    },
    tabs: { query: vi.fn(async (_which: unknown): Promise<FakeTab[]> => []) },
    permissions: {
      contains: vi.fn(async ({ origins }: { origins: string[] }) => origins.every((origin) => granted.has(origin))),
      /** Says yes, as a clinician pressing Allow would, unless a test says otherwise. */
      request: vi.fn(async ({ origins }: { origins: string[] }) => {
        origins.forEach((origin) => granted.add(origin));
        return true;
      }),
    },
  };

  return { chrome, session, alarms, menus, granted };
}

export type FakeChrome = ReturnType<typeof createFakeChrome>;
