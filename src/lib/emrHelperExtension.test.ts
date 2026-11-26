// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://gptdoc.ai/notes/note-1" }
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as protocol from '../../extension/lib/protocol.js';
import * as heldNote from '../../extension/lib/held-note.js';
import * as menuLines from '../../extension/lib/menus.js';
import { clearEmrHelper, offerToEmrHelper, pingEmrHelper, type EmrHelperOffer } from './emrHelper';
import { createFakeChrome, HELPER_ID, type FakeChrome, type FakeSender } from './emrHelperFakeChrome';

/**
 * The EMR helper (extension/), short of the part that types into the EMR page
 * (emrHelperInsert.test.tsx) and its side panel (emrHelperPanel.test.ts).
 *
 * The extension is plain JavaScript the browser loads as written, so nothing
 * else in this repository compiles or checks it. What is pinned down here is
 * what it promises a clinic:
 *
 *  - it listens on GPTDoc pages and nowhere else, and takes a note only from one;
 *  - it holds one note, in memory, for fifteen minutes at most;
 *  - what it holds never goes back to a page;
 *  - it has no way to send anything anywhere.
 *
 * The last section joins the app's real half (emrHelper.ts) to the helper's
 * real listener and background script, with this file standing in only for
 * the browser between them.
 */

interface HeldNote extends EmrHelperOffer {
  heldAt: number;
  holdId: string;
  inserted: string[];
}

const { APP_SOURCE, HELPER_SOURCE, PROTOCOL_VERSION, TYPES, MAX_OFFER_CHARS, MAX_SECTIONS, GPTDOC_ORIGINS } = protocol as {
  APP_SOURCE: string;
  HELPER_SOURCE: string;
  PROTOCOL_VERSION: number;
  TYPES: Record<'ping' | 'pong' | 'offer' | 'ack' | 'clear', string>;
  MAX_OFFER_CHARS: number;
  MAX_SECTIONS: number;
  GPTDOC_ORIGINS: readonly string[];
};
const parseOffer = protocol.parseOffer as (payload: unknown) => EmrHelperOffer | null;
const originOf = protocol.originOf as (url: unknown) => string | null;
const isWebPage = protocol.isWebPage as (url: unknown) => boolean;
const isGptdocOrigin = protocol.isGptdocOrigin as (origin: unknown) => boolean;

const { HOLD_MINUTES, STORAGE_KEY, EXPIRY_ALARM, POINTED_KEY, WHOLE_KEY } = heldNote as Record<string, string> & {
  HOLD_MINUTES: number;
};
const sectionKey = heldNote.sectionKey as (index: number) => string;
const createHeldNoteStore = heldNote.createHeldNoteStore as (
  api: unknown,
  now?: () => number,
  newHoldId?: () => string,
) => {
  read(): Promise<HeldNote | null>;
  hold(note: EmrHelperOffer): Promise<void>;
  clear(): Promise<void>;
  markInserted(key: string, holdId: string): Promise<void>;
};

const MENU_ROOT = menuLines.MENU_ROOT as string;
const syncMenus = menuLines.syncMenus as (api: unknown, held: HeldNote | null) => Promise<void>;
const menuChoice = menuLines.menuChoice as (id: string | number, held: HeldNote) => { key: string; text: string } | null;

const CONTENT_SCRIPT = readFileSync('extension/content/gptdoc-page.js', 'utf8');
const EMR = 'https://emr.example.com';

const note = (over: Partial<EmrHelperOffer> = {}): EmrHelperOffer => ({
  noteId: 'note-1',
  patientLabel: 'Jane Doe',
  encounterDate: '2026-08-25',
  profileLabel: 'OSCAR Pro',
  whole: 'Encounter note — 2026-08-25\nPatient: Jane Doe\n\nAssessment:\nViral URI.\n\nPlan:\nFluids.',
  sections: [
    { heading: 'Assessment', text: 'Viral URI.' },
    { heading: 'Plan', text: 'Fluids.' },
  ],
  ...over,
});

const held = (fake: FakeChrome) => fake.session.get(STORAGE_KEY) as HeldNote | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ---- what counts as a note, and as GPTDoc -----------------------------------

describe('what the helper accepts as a note', () => {
  it('takes a note as GPTDoc sends it', () => {
    expect(parseOffer(note())).toEqual(note());
    expect(parseOffer(note({ sections: [] }))).toEqual(note({ sections: [] }));
    expect(parseOffer(note({ encounterDate: '', profileLabel: '' }))).toEqual(note({ encounterDate: '', profileLabel: '' }));
  });

  it('keeps the fields it knows and nothing else a page sent along', () => {
    const padded = {
      ...note(),
      heldAt: 1,
      holdId: 'chosen-by-the-page',
      inserted: ['whole'],
      somethingElse: 'x'.repeat(50),
      sections: [
        { heading: 'Assessment', text: 'Viral URI.', somethingElse: true },
        { heading: 'Plan', text: 'Fluids.' },
      ],
    };
    expect(parseOffer(padded)).toEqual(note());
  });

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['null', null],
    ['text on its own', 'Plan: fluids.'],
    ['a list', [note()]],
    ['a note with no id', note({ noteId: '' })],
    ['an id that is not text', { ...note(), noteId: 42 }],
    ['an id too long to be one', note({ noteId: 'n'.repeat(101) })],
    ['a note that does not say whose it is', note({ patientLabel: '   ' })],
    ['a patient label too long to show', note({ patientLabel: 'J'.repeat(201) })],
    ['a date that is not text', { ...note(), encounterDate: 20260825 }],
    ['a date too long to be one', note({ encounterDate: '2'.repeat(41) })],
    ['an EMR name that is not text', { ...note(), profileLabel: null }],
    ['a note with no text', note({ whole: ' \n ' })],
    ['a note whose text is missing', { ...note(), whole: undefined }],
    ['sections that are not a list', { ...note(), sections: { Plan: 'Fluids.' } }],
    ['more sections than a note has', note({ sections: Array.from({ length: MAX_SECTIONS + 1 }, () => ({ heading: 'Plan', text: 'Fluids.' })) })],
    ['a section with no heading', note({ sections: [{ heading: ' ', text: 'Fluids.' }] })],
    ['a section with no text', note({ sections: [{ heading: 'Plan', text: '' }] })],
    ['a section that is not one', { ...note(), sections: ['Plan: fluids.'] }],
    ['an empty slot in the sections', { ...note(), sections: [null] }],
  ])('refuses %s', (_what, payload) => {
    expect(parseOffer(payload)).toBeNull();
  });

  it('takes a note up to the size limit and refuses one character more', () => {
    const room = MAX_OFFER_CHARS - JSON.stringify(note({ whole: '' })).length;
    const full = note({ whole: 'x'.repeat(room) });
    expect(JSON.stringify(full).length).toBe(MAX_OFFER_CHARS);
    expect(parseOffer(full)).toEqual(full);
    expect(parseOffer(note({ whole: 'x'.repeat(room + 1) }))).toBeNull();
  });

  it('takes as many sections as it says it does', () => {
    const many = note({ sections: Array.from({ length: MAX_SECTIONS }, (_unused, index) => ({ heading: `Section ${index}`, text: 'Text.' })) });
    expect(parseOffer(many)?.sections).toHaveLength(MAX_SECTIONS);
  });
});

