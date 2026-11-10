// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as panel from '../../extension/panel/panel.js';
import * as heldNote from '../../extension/lib/held-note.js';
import type { EmrHelperOffer } from './emrHelper';
import { createFakeChrome, type FakeChrome, type FakeTab } from './emrHelperFakeChrome';

/**
 * The EMR helper's side panel: what a clinician reads and presses.
 *
 * The panel is where the two mistakes this helper could make would be made:
 * typing one patient's note under another patient's name, and typing somewhere
 * the clinician did not choose. So these tests are mostly about what it
 * refuses, and about every refusal saying in words that nothing was typed.
 *
 * It runs against the panel's own page (panel.html) and a stand-in for the
 * browser. What the browser itself decides, such as its own "allow this site?"
 * question, is answered here by the test.
 */

interface HeldNote extends EmrHelperOffer {
  heldAt: number;
  holdId: string;
  inserted: string[];
}

const startPanel = panel.startPanel as (api: unknown, doc: Document) => Promise<void>;
const SAY = panel.SAY as Record<
  'no-field' | 'refused' | 'too-long' | 'frame' | 'noTab' | 'notWeb' | 'gptdoc' | 'point' | 'cannot' | 'declined' | 'gone' | 'changed' | 'cleared',
  string
> & { inserted(label: string): string; blocked(origin: string): string; kept(origin: string): string };
const { STORAGE_KEY, POINTED_KEY, EXPIRY_ALARM } = heldNote as Record<string, string>;
const createHeldNoteStore = heldNote.createHeldNoteStore as (api: unknown) => {
  hold(note: EmrHelperOffer): Promise<void>;
  clear(): Promise<void>;
};

const PANEL_BODY = /<body>([\s\S]*)<\/body>/
  .exec(readFileSync('extension/panel/panel.html', 'utf8'))![1]!
  // The page starts itself in the browser. Here each test starts it, with its own stand-in.
  .replace(/<script[\s\S]*?<\/script>/g, '');

const EMR = 'https://emr.example.com';
const emrTab: FakeTab = { id: 9, windowId: 1, url: `${EMR}/chart/1?demographic=7` };
const BLOCKED = new Error('Cannot access contents of the page. Extension manifest must request permission to access the respective host.');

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
const other = () =>
  note({ noteId: 'note-2', patientLabel: 'Omar Haddad', whole: 'Patient: Omar Haddad\n\nPlan:\nRest.', sections: [] });

/** The panel open beside a tab, holding a note unless told it holds none. */
async function openPanel({ holding = note(), tab = emrTab }: { holding?: EmrHelperOffer | null; tab?: FakeTab | null } = {}) {
  const fake = createFakeChrome();
  fake.chrome.tabs.query.mockResolvedValue(tab ? [tab] : []);
  const store = createHeldNoteStore(fake.chrome);
  if (holding) await store.hold(holding);
  document.body.innerHTML = PANEL_BODY;
  await startPanel(fake.chrome, document);
  return { fake, store };
}

const at = (id: string) => document.getElementById(id)!;
const status = () => at('status').textContent;
const choices = () => [...at('choices').querySelectorAll('button')];
const button = (name: string) => {
  const found = choices().find((candidate) => candidate.textContent === name);
  if (!found) throw new Error(`No button "${name}". There are: ${choices().map((candidate) => candidate.textContent).join(', ')}`);
  return found;
};
const held = (fake: FakeChrome) => fake.session.get(STORAGE_KEY) as HeldNote | undefined;
const typed = (fake: FakeChrome) =>
  fake.chrome.scripting.executeScript.mock.calls.map(([injection]) => injection as { target: unknown; args: string[] });
