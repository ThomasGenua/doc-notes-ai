#!/usr/bin/env node
/**
 * The EMR helper (extension/) in a real browser.
 *
 * The unit tests run the helper's code against a stand-in for the browser.
 * This loads the extension itself into Chromium and does what a clinician
 * does, against two small pages served from this machine: one standing in for
 * GPTDoc (running the app's real src/lib/emrHelper.ts), one for a web EMR.
 *
 * It runs twice.
 *
 *  1. As shipped: the folder exactly as it is. The helper answers GPTDoc and
 *     nobody else, holds the note in memory with its alarm, shows it in its
 *     panel, and is stopped by the browser from typing into the EMR page,
 *     because nobody has allowed it there yet.
 *
 *  2. Allowed: a copy with one key added to its manifest, giving it the two
 *     test sites. That key stands for the clinician pressing the toolbar button
 *     or "Allow", which only a person can do. Then the panel's real Insert
 *     buttons type into real fields.
 *
 * WHAT THIS CANNOT PRESS
 *
 * The toolbar button, the side panel as a side panel, the browser's own "allow
 * this site?" question and the right-click menu are parts of the browser, not
 * of a page, and a script has no hands for them. So the panel is opened as a
 * tab (the same page, the same code), and the right-click handler is run by
 * handing it the event the browser would have sent, where the browser allows
 * that. And the browser here is headless: every page believes it has the
 * focus, so what an EMR does when focus really moves to the side panel is not
 * seen. Those are for a person with an EMR in front of them.
 *
 * Not part of `vitest` or `playwright test`. Run it by hand:
 *
 *   node scripts/check-emr-helper.mjs
 *
 * It needs port 5173 or 8081 free: the helper listens only on GPTDoc's own
 * addresses, and those are the ones a development machine can serve. Set
 * EMR_HELPER_CHROMIUM to a Chromium binary to use one other than Playwright's,
 * and EMR_HELPER_TMP to keep the browser profile and the copy somewhere other
 * than the system's temporary folder. Both are removed at the end.
 */
import { chromium } from 'playwright';
import ts from 'typescript';
import http from 'node:http';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAY } from '../extension/panel/panel.js';
import { GPTDOC_ORIGINS } from '../extension/lib/protocol.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXTENSION = join(ROOT, 'extension');
const SCRATCH = process.env.EMR_HELPER_TMP || tmpdir();
const MANIFEST = JSON.parse(readFileSync(join(EXTENSION, 'manifest.json'), 'utf8'));

// Synthetic. No patient is described here.
const NOTE = {
  noteId: 'check-note-1',
  patientLabel: 'Test Patient',
  encounterDate: '2026-08-25',
  profileLabel: 'OSCAR Pro',
  whole: [
    'Encounter note — 2026-08-25',
    'Patient: Test Patient',
    '',
    'Assessment:',
    'Viral upper respiratory infection.',
    '',
    'Plan:',
    'Fluids. Return if breathing worsens.',
  ].join('\n'),
  sections: [
    { heading: 'Assessment', text: 'Viral upper respiratory infection.' },
    { heading: 'Plan', text: 'Fluids. Return if breathing worsens.' },
  ],
};
const PLAN = NOTE.sections[1].text;
const ASSESSMENT = NOTE.sections[0].text;

// ---- the two pages ----------------------------------------------------------