describe('what counts as a GPTDoc page', () => {
  it('knows GPTDoc by its exact address', () => {
    for (const origin of ['https://gptdoc.ai', 'https://www.gptdoc.ai', 'http://localhost:5173', 'http://127.0.0.1:4173']) {
      expect(isGptdocOrigin(origin), origin).toBe(true);
    }
    for (const origin of [
      'http://gptdoc.ai',
      'https://gptdoc.ai.evil.example',
      'https://evil-gptdoc.ai',
      'https://app.gptdoc.ai',
      'https://gptdoc.ai:8443',
      'http://localhost:3000',
      'null',
      '',
      null,
      undefined,
    ]) {
      expect(isGptdocOrigin(origin), String(origin)).toBe(false);
    }
  });

  it('reads the site out of an address, and nothing out of what is not one', () => {
    expect(originOf('https://emr.example.com:8443/chart/1?demographic=7#notes')).toBe('https://emr.example.com:8443');
    expect(originOf('not an address')).toBeNull();
    expect(originOf(undefined)).toBeNull();
    expect(originOf(null)).toBeNull();
  });

  it('counts only http and https as web pages', () => {
    for (const url of ['https://emr.example.com/chart', 'http://10.0.0.5:8080/oscar/', 'HTTPS://EMR.EXAMPLE.COM']) {
      expect(isWebPage(url), url).toBe(true);
    }
    for (const url of [
      'chrome://extensions',
      'chrome-extension://abcdef/panel/panel.html',
      'about:blank',
      'file:///C:/chart.html',
      'view-source:https://emr.example.com',
      'javascript:void 0',
      '',
      undefined,
      null,
    ]) {
      expect(isWebPage(url), String(url)).toBe(false);
    }
  });
});

// ---- what the browser is asked for ------------------------------------------

describe('what the helper asks the browser for', () => {
  const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8')) as {
    manifest_version: number;
    version: string;
    permissions: string[];
    host_permissions?: string[];
    optional_host_permissions: string[];
    optional_permissions?: string[];
    externally_connectable?: unknown;
    web_accessible_resources?: unknown;
    content_security_policy?: unknown;
    background: { service_worker: string; type: string };
    side_panel: { default_path: string };
    action: { default_popup?: string };
    content_scripts: Array<{ matches: string[]; js: string[]; all_frames?: boolean; match_about_blank?: boolean; match_origin_as_fallback?: boolean; world?: string }>;
    icons: Record<string, string>;
  };

  it('listens on GPTDoc pages and nowhere else, in the page itself and not in a frame', () => {
    expect(manifest.content_scripts).toHaveLength(1);
    const [script] = manifest.content_scripts;
    // The same list the background script checks a sender against.
    expect(script.matches).toEqual(GPTDOC_ORIGINS.map((origin) => `${origin}/*`));
    expect(script.js).toEqual(['content/gptdoc-page.js']);
    expect(script.all_frames ?? false).toBe(false);
    expect(script.match_about_blank ?? false).toBe(false);
    expect(script.match_origin_as_fallback ?? false).toBe(false);
    // In the browser's separate world for extension scripts, out of reach of the page's own code.
    expect(script.world ?? 'ISOLATED').toBe('ISOLATED');
  });

  it('is installed with no access to any site', () => {
    expect(manifest.host_permissions).toBeUndefined();
    // Asked for one site at a time, when the clinician presses Allow.
    expect(manifest.optional_host_permissions).toEqual(['https://*/*', 'http://*/*']);
    expect(manifest.optional_permissions).toBeUndefined();
  });

  it('asks for the six things it uses, and none of the ones that read a browser', () => {
    expect([...manifest.permissions].sort()).toEqual(['activeTab', 'alarms', 'contextMenus', 'scripting', 'sidePanel', 'storage']);
  });

  it('cannot be reached by other sites or other extensions', () => {
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.web_accessible_resources).toBeUndefined();
    // No loosening of the browser's own rule against remote code.
    expect(manifest.content_security_policy).toBeUndefined();
  });

  it('opens its side panel from the toolbar button rather than a pop-up that would hide the EMR', () => {
    expect(manifest.action.default_popup).toBeUndefined();
    expect(manifest.side_panel.default_path).toBe('panel/panel.html');
  });

  it('loads as it is written, and names only files that are there', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.background).toEqual({ service_worker: 'background.js', type: 'module' });
    const named = [
      manifest.background.service_worker,
      manifest.side_panel.default_path,
      ...manifest.content_scripts.flatMap((script) => script.js),
      ...Object.values(manifest.icons),
      'panel/panel.css',
      'panel/boot.js',
    ];
    for (const path of named) expect(existsSync(join('extension', path)), path).toBe(true);
  });
});