const asked = (fake: FakeChrome) => fake.chrome.permissions.request.mock.calls.map(([what]) => what);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('what the panel shows', () => {
  it('says so when no note is held, and how to send one', async () => {
    await openPanel({ holding: null });
    expect(at('empty').hidden).toBe(false);
    expect(at('held').hidden).toBe(true);
    expect(at('empty').textContent).toContain('No note is held.');
    expect(at('empty').textContent).toContain('Send to EMR helper');
    expect(choices()).toEqual([]);
  });

  it('shows whose note is held, which visit, and until when', async () => {
    await openPanel();
    expect(at('empty').hidden).toBe(true);
    expect(at('held').hidden).toBe(false);
    expect(at('held-title').textContent).toBe('Note for Jane Doe');
    expect(at('held-meta').textContent).toMatch(/^2026-08-25 · formatted for OSCAR Pro · held until \d/);
  });

  it('offers the whole note first, then each section', async () => {
    await openPanel();
    expect(choices().map((choice) => choice.textContent)).toEqual(['Insert whole note', 'Insert Assessment', 'Insert Plan']);
    expect(choices().every((choice) => choice.type === 'button')).toBe(true);
  });

  it('offers only the whole note when it came without sections, as a corrected note does', async () => {
    await openPanel({ holding: note({ sections: [] }) });
    expect(choices().map((choice) => choice.textContent)).toEqual(['Insert whole note']);
  });

  it('shows the names of the pieces and none of what the note says', async () => {
    await openPanel();
    expect(document.body.textContent).not.toContain('Viral URI');
    expect(document.body.textContent).not.toContain('Fluids');
  });

  it('states what it does with the note, whether or not one is held', async () => {
    await openPanel({ holding: null });
    expect(document.body.textContent).toMatch(/sends nothing anywhere else, and forgets the note\s+after 15 minutes/);
  });

  it('shows a name or a heading as text, whatever is in it', async () => {
    const markup = '<img src=x onerror=alert(1)>';
    await openPanel({ holding: note({ patientLabel: markup, sections: [{ heading: markup, text: 'Fluids.' }] }) });

    expect(at('held-title').textContent).toBe(`Note for ${markup}`);
    expect(button(`Insert ${markup}`)).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });

  it('changes to the new note when another one arrives', async () => {
    const { store } = await openPanel();
    await store.hold(other());

    expect(at('held-title').textContent).toBe('Note for Omar Haddad');
    expect(choices().map((choice) => choice.textContent)).toEqual(['Insert whole note']);
  });

  it('empties itself when the note is forgotten from somewhere else, such as signing out of GPTDoc', async () => {
    const { store } = await openPanel();
    await store.clear();

    expect(at('empty').hidden).toBe(false);
    expect(at('held').hidden).toBe(true);
    expect(choices()).toEqual([]);
  });

  it('empties itself when the fifteen minutes are up, without waiting to be pressed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 7, 25, 14, 0));
    const { fake } = await openPanel();
    expect(at('held').hidden).toBe(false);

    await vi.advanceTimersByTimeAsync(15 * 60_000 + 1000);
    expect(at('held').hidden).toBe(true);
    expect(at('empty').hidden).toBe(false);
    expect(fake.session.has(STORAGE_KEY)).toBe(false);
  });

  it('starts itself in the browser, where `chrome` is simply there', async () => {
    const fake = createFakeChrome();
    await createHeldNoteStore(fake.chrome).hold(note());
    document.body.innerHTML = PANEL_BODY;
    vi.stubGlobal('chrome', fake.chrome);
    vi.resetModules();
    await import('../../extension/panel/boot.js');

    await vi.waitFor(() => expect(at('held-title').textContent).toBe('Note for Jane Doe'));
  });
});