/** The app's own half of the conversation, as the browser would load it. */
const APP_SIDE = ts.transpileModule(readFileSync(join(ROOT, 'src/lib/emrHelper.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;

const PAGE_SCRIPT = `
  <script type="module">
    import * as helper from '/emrHelper.js';
    window.emrHelper = helper;
  </script>
  <script>
    // What any script in the page can overhear, and what the page's own code is told was typed.
    window.overheard = [];
    window.addEventListener('message', (event) => window.overheard.push(event.data));
    window.told = [];
    for (const type of ['input', 'change']) {
      document.addEventListener(type, (event) => {
        window.told.push({ type, field: event.target.id || event.target.tagName, inputType: event.inputType, trusted: event.isTrusted });
      }, true);
    }
  </script>`;

const GPTDOC_PAGE = `<!doctype html><meta charset="utf-8"><title>GPTDoc stand-in</title>${PAGE_SCRIPT}
  <h1>GPTDoc stand-in</h1>
  <textarea id="draft" rows="4" cols="60">A note still being written.</textarea>`;

const emrPage = (frameOrigin) => `<!doctype html><meta charset="utf-8"><title>EMR stand-in</title>${PAGE_SCRIPT}
  <h1 id="banner">Encounter</h1>
  <p><textarea id="note" rows="6" cols="70">Seen today. Follow up in a week.</textarea></p>
  <p><textarea id="menu-note" rows="6" cols="70"></textarea></p>
  <p><input id="line" size="80"></p>
  <p><input id="reason" maxlength="12" value="Reason: "></p>
  <p><input id="password" type="password"></p>
  <p><textarea id="signed" rows="2" cols="70" readonly>Signed 2026-08-25.</textarea></p>
  <div id="editor" contenteditable="true" style="border:1px solid #888;min-height:3em"><p>Seen today.</p></div>
  <p><iframe id="frame-a" width="500" height="80" srcdoc="<body contenteditable='true'><p>First editor.</p></body>"></iframe></p>
  <p><iframe id="frame-b" width="500" height="80" srcdoc="<body contenteditable='true'><p>Second editor.</p></body>"></iframe></p>
  <p><iframe id="frame-other" width="500" height="80" src="${frameOrigin}/frame"></iframe></p>
  <p><closed-field id="component"></closed-field></p>
  <script>
    customElements.define('closed-field', class extends HTMLElement {
      constructor() {
        super();
        const root = this.attachShadow({ mode: 'closed' });
        root.innerHTML = '<textarea rows="3" cols="70"></textarea>';
        this.peek = () => root.querySelector('textarea').value;
      }
    });
  </script>`;

const OTHER_SITE_TEXT = 'An editor served by another site.';
const OTHER_SITE_FRAME = `<!doctype html><meta charset="utf-8"><body contenteditable="true"><p>${OTHER_SITE_TEXT}</p></body>`;

function serve(port, pages) {
  return new Promise((resolve, reject) => {
    const hits = [];
    const server = http.createServer((request, response) => {
      const path = new URL(request.url, 'http://localhost').pathname;
      hits.push(path);
      const page = pages[path];
      if (!page) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'content-type': page.type ?? 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      response.end(page.body);
    });
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ port: server.address().port, hits, close: () => new Promise((done) => server.close(done)) }));
  });
}

// ---- reporting --------------------------------------------------------------