describe('what the helper has no way to do', () => {
  function shipped(dir = 'extension'): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return shipped(path);
      return /\.(?:js|html|css|json)$/.test(entry.name) ? [path] : [];
    });
  }
  const files = shipped().map((path) => ({ path, text: readFileSync(path, 'utf8') }));

  it('is checked file by file', () => {
    // If this list changes, the checks below are looking at a different extension.
    expect(files.map((file) => file.path.replace(/\\/g, '/')).sort()).toEqual([
      'extension/background.js',
      'extension/content/gptdoc-page.js',
      'extension/lib/held-note.js',
      'extension/lib/insert.js',
      'extension/lib/menus.js',
      'extension/lib/protocol.js',
      'extension/manifest.json',
      'extension/manifest.production.json',
      'extension/panel/boot.js',
      'extension/panel/panel.css',
      'extension/panel/panel.html',
      'extension/panel/panel.js',
    ]);
  });

  it.each<[string, RegExp]>([
    ['make a network request', /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\bimportScripts\b/],
    ['touch the clipboard', /clipboard|execCommand\(\s*['"](?:copy|cut|paste)/i],
    ['write a note to a log', /\bconsole\s*\./],
    ['keep a note on disk', /localStorage|sessionStorage|indexedDB|document\.cookie|storage\s*\.\s*(?:local|sync|managed)/],
    ['let a script running in a page read what it holds', /setAccessLevel/],
    ['run code it was not shipped with', /\beval\s*\(|new\s+Function\b|<script[^>]+src\s*=\s*["']?(?:https?:)?\/\//i],
    ['talk to a program outside the browser', /sendNativeMessage|connectNative/],
    ['open, move or read the clinician’s other tabs', /chrome\.(?:webRequest|cookies|history|downloads|windows)\b|tabs\.(?:create|update|remove|captureVisibleTab|sendMessage)/],
    ['load a font, an image or a style from elsewhere', /@import|url\(\s*["']?(?:https?:)?\/\//i],
  ])('cannot %s', (_what, forbidden) => {
    for (const file of files) expect(forbidden.test(file.text), file.path).toBe(false);
  });

  it('names no address but GPTDoc’s own', () => {
    const allowed = new Set([...GPTDOC_ORIGINS, ...GPTDOC_ORIGINS.map((origin) => `${origin}/*`), 'https://*/*', 'http://*/*']);
    for (const file of files) {
      const named = file.text.match(/https?:\/\/[^\s"'`<>)]+/g) ?? [];
      expect(named.filter((address) => !allowed.has(address)), file.path).toEqual([]);
    }
  });
});

// ---- the one note it holds --------------------------------------------------

describe('the note the helper holds', () => {
  function storeAt(start = Date.UTC(2026, 7, 25, 14, 0)) {
    const fake = createFakeChrome();
    let now = start;
    let holds = 0;
    const store = createHeldNoteStore(fake.chrome, () => now, () => `hold-${(holds += 1)}`);
    return {
      fake,
      store,
      start,
      pass: (ms: number) => {
        now += ms;
      },
    };
  }
  const MINUTE = 60_000;

  it('holds it in memory, with when it arrived and nothing typed yet', async () => {
    const { fake, store, start } = storeAt();
    await store.hold(note());

    expect(await store.read()).toEqual({ ...note(), heldAt: start, holdId: 'hold-1', inserted: [] });
    // Session storage: memory only. The stand-in has no disk-backed storage to write to.
    expect(Object.keys(fake.chrome.storage)).toEqual(['session', 'onChanged']);
    expect([...fake.session.keys()]).toEqual([STORAGE_KEY]);
  });

  it('sets the alarm that forgets it after fifteen minutes', async () => {
    const { fake, store } = storeAt();
    await store.hold(note());
    expect(HOLD_MINUTES).toBe(15);
    expect(fake.alarms.get(EXPIRY_ALARM)).toEqual({ delayInMinutes: 15 });
  });

  it('holds one note at a time: a new one replaces the old one, marks and all', async () => {
    const { fake, store } = storeAt();
    await store.hold(note());
    await store.markInserted(WHOLE_KEY, 'hold-1');
    await store.hold(note({ noteId: 'note-2', patientLabel: 'Omar Haddad', whole: 'Patient: Omar Haddad\n\nPlan:\nRest.', sections: [] }));

    expect(await store.read()).toMatchObject({ noteId: 'note-2', patientLabel: 'Omar Haddad', holdId: 'hold-2', inserted: [] });
    // Nothing of the first patient's note is left anywhere in what is held.
    expect(JSON.stringify([...fake.session.values()])).not.toContain('Jane Doe');
    expect(JSON.stringify([...fake.session.values()])).not.toContain('Viral URI');
  });

  it('gives every hold its own id, the same note sent twice included', async () => {
    const fake = createFakeChrome();
    const store = createHeldNoteStore(fake.chrome);
    await store.hold(note());
    const first = (await store.read())!.holdId;
    await store.hold(note());
    const second = (await store.read())!.holdId;

    expect(first).toMatch(/\S{8,}/);
    expect(second).not.toBe(first);
  });

  it('still holds it a second before the fifteen minutes are up, and not once they are', async () => {
    const { fake, store, pass } = storeAt();
    await store.hold(note());

    pass(15 * MINUTE - 1000);
    expect(await store.read()).toMatchObject({ noteId: 'note-1' });

    // The age check, for when the alarm is late or the browser was asleep.
    pass(1000);
    expect(await store.read()).toBeNull();
    expect(fake.session.has(STORAGE_KEY)).toBe(false);
    expect(fake.alarms.has(EXPIRY_ALARM)).toBe(false);
  });

  it('forgets it when told to', async () => {
    const { fake, store } = storeAt();
    await store.hold(note());
    await store.clear();

    expect(await store.read()).toBeNull();
    expect(fake.session.size).toBe(0);
    expect(fake.alarms.size).toBe(0);
  });

  it('remembers which pieces were typed, once each', async () => {
    const { store } = storeAt();
    await store.hold(note());
    await store.markInserted(sectionKey(1), 'hold-1');
    await store.markInserted(sectionKey(1), 'hold-1');
    await store.markInserted(WHOLE_KEY, 'hold-1');

    expect((await store.read())!.inserted).toEqual(['section:1', 'whole']);
  });

  it('does not carry a mark over to a note that arrived meanwhile', async () => {
    const { store } = storeAt();
    await store.hold(note());
    await store.hold(note({ noteId: 'note-2' }));
    await store.markInserted(WHOLE_KEY, 'hold-1');

    expect((await store.read())!.inserted).toEqual([]);
  });

  it('marks nothing when nothing is held', async () => {
    const { fake, store } = storeAt();
    await store.markInserted(WHOLE_KEY, 'hold-1');
    expect(fake.session.size).toBe(0);
  });
});

// ---- the right-click menu ---------------------------------------------------

describe('the right-click menu', () => {
  const heldNow: HeldNote = { ...note(), heldAt: 1, holdId: 'hold-1', inserted: [] };
  const line = (rest: string) => `${MENU_ROOT}/hold-1/${rest}`;

  it('offers the whole note and each section, on fields that take typing and nowhere else', async () => {
    const fake = createFakeChrome();
    await syncMenus(fake.chrome, heldNow);

    expect(fake.menus.map((item) => item.title)).toEqual([
      'GPTDoc EMR helper',
      'Jane Doe · 2026-08-25',
      'Insert whole note',
      'Insert Assessment',
      'Insert Plan',
    ]);
    for (const item of fake.menus) expect(item.contexts).toEqual(['editable']);
    expect(fake.menus.slice(1).every((item) => item.parentId === MENU_ROOT)).toBe(true);
  });

  it('names the patient on a line that cannot be pressed', async () => {
    const fake = createFakeChrome();
    await syncMenus(fake.chrome, heldNow);
    expect(fake.menus[1]).toMatchObject({ id: line('whose'), enabled: false });
  });

  it('shows a name as it is written, not as the menu would read it', async () => {
    const fake = createFakeChrome();
    await syncMenus(fake.chrome, { ...heldNow, patientLabel: 'Smith & Jones %s', sections: [{ heading: 'R&R', text: 'Rest.' }] });
    expect(fake.menus[1]!.title).toBe('Smith && Jones % s · 2026-08-25');
    expect(fake.menus[3]!.title).toBe('Insert R&&R');
  });

  it('is taken away when nothing is held', async () => {
    const fake = createFakeChrome();
    await syncMenus(fake.chrome, heldNow);
    await syncMenus(fake.chrome, null);
    expect(fake.menus).toEqual([]);
  });

  it('is redrawn, not added to, when the note changes', async () => {
    const fake = createFakeChrome();
    await syncMenus(fake.chrome, heldNow);
    await syncMenus(fake.chrome, { ...heldNow, holdId: 'hold-2', patientLabel: 'Omar Haddad', sections: [] });
    expect(fake.menus.map((item) => item.title)).toEqual(['GPTDoc EMR helper', 'Omar Haddad · 2026-08-25', 'Insert whole note']);
  });

  it('turns a pressed line into the text to type', () => {
    expect(menuChoice(line('whole'), heldNow)).toEqual({ key: 'whole', text: heldNow.whole });
    expect(menuChoice(line('section/1'), heldNow)).toEqual({ key: 'section:1', text: 'Fluids.' });
  });

  it.each<[string, string | number]>([
    ['the line with the patient’s name', line('whose')],
    ['the heading of the menu', MENU_ROOT],
    ['a section the note does not have', line('section/9')],
    ['a line that is not one', line('section/')],
    ['a line with something added', line('section/1/extra')],
    ['a line with a number that is not a place', line('section/-1')],
    ['a line drawn for an earlier note', `${MENU_ROOT}/hold-0/whole`],
    ['another extension’s line', 'some-other-menu/whole'],
    ['a line named by number', 7],
  ])('types nothing for %s', (_what, id) => {
    expect(menuChoice(id, heldNow)).toBeNull();
  });
});

// ---- the script that listens to a GPTDoc page -------------------------------

describe('the script that listens to a GPTDoc page', () => {
  interface Reply {
    message: Record<string, unknown>;
    targetOrigin: string;
  }

  function listening(runtime: { getManifest: () => { version: string }; sendMessage: (message: unknown) => unknown }) {
    const origin = 'https://gptdoc.ai';
    const listeners: Array<(event: unknown) => void> = [];
    const replies: Reply[] = [];
    const page = {
      location: { origin },
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        if (type === 'message') listeners.push(listener);
      },
      postMessage: (message: Record<string, unknown>, targetOrigin: string) => {
        replies.push({ message, targetOrigin });
      },
    };
    new Function('window', 'chrome', CONTENT_SCRIPT)(page, { runtime });
    /** A message reaching the page. From the page itself unless a test says otherwise. */
    const hear = (data: unknown, from: { source?: unknown; origin?: string } = {}) => {
      for (const listener of listeners) {
        listener({ data, source: 'source' in from ? from.source : page, origin: from.origin ?? origin });
      }
    };
    return { origin, replies, hear };
  }

  const fromApp = (type: string, id: string, extra: Record<string, unknown> = {}) => ({
    source: APP_SOURCE,
    version: PROTOCOL_VERSION,
    type,
    id,
    ...extra,
  });
  /** The background script's side, answering every message with `answer` (nothing at all when undefined). */
  const runtime = (answer: unknown) => ({
    getManifest: () => ({ version: '0.1.0' }),
    sendMessage: vi.fn(async (_message: unknown) => answer),
  });

  it('answers "I am here" with its version, to this page and no other', () => {
    const { origin, replies, hear } = listening(runtime({ ok: true }));
    hear(fromApp(TYPES.ping, 'q1'));

    expect(replies).toEqual([
      {
        message: { source: HELPER_SOURCE, version: PROTOCOL_VERSION, type: TYPES.pong, id: 'q1', helperVersion: '0.1.0' },
        targetOrigin: origin,
      },
    ]);
  });

  it('ignores everything that is not this page speaking as the app', () => {
    const background = runtime({ ok: true });
    const { replies, hear } = listening(background);
    const ping = fromApp(TYPES.ping, 'q1');
    const offer = fromApp(TYPES.offer, 'q2', { payload: note() });

    for (const message of [ping, offer]) {
      hear(message, { source: {} }); // a frame inside the page
      hear(message, { source: null });
      hear(message, { origin: 'https://elsewhere.example' });
      hear({ ...message, source: 'someone-else' });
      hear({ ...message, source: HELPER_SOURCE }); // its own answers come round to it too
      hear({ ...message, version: 2 });
      hear({ ...message, id: undefined });
      hear({ ...message, id: 7 });
      hear({ ...message, id: '' });
      hear({ ...message, id: 'q'.repeat(101) });
      hear({ ...message, type: 'emr-helper/read' });
    }
    hear(null);
    hear('emr-helper/ping');
    hear(42);

    expect(replies).toEqual([]);
    expect(background.sendMessage).not.toHaveBeenCalled();
  });

  it('passes a note to the helper and tells the page it was taken', async () => {
    const background = runtime({ ok: true });
    const { origin, replies, hear } = listening(background);
    hear(fromApp(TYPES.offer, 'q2', { payload: note() }));

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(background.sendMessage).toHaveBeenCalledWith({ type: TYPES.offer, payload: note() });
    expect(replies[0]).toEqual({
      message: { source: HELPER_SOURCE, version: PROTOCOL_VERSION, type: TYPES.ack, id: 'q2', ok: true, reason: undefined },
      targetOrigin: origin,
    });
  });

  it('tells the page when the helper would not take it', async () => {
    const { replies, hear } = listening(runtime({ ok: false, reason: 'not-accepted' }));
    hear(fromApp(TYPES.offer, 'q2', { payload: note({ whole: '' }) }));

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(replies[0]!.message).toMatchObject({ type: TYPES.ack, id: 'q2', ok: false, reason: 'not-accepted' });
  });

  it('tells the page "not taken" when the helper did not answer', async () => {
    const { replies, hear } = listening(runtime(undefined));
    hear(fromApp(TYPES.offer, 'q2', { payload: note() }));

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(replies[0]!.message).toMatchObject({ ok: false, reason: 'no-answer' });
  });

  it('tells the page "not taken" when the helper was reloaded underneath it', async () => {
    const thrown = listening({
      getManifest: () => ({ version: '0.1.0' }),
      sendMessage: () => {
        throw new Error('Extension context invalidated.');
      },
    });
    thrown.hear(fromApp(TYPES.offer, 'q2', { payload: note() }));
    await vi.waitFor(() => expect(thrown.replies).toHaveLength(1));
    expect(thrown.replies[0]!.message).toMatchObject({ type: TYPES.ack, id: 'q2', ok: false, reason: 'helper-unavailable' });

    const rejected = listening({
      getManifest: () => ({ version: '0.1.0' }),
      sendMessage: async () => {
        throw new Error('Could not establish connection. Receiving end does not exist.');
      },
    });
    rejected.hear(fromApp(TYPES.offer, 'q3', { payload: note() }));
    await vi.waitFor(() => expect(rejected.replies).toHaveLength(1));
    expect(rejected.replies[0]!.message).toMatchObject({ id: 'q3', ok: false, reason: 'helper-unavailable' });
  });

  it('says nothing to "are you there", like a browser without the helper, once it has been reloaded', () => {
    const { replies, hear } = listening({
      getManifest: () => {
        throw new Error('Extension context invalidated.');
      },
      sendMessage: async () => undefined,
    });
    hear(fromApp(TYPES.ping, 'q1'));
    expect(replies).toEqual([]);
  });

  it('turns away a note over the size limit before it reaches the helper, and takes one at the limit', async () => {
    const background = runtime({ ok: true });
    const { replies, hear } = listening(background);
    const room = MAX_OFFER_CHARS - JSON.stringify(note({ whole: '' })).length;

    hear(fromApp(TYPES.offer, 'big', { payload: note({ whole: 'x'.repeat(room + 1) }) }));
    expect(replies).toHaveLength(1);
    expect(replies[0]!.message).toMatchObject({ type: TYPES.ack, id: 'big', ok: false, reason: 'too-large' });
    expect(background.sendMessage).not.toHaveBeenCalled();

    hear(fromApp(TYPES.offer, 'fits', { payload: note({ whole: 'x'.repeat(room) }) }));
    await vi.waitFor(() => expect(replies).toHaveLength(2));
    expect(replies[1]!.message).toMatchObject({ id: 'fits', ok: true });
  });

  it('turns away an offer with nothing in it', () => {
    const background = runtime({ ok: true });
    const { replies, hear } = listening(background);
    hear(fromApp(TYPES.offer, 'empty'));

    expect(replies[0]!.message).toMatchObject({ type: TYPES.ack, id: 'empty', ok: false, reason: 'not-accepted' });
    expect(background.sendMessage).not.toHaveBeenCalled();
  });

  it('passes on the request to forget', async () => {
    const background = runtime({ ok: true });
    const { replies, hear } = listening(background);
    hear(fromApp(TYPES.clear, 'bye'));

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(background.sendMessage).toHaveBeenCalledWith({ type: TYPES.clear });
    expect(replies[0]!.message).toMatchObject({ type: TYPES.ack, id: 'bye', ok: true });
  });

  it('never tells the page what the helper holds, whatever the helper answered', async () => {
    const leaky = { ok: true, reason: undefined, heldNote: note(), whole: note().whole };
    const { replies, hear } = listening(runtime(leaky));
    hear(fromApp(TYPES.ping, 'q1'));
    hear(fromApp(TYPES.offer, 'q2', { payload: note() }));
    hear(fromApp(TYPES.clear, 'q3'));

    await vi.waitFor(() => expect(replies).toHaveLength(3));
    for (const { message } of replies) {
      const extra = Object.keys(message).filter((key) => !['source', 'version', 'type', 'id', 'ok', 'reason', 'helperVersion'].includes(key));
      expect(extra).toEqual([]);
    }
    expect(JSON.stringify(replies)).not.toContain('Fluids');
    expect(JSON.stringify(replies)).not.toContain('Jane Doe');
  });
});

// ---- the background script --------------------------------------------------

/** Loads extension/background.js the way the browser does: once, with `chrome` already there. */
async function startBackground(): Promise<FakeChrome> {
  const fake = createFakeChrome();
  vi.resetModules();
  vi.stubGlobal('chrome', fake.chrome);
  await import('../../extension/background.js');
  return fake;
}

const gptdocTab: FakeSender = { id: HELPER_ID, tab: { id: 7 }, frameId: 0, origin: 'https://gptdoc.ai', url: 'https://gptdoc.ai/notes/note-1' };

/** A message from the listening script reaching the background script. */
function deliver(fake: FakeChrome, message: unknown, sender: FakeSender = gptdocTab) {
  const respond = vi.fn();
  const [willAnswer] = fake.chrome.runtime.onMessage.fire(message, sender, respond);
  return { willAnswer, respond };
}

async function holdNote(fake: FakeChrome, offered: EmrHelperOffer = note()): Promise<HeldNote> {
  const { respond } = deliver(fake, { type: TYPES.offer, payload: offered });
  await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true }));
  await vi.waitFor(() => expect(fake.menus.length).toBeGreaterThan(0));
  return held(fake)!;
}

describe('the background script: taking a note', () => {
  it('holds a note sent from a GPTDoc page and says it was taken', async () => {
    const fake = await startBackground();
    const { willAnswer, respond } = deliver(fake, { type: TYPES.offer, payload: note() });

    // True tells the browser the answer comes later, once the note is held.
    expect(willAnswer).toBe(true);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true }));
    expect(held(fake)).toMatchObject({ ...note(), inserted: [] });
    expect(fake.alarms.get(EXPIRY_ALARM)).toEqual({ delayInMinutes: 15 });
  });

  it.each<[string, FakeSender]>([
    ['another extension', { ...gptdocTab, id: 'some-other-extension' }],
    ['one of its own pages rather than a tab', { ...gptdocTab, tab: undefined }],
    ['a frame inside a GPTDoc page', { ...gptdocTab, frameId: 3 }],
    ['a page that is not GPTDoc', { ...gptdocTab, origin: EMR, url: `${EMR}/chart` }],
    ['an address made to look like GPTDoc', { ...gptdocTab, origin: 'https://gptdoc.ai.evil.example' }],
    ['a GPTDoc address inside a page that is not', { ...gptdocTab, origin: EMR, url: 'https://gptdoc.ai/notes/note-1' }],
    ['a sender with no address at all', { id: HELPER_ID, tab: { id: 7 }, frameId: 0 }],
  ])('takes nothing from %s', async (_who, sender) => {
    const fake = await startBackground();
    for (const message of [{ type: TYPES.offer, payload: note() }, { type: TYPES.clear }]) {
      const { willAnswer, respond } = deliver(fake, message, sender);
      expect(willAnswer).toBe(false);
      expect(respond).not.toHaveBeenCalled();
    }
    await Promise.resolve();
    expect(fake.session.size).toBe(0);
  });

  it('goes by the address of the page where the browser gives no origin', async () => {
    const fake = await startBackground();
    const { respond } = deliver(fake, { type: TYPES.offer, payload: note() }, { ...gptdocTab, origin: undefined });
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true }));
  });

  it('does not take what is not a note', async () => {
    const fake = await startBackground();
    const { willAnswer, respond } = deliver(fake, { type: TYPES.offer, payload: note({ whole: '' }) });

    expect(willAnswer).toBe(false);
    expect(respond).toHaveBeenCalledWith({ ok: false, reason: 'not-accepted' });
    expect(fake.session.size).toBe(0);
  });

  it('says so when the browser could not hold the note', async () => {
    const fake = await startBackground();
    fake.chrome.storage.session.set = async () => {
      throw new Error('Session storage quota bytes exceeded.');
    };
    const { respond } = deliver(fake, { type: TYPES.offer, payload: note() });
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: false, reason: 'not-held' }));
  });

  it('forgets the note when GPTDoc says the clinician signed out', async () => {
    const fake = await startBackground();
    await holdNote(fake);
    const { respond } = deliver(fake, { type: TYPES.clear });

    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true }));
    expect(fake.session.has(STORAGE_KEY)).toBe(false);
    expect(fake.alarms.size).toBe(0);
    await vi.waitFor(() => expect(fake.menus).toEqual([]));
  });

  it('has no answer for a message it has no meaning for, and never hands back what it holds', async () => {
    const fake = await startBackground();
    await holdNote(fake);
    for (const type of [TYPES.ping, 'emr-helper/read', 'emr-helper/held', undefined]) {
      const { willAnswer, respond } = deliver(fake, { type });
      expect(willAnswer).toBe(false);
      expect(respond).not.toHaveBeenCalled();
    }
    // Every answer it does give, to anything, is "ok" or a reason: never the note.
    const { respond } = deliver(fake, { type: TYPES.offer, payload: note() });
    await vi.waitFor(() => expect(respond).toHaveBeenCalled());
    expect(JSON.stringify(respond.mock.calls)).not.toContain('Fluids');
  });
});