describe('pressing Insert', () => {
  it('types that piece into the tab showing beside the panel, and says so', async () => {
    const { fake } = await openPanel();
    button('Insert Plan').click();

    await vi.waitFor(() => expect(status()).toBe('Typed in: Plan.'));
    expect(fake.chrome.tabs.query).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(typed(fake)).toEqual([{ target: { tabId: 9, frameIds: [0] }, func: expect.any(Function), args: ['Fluids.'] }]);
  });

  it('types the whole note from the first button', async () => {
    const { fake } = await openPanel();
    button('Insert whole note').click();

    await vi.waitFor(() => expect(status()).toBe('Typed in: whole note.'));
    expect(typed(fake)[0]!.args).toEqual([note().whole]);
  });

  it('marks the piece as typed, on the same button, so the keyboard stays where it was', async () => {
    const { fake } = await openPanel();
    const plan = button('Insert Plan');
    plan.focus();
    plan.click();

    await vi.waitFor(() => expect(plan.textContent).toBe('✓ Insert Plan again'));
    expect(plan.dataset.inserted).toBe('true');
    expect(plan.isConnected).toBe(true);
    expect(document.activeElement).toBe(plan);
    expect(button('Insert Assessment').dataset.inserted).toBe('false');
    expect(held(fake)!.inserted).toEqual(['section:1']);
  });

  it('can type the same piece again, and counts it once', async () => {
    const { fake } = await openPanel();
    button('Insert Plan').click();
    await vi.waitFor(() => expect(button('✓ Insert Plan again')).toBeTruthy());
    button('✓ Insert Plan again').click();

    await vi.waitFor(() => expect(typed(fake)).toHaveLength(2));
    await vi.waitFor(() => expect(status()).toBe('Typed in: Plan.'));
    expect(held(fake)!.inserted).toEqual(['section:1']);
  });

  it.each(['no-field', 'refused', 'too-long', 'frame'] as const)(
    'says in words that nothing was typed when the page answers "%s", and marks nothing',
    async (outcome) => {
      const { fake } = await openPanel();
      fake.chrome.scripting.executeScript.mockResolvedValue([{ result: outcome }]);
      button('Insert Plan').click();

      await vi.waitFor(() => expect(status()).toBe(SAY[outcome]));
      expect(SAY[outcome]).toMatch(/^Nothing was typed\./);
      expect(held(fake)!.inserted).toEqual([]);
      expect(button('Insert Plan').dataset.inserted).toBe('false');
    },
  );

  it.each([undefined, null, 'kept', 'blocked', 'inserted!', 42, { ok: true }])(
    'treats an answer it does not know (%j) as nothing typed',
    async (answer) => {
      const { fake } = await openPanel();
      fake.chrome.scripting.executeScript.mockResolvedValue([{ result: answer }]);
      button('Insert Plan').click();

      await vi.waitFor(() => expect(status()).toBe(SAY['no-field']));
      expect(held(fake)!.inserted).toEqual([]);
    },
  );
});

describe('where the panel will not type', () => {
  it.each(['https://gptdoc.ai/notes/note-1', 'https://www.gptdoc.ai/', 'http://localhost:5173/notes/note-1'])(
    'will not type into GPTDoc itself (%s)',
    async (url) => {
      const { fake } = await openPanel({ tab: { id: 9, url } });
      button('Insert whole note').click();

      await vi.waitFor(() => expect(status()).toBe(SAY.gptdoc));
      expect(typed(fake)).toEqual([]);
    },
  );

  it.each(['chrome://extensions', 'chrome-extension://abcdef/panel/panel.html', 'about:blank', 'file:///C:/chart.html'])(
    'will not type into a tab that is not a web page (%s)',
    async (url) => {
      const { fake } = await openPanel({ tab: { id: 9, url } });
      button('Insert whole note').click();

      await vi.waitFor(() => expect(status()).toBe(SAY.notWeb));
      expect(typed(fake)).toEqual([]);
    },
  );

  it('asks for the EMR tab when there is no tab to type into', async () => {
    const { fake } = await openPanel({ tab: null });
    button('Insert whole note').click();

    await vi.waitFor(() => expect(status()).toBe(SAY.noTab));
    expect(typed(fake)).toEqual([]);
  });

  it('says the note is gone when it was forgotten while the panel stood open', async () => {
    const { fake } = await openPanel();
    // Forgotten without the panel hearing of it, as when the browser slept through the alarm.
    fake.session.delete(STORAGE_KEY);
    button('Insert Plan').click();

    await vi.waitFor(() => expect(status()).toBe(SAY.gone));
    expect(typed(fake)).toEqual([]);
    expect(at('empty').hidden).toBe(false);
    expect(choices()).toEqual([]);
  });

  it('will not type a note under the name of the one it was showing', async () => {
    const { fake } = await openPanel();
    expect(at('held-title').textContent).toBe('Note for Jane Doe');
    // Another note arrives in the instant before the press, before the panel has redrawn.
    fake.session.set(STORAGE_KEY, { ...other(), heldAt: Date.now(), holdId: 'hold-arrived-since', inserted: [] });
    button('Insert whole note').click();

    await vi.waitFor(() => expect(status()).toBe(SAY.changed));
    expect(SAY.changed).toMatch(/^Nothing was typed\./);
    expect(typed(fake)).toEqual([]);
    // And it now shows whose note it really holds.
    expect(at('held-title').textContent).toBe('Note for Omar Haddad');
  });

  it('types the text held now for a piece, not a copy kept from when the button was drawn', async () => {
    const { fake } = await openPanel();
    const now = held(fake)!;
    // Same hold, so the same buttons; only what the browser holds differs.
    fake.session.set(STORAGE_KEY, { ...now, sections: [now.sections[0], { heading: 'Plan', text: 'Fluids and rest.' }] });
    button('Insert Plan').click();

    await vi.waitFor(() => expect(typed(fake)).toHaveLength(1));
    expect(typed(fake)[0]!.args).toEqual(['Fluids and rest.']);
  });
});