const results = [];
async function check(name, run) {
  try {
    const detail = await run();
    results.push({ name, ok: true });
    console.log(`  ok    ${name}${detail ? `  (${detail})` : ''}`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`  FAIL  ${name}\n          ${String(error?.message ?? error).split('\n').slice(0, 3).join('\n          ')}`);
  }
}
function note(text) {
  console.log(`  --    ${text}`);
}
function same(actual, expected, what) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function holds(condition, what) {
  if (!condition) throw new Error(what);
}
async function until(read, wanted, what, timeout = 6000) {
  const started = Date.now();
  let last;
  for (;;) {
    last = await read();
    if (wanted(last)) return last;
    if (Date.now() - started > timeout) throw new Error(`${what}: still ${JSON.stringify(last)} after ${timeout} ms`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// ---- the browser ------------------------------------------------------------

async function open(extensionDir) {
  const profile = mkdtempSync(join(SCRATCH, 'emr-helper-profile-'));
  const context = await chromium.launchPersistentContext(profile, {
    ...(process.env.EMR_HELPER_CHROMIUM ? { executablePath: process.env.EMR_HELPER_CHROMIUM } : { channel: 'chromium' }),
    headless: true,
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
  const extensionId = new URL(worker.url()).host;
  const requests = [];
  context.on('request', (request) => requests.push(request.url()));

  // The helper's panel, opened as a tab. The same page and the same code as the side panel.
  const [panel] = context.pages();
  await panel.goto(`chrome-extension://${extensionId}/panel/panel.html`);
  const tabIds = () => panel.evaluate(async () => (await chrome.tabs.query({})).map((tab) => tab.id));
  /** Opens a page and says which of the browser's tabs it is. */
  async function tab(url) {
    const before = await tabIds();
    const page = await context.newPage();
    await page.goto(url);
    const [id] = (await tabIds()).filter((candidate) => !before.includes(candidate));
    return { page, id };
  }
  /** Presses one of the panel's own Insert buttons and returns what the panel then said. */
  async function press(key) {
    await panel.evaluate(() => {
      document.getElementById('status').textContent = '';
    });
    await panel.locator(`#choices button[data-key="${key}"]`).click();
    return until(() => panel.locator('#status').textContent(), (text) => Boolean(text), `the panel's answer to ${key}`);
  }
  const heldNow = () => panel.evaluate(async () => (await chrome.storage.session.get('heldNote')).heldNote ?? null);
  const menuThere = () =>
    panel.evaluate(() => new Promise((resolve) => chrome.contextMenus.update('gptdoc-emr-helper', {}, () => resolve(!chrome.runtime.lastError))));
  const close = async () => {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  };
  return { context, worker, extensionId, panel, requests, tab, press, heldNow, menuThere, close };
}

const send = (page, offer) => page.evaluate((what) => window.emrHelper.offerToEmrHelper(what), offer);

// ---- 1. as shipped ----------------------------------------------------------

async function asShipped({ gptdoc, emr }) {
  console.log('\n1. As shipped (extension/ exactly as it is)');
  const browser = await open(EXTENSION);
  const { panel } = browser;
  try {
    note(await panel.evaluate(() => navigator.userAgent));

    await check('the panel says no note is held before one is sent', async () => {
      holds(await panel.locator('#empty').isVisible(), 'the empty state is not showing');
      holds(!(await panel.locator('#held').isVisible()), 'a held note is showing');
    });

    const app = await browser.tab(`${gptdoc}/notes/check-note-1`);
    const chart = await browser.tab(`${emr}/chart`);

    await check('the helper answers a GPTDoc page that asks whether it is there', async () => {
      same(await app.page.evaluate(() => window.emrHelper.pingEmrHelper(3000)), MANIFEST.version, 'the version it gave');
      return `version ${MANIFEST.version}`;
    });
    await check('it gives no answer to a page that is not GPTDoc', async () => {
      same(await chart.page.evaluate(() => window.emrHelper.pingEmrHelper(800)), null, 'what the EMR page was told');
    });
    await check('it takes no note from a page that is not GPTDoc', async () => {
      same(await chart.page.evaluate((what) => window.emrHelper.offerToEmrHelper(what, 800), NOTE), false, 'whether the note was taken');
      same(await browser.heldNow(), null, 'what the helper holds');
    });

    await check('it takes a note from the GPTDoc page', async () => {
      same(await send(app.page, NOTE), true, 'whether the note was taken');
    });
    await check('the GPTDoc page hears only "I am here" and "taken", never the note', async () => {
      const fromHelper = await app.page.evaluate(() => window.overheard.filter((message) => message?.source === 'gptdoc-emr-helper'));
      same(fromHelper.map((message) => message.type), ['emr-helper/pong', 'emr-helper/ack'], 'the helper’s messages');
      holds(!JSON.stringify(fromHelper).includes('Fluids'), 'the note came back to the page');
    });

    await check('the open panel shows whose note arrived, and a button for each piece', async () => {
      await until(() => panel.locator('#held-title').textContent(), (text) => text === 'Note for Test Patient', 'the panel’s heading');
      same(await panel.locator('#choices button').allTextContents(), ['Insert whole note', 'Insert Assessment', 'Insert Plan'], 'the buttons');
      holds((await panel.locator('#held-meta').textContent()).startsWith('2026-08-25 · formatted for OSCAR Pro · held until '), 'the line under the heading');
    });
    await check('the panel shows none of what the note says', async () => {
      const shown = await panel.locator('body').innerText();
      holds(!shown.includes('Viral') && !shown.includes('Fluids'), 'the note’s text is on the panel');
    });

    await check('the note is held in memory only, with an alarm to forget it in fifteen minutes', async () => {
      const state = await panel.evaluate(async () => ({
        session: Object.keys(await chrome.storage.session.get(null)),
        disk: [...Object.keys(await chrome.storage.local.get(null)), ...Object.keys(await chrome.storage.sync.get(null))],
        alarm: await chrome.alarms.get('forget-held-note'),
        now: Date.now(),
      }));
      holds(state.session.includes('heldNote'), 'nothing is in session storage');
      same(state.disk, [], 'what was written to disk-backed storage');
      const minutes = (state.alarm.scheduledTime - state.now) / 60000;
      holds(minutes > 14.5 && minutes <= 15, `the alarm is ${minutes.toFixed(2)} minutes away`);
      return `alarm in ${minutes.toFixed(1)} min`;
    });
    await check('the right-click menu is there while a note is held', async () => {
      same(await browser.menuThere(), true, 'whether the menu exists');
    });

    await check('the helper has been given no site but GPTDoc’s own addresses', async () => {
      const granted = await panel.evaluate(() => chrome.permissions.getAll());
      const gptdocOnly = (granted.origins ?? []).every((origin) => GPTDOC_PATTERNS.includes(origin));
      holds(gptdocOnly, `it holds ${JSON.stringify(granted.origins)}`);
      same([...granted.permissions].sort(), [...MANIFEST.permissions].sort(), 'its permissions');
      return `origins: ${JSON.stringify(granted.origins ?? [])}`;
    });

    await check('the browser stops it typing into the EMR page, which nobody has allowed yet', async () => {
      await chart.page.locator('#note').click();
      const outcome = await panel.evaluate(async ({ tabId, text }) => {
        const { insertIntoTab } = await import('../lib/insert.js');
        try {
          return `typed: ${await insertIntoTab(chrome, tabId, text)}`;
        } catch (error) {
          return `stopped: ${error.message}`;
        }
      }, { tabId: chart.id, text: PLAN });
      holds(outcome.startsWith('stopped: '), outcome);
      same(await chart.page.locator('#note').inputValue(), 'Seen today. Follow up in a week.', 'the EMR field');
      return outcome.slice('stopped: '.length);
    });
    await check('the panel’s Insert button says so, in words, and types nothing', async () => {
      await chart.page.bringToFront();
      same(await browser.press('section:1'), SAY.point, 'what the panel said');
      same(await chart.page.locator('#note').inputValue(), 'Seen today. Follow up in a week.', 'the EMR field');
      same((await browser.heldNow()).inserted, [], 'what it marked as typed');
    });
    await check('an unrelated web editor without permission gets the same refusal and no text', async () => {
      const editor = await browser.tab(`${emr}/frame`);
      await editor.page.bringToFront();
      await editor.page.locator('body').click();
      same(await browser.press('whole'), SAY.point, 'what the panel said');
      same((await editor.page.locator('body').innerText()).trim(), OTHER_SITE_TEXT, 'the unrelated editor');
      same((await browser.heldNow()).inserted, [], 'what it marked as typed');
    });
    await check('the helper refuses insertion into its own panel tab', async () => {
      await panel.bringToFront();
      // Chromium can expose the extension's own URL even without the tabs permission.
      const [active] = await panel.evaluate(() => chrome.tabs.query({ active: true, currentWindow: true }));
      same(active.id, await panel.evaluate(async () => (await chrome.tabs.getCurrent()).id), 'the active tab');
      if (active.url) same(active.url, panel.url(), 'the extension URL');
      same(await browser.press('whole'), active.url ? SAY.notWeb : SAY.point, 'what the panel said');
      same(await panel.locator('#allow').isVisible(), false, 'whether the panel offered site access');
      same((await browser.heldNow()).inserted, [], 'what it marked as typed');
    });

    await check('Clear forgets the note at once: storage, alarm, menu and panel', async () => {
      await panel.locator('#clear').click();
      await until(() => panel.locator('#status').textContent(), (text) => text === SAY.cleared, 'the panel’s answer');
      same(await browser.heldNow(), null, 'what the helper holds');
      same(await panel.evaluate(async () => (await chrome.alarms.get('forget-held-note')) ?? null), null, 'the alarm');
      await until(browser.menuThere, (there) => there === false, 'the right-click menu');
      holds(await panel.locator('#empty').isVisible(), 'the panel is not showing its empty state');
    });

    await check('signing out of GPTDoc empties the helper', async () => {
      same(await send(app.page, NOTE), true, 'whether the note was taken');
      holds((await browser.heldNow()) !== null, 'the helper holds nothing');
      await app.page.evaluate(() => window.emrHelper.clearEmrHelper());
      await until(browser.heldNow, (held) => held === null, 'what the helper holds');
      await until(browser.menuThere, (there) => there === false, 'the right-click menu');
    });

    await check('a note past its fifteen minutes is forgotten the next time anything looks', async () => {
      same(await send(app.page, NOTE), true, 'whether the note was taken');
      // Made old where it lies, as it would be if the browser had slept through the alarm.
      await panel.evaluate(async () => {
        const { heldNote } = await chrome.storage.session.get('heldNote');
        await chrome.storage.session.set({ heldNote: { ...heldNote, heldAt: Date.now() - 15 * 60000 } });
      });
      await until(browser.heldNow, (held) => held === null, 'what the helper holds');
      await until(() => panel.locator('#empty').isVisible(), (visible) => visible, 'the panel’s empty state');
    });

    await check('the alarm, when it rings, forgets the note', async () => {
      same(await send(app.page, NOTE), true, 'whether the note was taken');
      // The same alarm, brought forward so the check need not wait fifteen minutes.
      await panel.evaluate(() => chrome.alarms.create('forget-held-note', { when: Date.now() + 300 }));
      await until(browser.heldNow, (held) => held === null, 'what the helper holds', 60000);
      await until(browser.menuThere, (there) => there === false, 'the right-click menu');
    });

    await check('nothing was asked of any address but the two test pages', async () => {
      const web = browser.requests.filter((url) => /^https?:/i.test(url));
      const elsewhere = web.filter((url) => !url.startsWith(`${gptdoc}/`) && !url.startsWith(`${emr}/`) && !url.startsWith(OTHER_SITE));
      same(elsewhere, [], 'requests to anywhere else');
      return `${web.length} requests by pages, all to the test pages`;
    });
  } finally {
    await browser.close();
  }
}

// ---- 2. allowed on the test sites -------------------------------------------

async function allowed({ gptdoc, emr }) {
  console.log('\n2. Allowed on the two test sites (a copy with "host_permissions" added, standing for the clinician’s Allow)');
  const copy = mkdtempSync(join(SCRATCH, 'emr-helper-allowed-'));
  cpSync(EXTENSION, copy, { recursive: true });
  writeFileSync(join(copy, 'manifest.json'), JSON.stringify({ ...MANIFEST, host_permissions: [`${emr}/*`, `${gptdoc}/*`] }, null, 2));

  const browser = await open(copy);
  const { panel } = browser;
  try {
    const app = await browser.tab(`${gptdoc}/notes/check-note-1`);
    const chart = await browser.tab(`${emr}/chart`);
    const { page } = chart;
    same(await send(app.page, NOTE), true, 'whether the note was taken');
    await until(() => panel.locator('#held-title').textContent(), (text) => text === 'Note for Test Patient', 'the panel’s heading');
    await page.bringToFront();
    const told = (field) => page.evaluate((id) => window.told.filter((event) => event.field === id), field);

    await check('Insert types a section at the caret of the text box that was clicked, and the page is told', async () => {
      await page.locator('#note').click();
      await page.evaluate(() => document.getElementById('note').setSelectionRange(12, 12));
      same(await browser.press('section:1'), SAY.inserted('Plan'), 'what the panel said');
      same(await page.locator('#note').inputValue(), `Seen today. ${PLAN}Follow up in a week.`, 'the EMR field');
      same((await told('note')).map((event) => `${event.type}:${event.inputType ?? ''}`), ['input:insertText', 'change:'], 'what the page was told');
    });
    await check('the panel marks that piece as typed, on the same button', async () => {
      const plan = panel.locator('#choices button[data-key="section:1"]');
      await until(() => plan.textContent(), (text) => text === '✓ Insert Plan again', 'the button');
      same(await plan.getAttribute('data-inserted'), 'true', 'its mark');
      same((await browser.heldNow()).inserted, ['section:1'], 'what the helper recorded');
    });

    await check('the whole note goes into a one-line field with its lines run together', async () => {
      await page.locator('#line').click();
      same(await browser.press('whole'), SAY.inserted('whole note'), 'what the panel said');
      same(await page.locator('#line').inputValue(), NOTE.whole.replace(/\s*\n+\s*/g, ' '), 'the EMR field');
    });

    await check('Insert types the whole note at the caret of a rich-text editor', async () => {
      await page.locator('#editor p').click();
      await page.evaluate(() => {
        const text = document.querySelector('#editor p').firstChild;
        getSelection().collapse(text, text.length);
      });
      same(await browser.press('whole'), SAY.inserted('whole note'), 'what the panel said');
      const shown = await page.locator('#editor').innerText();
      holds(shown.startsWith('Seen today.Encounter note — 2026-08-25'), `the editor starts ${JSON.stringify(shown.slice(0, 60))}`);
      for (const line of NOTE.whole.split('\n').filter(Boolean)) holds(shown.includes(line), `the editor is missing ${JSON.stringify(line)}`);
      holds(shown.split('\n').length >= 6, `the note’s lines ran together: ${JSON.stringify(shown)}`);
      const events = await told('editor');
      holds(events.length > 0, 'the page was told nothing');
      return events.every((event) => event.trusted) ? 'typed by the browser’s own insertText' : 'typed by hand (the fallback)';
    });

    await check('with two editors in two frames, only the one that was clicked is typed into', async () => {
      await page.frameLocator('#frame-a').locator('body').click();
      await page.frameLocator('#frame-b').locator('body').click();
      same(await browser.press('section:0'), SAY.inserted('Assessment'), 'what the panel said');
      holds((await page.frameLocator('#frame-b').locator('body').innerText()).includes(ASSESSMENT), 'the clicked editor was not typed into');
      same((await page.frameLocator('#frame-a').locator('body').innerText()).trim(), 'First editor.', 'the other editor');
    });

    await check('it follows the caret into a closed component, as only an extension may', async () => {
      await page.locator('#component').click();
      same(await browser.press('section:1'), SAY.inserted('Plan'), 'what the panel said');
      same(await page.evaluate(() => document.getElementById('component').peek()), PLAN, 'the component’s field');
    });

    await check('it will not type into a password box', async () => {
      await page.locator('#password').click();
      same(await browser.press('section:1'), SAY.refused, 'what the panel said');
      same(await page.locator('#password').inputValue(), '', 'the password box');
    });
    await check('it will not type into a read-only field', async () => {
      await page.locator('#signed').click();
      same(await browser.press('section:1'), SAY.refused, 'what the panel said');
      same(await page.locator('#signed').inputValue(), 'Signed 2026-08-25.', 'the read-only field');
    });
    await check('it types nothing into a field too short for the text', async () => {
      await page.locator('#reason').click();
      same(await browser.press('section:1'), SAY['too-long'], 'what the panel said');
      same(await page.locator('#reason').inputValue(), 'Reason: ', 'the short field');
    });
    await check('it types nothing when no field was clicked', async () => {
      await page.locator('#banner').click();
      same(await browser.press('section:1'), SAY['no-field'], 'what the panel said');
    });
    await check('it says so when the field is in a frame from another site, and types nothing there', async () => {
      await page.frameLocator('#frame-other').locator('body').click();
      same(await browser.press('section:1'), SAY.frame, 'what the panel said');
      same((await page.frameLocator('#frame-other').locator('body').innerText()).trim(), OTHER_SITE_TEXT, 'the other site’s editor');
    });

    await check('it will not type into GPTDoc itself, though here the browser would let it', async () => {
      await app.page.bringToFront();
      await app.page.locator('#draft').click();
      same(await browser.press('whole'), SAY.gptdoc, 'what the panel said');
      same(await app.page.locator('#draft').inputValue(), 'A note still being written.', 'the field on the GPTDoc page');
      await page.bringToFront();
    });

    // The right-click menu itself cannot be pressed from here. Where the browser
    // lets a script hand the helper the event a press would have sent, do that.
    const canHand = await browser.worker.evaluate(() => typeof chrome.contextMenus.onClicked.dispatch === 'function');
    if (!canHand) {
      note('right-click handler not driven: this browser gives a script no way to hand it the event');
    } else {
      await check('the right-click handler types the whole note into the field that was right-clicked', async () => {
        await page.locator('#menu-note').click();
        const before = await browser.heldNow();
        await browser.worker.evaluate(({ info, tabId }) => chrome.contextMenus.onClicked.dispatch(info, { id: tabId }), {
          info: { menuItemId: `gptdoc-emr-helper/${before.holdId}/whole`, pageUrl: `${emr}/chart`, frameId: 0, editable: true },
          tabId: chart.id,
        });
        await until(() => page.locator('#menu-note').inputValue(), (value) => value === NOTE.whole, 'the EMR field');
        await until(browser.heldNow, (held) => held.inserted.includes('whole'), 'what the helper recorded');
      });
      await check('the right-click handler types nothing into GPTDoc itself', async () => {
        await app.page.locator('#draft').click();
        const before = await browser.heldNow();
        await browser.worker.evaluate(({ info, tabId }) => chrome.contextMenus.onClicked.dispatch(info, { id: tabId }), {
          info: { menuItemId: `gptdoc-emr-helper/${before.holdId}/whole`, pageUrl: `${gptdoc}/notes/check-note-1`, frameId: 0, editable: true },
          tabId: app.id,
        });
        await new Promise((resolve) => setTimeout(resolve, 500));
        same(await app.page.locator('#draft').inputValue(), 'A note still being written.', 'the field on the GPTDoc page');
      });
      await check('a menu line left over from an earlier note types nothing', async () => {
        await page.locator('#menu-note').click();
        await browser.worker.evaluate(({ info, tabId }) => chrome.contextMenus.onClicked.dispatch(info, { id: tabId }), {
          info: { menuItemId: 'gptdoc-emr-helper/an-earlier-hold/whole', pageUrl: `${emr}/chart`, frameId: 0, editable: true },
          tabId: chart.id,
        });
        await new Promise((resolve) => setTimeout(resolve, 500));
        same(await page.locator('#menu-note').inputValue(), NOTE.whole, 'the EMR field');
      });
    }

    // Pressing Insert in the side panel takes the focus away from the EMR page.
    // A headless page is told it always has the focus, so that is switched off
    // here and another tab brought forward: the nearest this can get to it.
    const devtools = await browser.context.newCDPSession(page);
    await devtools.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    const typeUnfocused = (text) =>
      panel.evaluate(async ({ tabId, what }) => {
        const { insertIntoTab } = await import('../lib/insert.js');
        return insertIntoTab(chrome, tabId, what);
      }, { tabId: chart.id, what: text });
    const focusState = () => page.evaluate(() => ({ focused: document.hasFocus(), field: document.activeElement?.id ?? null }));

    await check('it still types at the caret of a text box after the page has lost the focus', async () => {
      await page.bringToFront();
      await page.locator('#note').fill('Before. After.');
      await page.locator('#note').click();
      await page.evaluate(() => document.getElementById('note').setSelectionRange(8, 8));
      await panel.bringToFront();
      const state = await until(focusState, (now) => now.focused === false, 'the EMR page keeping the focus');
      same(state.field, 'note', 'the field the page still counts as the one clicked');
      same(await typeUnfocused(PLAN), 'inserted', 'what the page answered');
      same(await page.locator('#note').inputValue(), `Before. ${PLAN}After.`, 'the EMR field');
    });
    await check('it still types at the caret of a rich-text editor after the page has lost the focus', async () => {
      await page.bringToFront();
      await page.evaluate(() => {
        document.getElementById('editor').innerHTML = '<p>Before. After.</p>';
        window.told.length = 0;
      });
      await page.locator('#editor p').click();
      await page.evaluate(() => getSelection().collapse(document.querySelector('#editor p').firstChild, 8));
      await panel.bringToFront();
      await until(focusState, (now) => now.focused === false, 'the EMR page keeping the focus');
      same(await typeUnfocused(PLAN), 'inserted', 'what the page answered');
      same((await page.locator('#editor').innerText()).trim(), `Before. ${PLAN}After.`, 'the editor');
      const events = await page.evaluate(() => window.told.filter((event) => event.field === 'editor'));
      holds(events.length > 0, 'the page was told nothing');
      return events.every((event) => event.trusted) ? 'typed by the browser’s own insertText' : 'typed by hand (the fallback)';
    });
    await devtools.send('Emulation.setFocusEmulationEnabled', { enabled: true });

    await check('nothing was asked of any address but the two test pages', async () => {
      const web = browser.requests.filter((url) => /^https?:/i.test(url));
      const elsewhere = web.filter((url) => !url.startsWith(`${gptdoc}/`) && !url.startsWith(`${emr}/`) && !url.startsWith(OTHER_SITE));
      same(elsewhere, [], 'requests to anywhere else');
      return `${web.length} requests by pages, all to the test pages`;
    });
  } finally {
    await browser.close();
    rmSync(copy, { recursive: true, force: true });
  }
}

// ---- run --------------------------------------------------------------------

const GPTDOC_PATTERNS = GPTDOC_ORIGINS.map((origin) => `${origin}/*`);
let OTHER_SITE = '';

async function main() {
  // GPTDoc's stand-in has to be on one of the addresses the helper listens on.
  let gptdocServer = null;
  for (const port of [5173, 8081]) {
    try {
      gptdocServer = await serve(port, { '/notes/check-note-1': { body: GPTDOC_PAGE }, '/emrHelper.js': { body: APP_SIDE, type: 'text/javascript' } });
      break;
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
    }
  }
  if (!gptdocServer) {
    console.error('Ports 5173 and 8081 are both in use. The helper listens only on GPTDoc’s addresses, so one of them has to be free.');
    process.exit(2);
  }
  const gptdoc = `http://localhost:${gptdocServer.port}`;
  holds(GPTDOC_ORIGINS.includes(gptdoc), `${gptdoc} is not an address the helper listens on`);

  // The EMR's stand-in is on any other port. The same server under its other
  // name is, to a browser, another site: that is the frame the helper cannot reach.
  const pages = { '/emrHelper.js': { body: APP_SIDE, type: 'text/javascript' }, '/frame': { body: OTHER_SITE_FRAME } };
  const emrServer = await serve(0, pages);
  const emr = `http://127.0.0.1:${emrServer.port}`;
  OTHER_SITE = `http://localhost:${emrServer.port}`;
  pages['/chart'] = { body: emrPage(OTHER_SITE) };
  holds(!GPTDOC_ORIGINS.includes(emr), `${emr} is one of GPTDoc’s addresses`);

  console.log(`GPTDoc stand-in at ${gptdoc}, EMR stand-in at ${emr}`);
  try {
    await asShipped({ gptdoc, emr });
    await allowed({ gptdoc, emr });
  } finally {
    await gptdocServer.close();
    await emrServer.close();
  }

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
  if (failed.length > 0) {
    console.log(`Failed:\n${failed.map((result) => `  - ${result.name}`).join('\n')}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