describe('the background script: forgetting, and the menu', () => {
  it('forgets the note when its alarm rings, and not when another does', async () => {
    const fake = await startBackground();
    await holdNote(fake);

    fake.chrome.alarms.onAlarm.fire({ name: 'some-other-alarm' });
    await Promise.resolve();
    expect(fake.session.has(STORAGE_KEY)).toBe(true);

    fake.chrome.alarms.onAlarm.fire({ name: EXPIRY_ALARM });
    await vi.waitFor(() => expect(fake.session.has(STORAGE_KEY)).toBe(false));
    await vi.waitFor(() => expect(fake.menus).toEqual([]));
  });

  it('draws the menu for the note it holds', async () => {
    const fake = await startBackground();
    await holdNote(fake);
    expect(fake.menus.map((item) => item.title)).toEqual([
      'GPTDoc EMR helper',
      'Jane Doe · 2026-08-25',
      'Insert whole note',
      'Insert Assessment',
      'Insert Plan',
    ]);
  });

  it('does not redraw the menu when a piece is only being marked as typed', async () => {
    const fake = await startBackground();
    const first = await holdNote(fake);
    const drawn = fake.chrome.contextMenus.removeAll.mock.calls.length;

    await fake.chrome.storage.session.set({ [STORAGE_KEY]: { ...first, inserted: ['whole'] } });
    await Promise.resolve();
    expect(fake.chrome.contextMenus.removeAll.mock.calls.length).toBe(drawn);
  });

  it('ends with no menu when a note arrives and is cleared straight after', async () => {
    const fake = await startBackground();
    // The browser takes its time removing the old lines, as it can.
    fake.chrome.contextMenus.removeAll.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      fake.menus.length = 0;
    });
    const arrived = { ...note(), heldAt: 1, holdId: 'hold-1', inserted: [] };
    fake.chrome.storage.onChanged.fire({ [STORAGE_KEY]: { newValue: arrived } }, 'session');
    fake.chrome.storage.onChanged.fire({ [STORAGE_KEY]: { oldValue: arrived } }, 'session');

    await vi.waitFor(() => expect(fake.chrome.contextMenus.removeAll).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fake.menus).toEqual([]);
  });

  it('takes no notice of storage that is not the held note', async () => {
    const fake = await startBackground();
    fake.chrome.storage.onChanged.fire({ [POINTED_KEY]: { newValue: { tabId: 1, origin: EMR } } }, 'session');
    fake.chrome.storage.onChanged.fire({ [STORAGE_KEY]: { newValue: { ...note(), heldAt: 1, holdId: 'x', inserted: [] } } }, 'local');
    await Promise.resolve();
    expect(fake.chrome.contextMenus.removeAll).not.toHaveBeenCalled();
  });

  it('clears a menu left over from before the browser was restarted', async () => {
    const fake = await startBackground();
    fake.menus.push({ id: MENU_ROOT, title: 'GPTDoc EMR helper' });
    fake.chrome.runtime.onStartup.fire();
    await vi.waitFor(() => expect(fake.menus).toEqual([]));
  });

  it('clears a menu left over from before the helper was updated', async () => {
    const fake = await startBackground();
    fake.menus.push({ id: MENU_ROOT, title: 'GPTDoc EMR helper' });
    fake.chrome.runtime.onInstalled.fire();
    await vi.waitFor(() => expect(fake.menus).toEqual([]));
  });
});