describe('being allowed onto the EMR', () => {
  /** A tab the helper has not been let into: the browser shows it no address. */
  const unseenTab: FakeTab = { id: 9, windowId: 1 };

  it('asks for the toolbar button when it has not been let in and cannot tell what site this is', async () => {
    const { fake } = await openPanel({ tab: unseenTab });
    fake.chrome.scripting.executeScript.mockRejectedValue(BLOCKED);
    button('Insert Plan').click();

    await vi.waitFor(() => expect(status()).toBe(SAY.point));
    expect(at('allow').hidden).toBe(true);
    expect(asked(fake)).toEqual([]);
    expect(held(fake)!.inserted).toEqual([]);
  });

  it('will not ask to be allowed on a site the button was pressed on in some other tab', async () => {
    const { fake } = await openPanel({ tab: unseenTab });
    await fake.chrome.storage.session.set({ [POINTED_KEY]: { tabId: 4, origin: 'https://somewhere-else.example' } });
    fake.chrome.scripting.executeScript.mockRejectedValue(BLOCKED);
    button('Insert Plan').click();

    await vi.waitFor(() => expect(status()).toBe(SAY.point));
    expect(at('allow').hidden).toBe(true);
    expect(asked(fake)).toEqual([]);
  });

  it('offers to be allowed on the site the button was pressed on, and types once the clinician agrees', async () => {
    const { fake } = await openPanel({ tab: unseenTab });
    await fake.chrome.storage.session.set({ [POINTED_KEY]: { tabId: 9, origin: EMR } });
    fake.chrome.scripting.executeScript.mockRejectedValueOnce(BLOCKED);
    button('Insert Plan').click();

    await vi.waitFor(() => expect(status()).toBe(`The helper is not allowed on ${EMR} yet.`));
    expect(at('allow').hidden).toBe(false);
    expect(at('allow-button').textContent).toBe(`Allow the helper on ${EMR}`);
    expect(asked(fake)).toEqual([]);

    at('allow-button').click();
    // Asked inside the press itself, which is the only time the browser will put its own question.
    expect(asked(fake)).toEqual([{ origins: [`${EMR}/*`] }]);

    await vi.waitFor(() => expect(status()).toBe('Typed in: Plan.'));
    expect(typed(fake)).toHaveLength(2);
    expect(typed(fake)[1]!.args).toEqual(['Fluids.']);
    expect(at('allow').hidden).toBe(true);
    expect(held(fake)!.inserted).toEqual(['section:1']);
  });

  it('types nothing when the clinician says no', async () => {
    const { fake } = await openPanel({ tab: unseenTab });
    await fake.chrome.storage.session.set({ [POINTED_KEY]: { tabId: 9, origin: EMR } });
    fake.chrome.scripting.executeScript.mockRejectedValue(BLOCKED);
    fake.chrome.permissions.request.mockResolvedValue(false);
    button('Insert Plan').click();
    await vi.waitFor(() => expect(at('allow').hidden).toBe(false));
    at('allow-button').click();

    await vi.waitFor(() => expect(status()).toBe(SAY.declined));
    expect(typed(fake)).toHaveLength(1);
    expect(held(fake)!.inserted).toEqual([]);
    expect(at('allow').hidden).toBe(true);
  });

  it('types nothing when the browser will not put the question', async () => {
    const { fake } = await openPanel({ tab: unseenTab });
    await fake.chrome.storage.session.set({ [POINTED_KEY]: { tabId: 9, origin: EMR } });
    fake.chrome.scripting.executeScript.mockRejectedValue(BLOCKED);
    fake.chrome.permissions.request.mockRejectedValue(new Error('This function must be called during a user gesture'));
    button('Insert Plan').click();
    await vi.waitFor(() => expect(at('allow').hidden).toBe(false));
    at('allow-button').click();

    await vi.waitFor(() => expect(status()).toBe(SAY.declined));
    expect(typed(fake)).toHaveLength(1);
  });

  it('says so when the browser bars every extension from the page, allowed or not', async () => {
    const { fake } = await openPanel();
    fake.granted.add(`${EMR}/*`);
    fake.chrome.scripting.executeScript.mockRejectedValue(new Error('The extensions gallery cannot be scripted.'));
    button('Insert Plan').click();

    await vi.waitFor(() => expect(status()).toBe(SAY.cannot));
    expect(SAY.cannot).toMatch(/^Nothing was typed\./);
    expect(at('allow').hidden).toBe(true);
    expect(asked(fake)).toEqual([]);
  });

  it('after typing on a one-off pass, offers to be allowed on that one site for good', async () => {
    const { fake } = await openPanel();
    button('Insert Plan').click();

    await vi.waitFor(() => expect(at('allow').hidden).toBe(false));
    expect(status()).toBe('Typed in: Plan.');
    expect(at('allow-button').textContent).toBe(`Always allow the helper on ${EMR}`);

    at('allow-button').click();
    expect(asked(fake)).toEqual([{ origins: [`${EMR}/*`] }]);
    await vi.waitFor(() => expect(status()).toBe(SAY.kept(EMR)));
    // Allowing it types nothing more: the piece was typed once already.
    expect(typed(fake)).toHaveLength(1);
  });

  it('does not offer again on a site where it is already allowed', async () => {
    const { fake } = await openPanel();
    fake.granted.add(`${EMR}/*`);
    button('Insert Plan').click();

    await vi.waitFor(() => expect(status()).toBe('Typed in: Plan.'));
    await vi.waitFor(() => expect(held(fake)!.inserted).toEqual(['section:1']));
    expect(at('allow').hidden).toBe(true);
  });

  it('takes the offer away when the clinician presses something else instead', async () => {
    const { fake } = await openPanel();
    button('Insert Plan').click();
    await vi.waitFor(() => expect(at('allow').hidden).toBe(false));

    fake.chrome.scripting.executeScript.mockResolvedValue([{ result: 'no-field' }]);
    button('Insert Assessment').click();
    await vi.waitFor(() => expect(status()).toBe(SAY['no-field']));
    expect(at('allow').hidden).toBe(true);
    at('allow-button').click();
    expect(asked(fake)).toEqual([]);
  });
});

describe('pressing Clear', () => {
  it('forgets the note at once and says the helper holds nothing', async () => {
    const { fake } = await openPanel();
    at('clear').click();

    await vi.waitFor(() => expect(status()).toBe(SAY.cleared));
    expect(fake.session.has(STORAGE_KEY)).toBe(false);
    expect(fake.alarms.has(EXPIRY_ALARM)).toBe(false);
    expect(at('empty').hidden).toBe(false);
    expect(at('held').hidden).toBe(true);
    expect(choices()).toEqual([]);
  });
});