describe('the background script: the toolbar button', () => {
  it('opens the side panel while the press still counts as the clinician’s own', async () => {
    const fake = await startBackground();
    fake.chrome.action.onClicked.fire({ id: 5, windowId: 2, url: `${EMR}/chart/1?demographic=7` });

    // Already called by the time the listener returned: nothing was awaited first.
    expect(fake.chrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 2 });
    // And it notes which site the button was pressed on: the site, not the page.
    await vi.waitFor(() => expect(fake.session.get(POINTED_KEY)).toEqual({ tabId: 5, origin: EMR }));
  });

  it.each<[string, string | undefined]>([
    ['a browser page', 'chrome://extensions'],
    ['one of its own pages', 'chrome-extension://abcdef/panel/panel.html'],
    ['a tab whose address the browser kept to itself', undefined],
  ])('notes no site when the button is pressed on %s', async (_what, url) => {
    const fake = await startBackground();
    await fake.chrome.storage.session.set({ [POINTED_KEY]: { tabId: 5, origin: EMR } });
    fake.chrome.action.onClicked.fire({ id: 6, windowId: 2, url });

    expect(fake.chrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 2 });
    await vi.waitFor(() => expect(fake.session.get(POINTED_KEY)).toBeNull());
  });
});

describe('the background script: typing from the right-click menu', () => {
  const lineOf = (fake: FakeChrome, title: string) => String(fake.menus.find((item) => item.title === title)!.id);
  const typedWith = (fake: FakeChrome) => fake.chrome.scripting.executeScript.mock.calls.map(([injection]) => injection as {
    target: { tabId: number; frameIds: number[]; allFrames?: boolean };
    args: string[];
  });

  it('types the whole note into the field that was right-clicked, and marks it typed', async () => {
    const fake = await startBackground();
    await holdNote(fake);
    fake.chrome.contextMenus.onClicked.fire({ menuItemId: lineOf(fake, 'Insert whole note'), pageUrl: `${EMR}/chart/1`, frameId: 0, editable: true }, { id: 9 });

    await vi.waitFor(() => expect(held(fake)!.inserted).toEqual(['whole']));
    expect(typedWith(fake)).toEqual([expect.objectContaining({ target: { tabId: 9, frameIds: [0] }, args: [note().whole] })]);
  });

  it('types one section, into the frame that was right-clicked and no other', async () => {
    const fake = await startBackground();
    await holdNote(fake);
    fake.chrome.contextMenus.onClicked.fire({ menuItemId: lineOf(fake, 'Insert Plan'), pageUrl: `${EMR}/chart/1`, frameId: 4, editable: true }, { id: 9 });

    await vi.waitFor(() => expect(held(fake)!.inserted).toEqual(['section:1']));
    expect(typedWith(fake)).toEqual([expect.objectContaining({ target: { tabId: 9, frameIds: [4] }, args: ['Fluids.'] })]);
    expect(typedWith(fake)[0]!.target.allFrames).toBeUndefined();
  });

  it('marks nothing as typed when nothing was', async () => {
    const fake = await startBackground();
    await holdNote(fake);
    fake.chrome.scripting.executeScript.mockResolvedValueOnce([{ result: 'refused' }]);
    fake.chrome.contextMenus.onClicked.fire({ menuItemId: lineOf(fake, 'Insert whole note'), pageUrl: `${EMR}/chart/1`, frameId: 0 }, { id: 9 });

    await vi.waitFor(() => expect(fake.chrome.scripting.executeScript).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(held(fake)!.inserted).toEqual([]);
  });

  it('keeps quiet, and marks nothing, when the browser will not let it into the page', async () => {
    const fake = await startBackground();
    await holdNote(fake);
    fake.chrome.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access contents of the page.'));
    fake.chrome.contextMenus.onClicked.fire({ menuItemId: lineOf(fake, 'Insert whole note'), pageUrl: `${EMR}/chart/1`, frameId: 2 }, { id: 9 });

    await vi.waitFor(() => expect(fake.chrome.scripting.executeScript).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(held(fake)!.inserted).toEqual([]);
  });

  it.each<[string, { pageUrl?: string; tab?: { id?: number; url?: string } }]>([
    ['into GPTDoc itself', { pageUrl: 'https://gptdoc.ai/notes/note-1', tab: { id: 9 } }],
    ['into GPTDoc running on this machine', { pageUrl: 'http://localhost:5173/notes/note-1', tab: { id: 9 } }],
    ['into a page that is not a web page', { pageUrl: 'chrome-extension://abcdef/panel/panel.html', tab: { id: 9 } }],
    ['where it cannot tell what page it is', { tab: { id: 9 } }],
    ['where there is no tab', { pageUrl: `${EMR}/chart/1` }],
    ['where the tab has no id', { pageUrl: `${EMR}/chart/1`, tab: {} }],
  ])('types nothing %s', async (_where, { pageUrl, tab }) => {
    const fake = await startBackground();
    await holdNote(fake);
    fake.chrome.contextMenus.onClicked.fire({ menuItemId: lineOf(fake, 'Insert whole note'), pageUrl, frameId: 0 }, tab);

    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fake.chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('types nothing from the line that only names the patient', async () => {
    const fake = await startBackground();
    await holdNote(fake);
    fake.chrome.contextMenus.onClicked.fire({ menuItemId: lineOf(fake, 'Jane Doe · 2026-08-25'), pageUrl: `${EMR}/chart/1`, frameId: 0 }, { id: 9 });

    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fake.chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('types nothing from a line that was drawn for an earlier note', async () => {
    const fake = await startBackground();
    await holdNote(fake);
    const stale = lineOf(fake, 'Insert whole note');
    const { respond } = deliver(fake, { type: TYPES.offer, payload: note({ noteId: 'note-2', patientLabel: 'Omar Haddad', whole: 'A different patient.' }) });
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true }));

    fake.chrome.contextMenus.onClicked.fire({ menuItemId: stale, pageUrl: `${EMR}/chart/1`, frameId: 0 }, { id: 9 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fake.chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('types nothing once the fifteen minutes are up, even with the menu still showing', async () => {
    const start = Date.UTC(2026, 7, 25, 14, 0);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    const fake = await startBackground();
    await holdNote(fake);
    const line = lineOf(fake, 'Insert whole note');

    vi.setSystemTime(start + 15 * 60_000);
    fake.chrome.contextMenus.onClicked.fire({ menuItemId: line, pageUrl: `${EMR}/chart/1`, frameId: 0 }, { id: 9 });

    await vi.waitFor(() => expect(fake.session.has(STORAGE_KEY)).toBe(false));
    expect(fake.chrome.scripting.executeScript).not.toHaveBeenCalled();
  });
});

// ---- the app and the helper, joined up --------------------------------------

declare const jsdom: { reconfigure(options: { url: string }): void };

describe('GPTDoc and the helper, joined up', () => {
  let fake: FakeChrome;
  let postedTo: string[];
  let heardByPage: Array<Record<string, unknown>>;
  let detach: Array<() => void>;

  beforeEach(async () => {
    fake = await startBackground();
    postedTo = [];
    heardByPage = [];
    detach = [];

    // jsdom delivers a posted message with no origin and no source. A browser
    // stamps both, and both halves check them, so this does what a browser does.
    vi.spyOn(window, 'postMessage').mockImplementation(((message: unknown, targetOrigin: string) => {
      postedTo.push(targetOrigin);
      setTimeout(() => {
        window.dispatchEvent(
          new MessageEvent('message', { data: structuredClone(message), origin: window.location.origin, source: window }),
        );
      }, 0);
    }) as typeof window.postMessage);

    // The browser's part between the listening script and the background script.
    const sendMessage = (message: unknown) =>
      new Promise<unknown>((resolve) => {
        const sender: FakeSender = { id: HELPER_ID, tab: { id: 7 }, frameId: 0, origin: window.location.origin, url: window.location.href };
        const answers = fake.chrome.runtime.onMessage.fire(structuredClone(message), sender, resolve);
        if (!answers.includes(true)) resolve(undefined);
      });

    const listen = (listener: (event: MessageEvent) => void) => {
      window.addEventListener('message', listener);
      detach.push(() => window.removeEventListener('message', listener));
    };
    // The helper's real listening script, on this page.
    const added = vi.spyOn(window, 'addEventListener');
    new Function('window', 'chrome', CONTENT_SCRIPT)(window, { runtime: { getManifest: fake.chrome.runtime.getManifest, sendMessage } });
    const installed = added.mock.calls.filter(([type]) => type === 'message').map(([, listener]) => listener as EventListener);
    added.mockRestore();
    expect(installed).toHaveLength(1);
    detach.push(() => window.removeEventListener('message', installed[0]!));
    // And everything any other script in the page could overhear.
    listen((event) => heardByPage.push(event.data as Record<string, unknown>));
  });

  afterEach(() => {
    for (const stop of detach) stop();
    jsdom.reconfigure({ url: 'https://gptdoc.ai/notes/note-1' });
  });

  it('runs on a GPTDoc address in this test, as it does in the browser', () => {
    expect(isGptdocOrigin(window.location.origin)).toBe(true);
  });

  it('lets the app find the helper', async () => {
    expect(await pingEmrHelper()).toBe('0.1.0');
  });

  it('holds a note the app sent, and tells the page only that it was taken', async () => {
    expect(await offerToEmrHelper(note())).toBe(true);

    expect(held(fake)).toMatchObject({ ...note(), inserted: [] });
    await vi.waitFor(() => expect(fake.menus.map((item) => item.title)).toContain('Insert Plan'));

    const fromHelper = heardByPage.filter((message) => message.source === HELPER_SOURCE);
    expect(fromHelper.map((message) => message.type)).toEqual([TYPES.ack]);
    expect(JSON.stringify(fromHelper)).not.toContain('Fluids');
    expect(JSON.stringify(fromHelper)).not.toContain('Jane Doe');
  });

  it('tells the app when the helper would not take the note', async () => {
    expect(await offerToEmrHelper(note({ whole: '   ' }))).toBe(false);
    expect(fake.session.size).toBe(0);
  });

  it('empties the helper when the app signs out', async () => {
    await offerToEmrHelper(note());
    expect(fake.session.has(STORAGE_KEY)).toBe(true);

    clearEmrHelper();
    await vi.waitFor(() => expect(fake.session.has(STORAGE_KEY)).toBe(false));
    await vi.waitFor(() => expect(fake.menus).toEqual([]));
  });

  it('keeps the whole conversation on this page: nothing is posted to any other window', async () => {
    await pingEmrHelper();
    await offerToEmrHelper(note());
    clearEmrHelper();
    await vi.waitFor(() => expect(fake.session.has(STORAGE_KEY)).toBe(false));

    expect(postedTo.length).toBeGreaterThanOrEqual(6);
    expect(new Set(postedTo)).toEqual(new Set([window.location.origin]));
  });

  it('would not hold a note from another site even if its listening script ran there', async () => {
    // The browser only runs that script on GPTDoc addresses. This is the second
    // lock: the background script checks where a note came from for itself.
    jsdom.reconfigure({ url: `${EMR}/chart/1` });
    expect(await pingEmrHelper()).toBe('0.1.0');
    expect(await offerToEmrHelper(note())).toBe(false);
    expect(fake.session.size).toBe(0);
  });
});
