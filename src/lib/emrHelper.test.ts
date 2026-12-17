// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { clearEmrHelper, offerToEmrHelper, pingEmrHelper, type EmrHelperOffer } from './emrHelper';

/**
 * The app's half of the conversation with the EMR helper.
 *
 * What these protect is who the app believes. A GPTDoc page hears every
 * message posted to its window, from any frame and any site that holds a
 * reference to it, and "the helper took the note" turns into a line on the
 * handoff ledger. So an answer counts only when it came from this window, at
 * this origin, in the helper's name, to the question that was asked.
 *
 * The helper's answers are built here by hand, the way the browser builds
 * them. emrHelperExtension.test.ts joins the two real halves together.
 */

interface Posted {
  source?: string;
  version?: number;
  type?: string;
  id?: string;
  payload?: unknown;
}

const offer: EmrHelperOffer = {
  noteId: 'note-1',
  patientLabel: 'Jane Doe',
  encounterDate: '2026-08-25',
  profileLabel: 'OSCAR Pro',
  whole: 'Plan:\nFluids.',
  sections: [],
};

let posted: Array<{ message: Posted; targetOrigin: unknown }> = [];

beforeEach(() => {
  posted = [];
  vi.spyOn(window, 'postMessage').mockImplementation(((message: Posted, targetOrigin: unknown) => {
    posted.push({ message, targetOrigin });
  }) as typeof window.postMessage);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** A message arriving at the page. By default from this window at this origin, as the helper's script posts. */
function arrive(data: unknown, from: { origin?: string; source?: MessageEventSource | null } = {}) {
  window.dispatchEvent(
    new MessageEvent('message', {
      data,
      origin: from.origin ?? window.location.origin,
      source: from.source === undefined ? window : from.source,
    }),
  );
}

const lastId = () => posted[posted.length - 1]!.message.id!;
const pong = (id: string, extra: Record<string, unknown> = {}) => ({
  source: 'gptdoc-emr-helper',
  version: 1,
  type: 'emr-helper/pong',
  id,
  helperVersion: '0.1.0',
  ...extra,
});
const ack = (id: string, ok: boolean) => ({ source: 'gptdoc-emr-helper', version: 1, type: 'emr-helper/ack', id, ok });

describe('asking whether the EMR helper is installed', () => {
  it('finds no helper when nothing answers', async () => {
    expect(await pingEmrHelper(20)).toBeNull();
  });

  it('removes the listener and timeout immediately when the card cancels its ping', async () => {
    const controller = new AbortController();
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const timer = vi.spyOn(window, 'setTimeout');
    const cleared = vi.spyOn(window, 'clearTimeout');
    const pending = pingEmrHelper(500, controller.signal);
    const listener = added.mock.calls.find(([type]) => type === 'message')?.[1];
    expect(listener).toBeTypeOf('function');
    expect(timer).toHaveBeenCalledOnce();
    controller.abort();
    expect(removed).toHaveBeenCalledWith('message', listener);
    expect(cleared).toHaveBeenCalledWith(timer.mock.results[0].value);
    arrive(pong(lastId()));
    expect(await pending).toBeNull();
  });

  it('asks this page only, never every window', async () => {
    const asked = pingEmrHelper(20);
    expect(posted).toHaveLength(1);
    expect(posted[0]!.targetOrigin).toBe(window.location.origin);
    expect(posted[0]!.message).toMatchObject({ source: 'gptdoc-app', version: 1, type: 'emr-helper/ping' });
    expect(typeof posted[0]!.message.id).toBe('string');
    await asked;
  });

  it("gives the helper's version once it answers", async () => {
    const asked = pingEmrHelper(1000);
    arrive(pong(lastId()));
    expect(await asked).toBe('0.1.0');
  });

  it('still counts a helper that answered without a version', async () => {
    const asked = pingEmrHelper(1000);
    arrive({ source: 'gptdoc-emr-helper', version: 1, type: 'emr-helper/pong', id: lastId() });
    expect(await asked).toBe('unknown');
  });

  it('does not take an answer from a frame, another site, or anything not speaking as the helper', async () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const asked = pingEmrHelper(60);
    const id = lastId();

    arrive(pong(id), { source: frame.contentWindow });
    arrive(pong(id), { source: null });
    arrive(pong(id), { origin: 'https://elsewhere.example' });
    arrive(pong('some-other-question'));
    arrive(pong(id, { source: 'gptdoc-app' }));
    arrive(pong(id, { version: 2 }));
    arrive(pong(id, { type: 'emr-helper/ack' }));
    arrive('emr-helper/pong');
    arrive(null);

    expect(await asked).toBeNull();
    frame.remove();
  });

  it('stops listening once it has its answer, or has given up', async () => {
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const answered = pingEmrHelper(1000);
    arrive(pong(lastId()));
    await answered;
    await pingEmrHelper(10);

    const listening = added.mock.calls.filter(([type]) => type === 'message').map(([, listener]) => listener);
    const stopped = removed.mock.calls.filter(([type]) => type === 'message').map(([, listener]) => listener);
    expect(listening).toHaveLength(2);
    expect(stopped).toEqual(listening);
  });
});

describe('sending a note to the EMR helper', () => {
  it('sends the note as given and reports it taken on the helper’s word', async () => {
    const sent = offerToEmrHelper(offer, 1000);
    expect(posted[0]!.targetOrigin).toBe(window.location.origin);
    expect(posted[0]!.message).toMatchObject({ source: 'gptdoc-app', version: 1, type: 'emr-helper/offer', payload: offer });
    arrive(ack(lastId(), true));
    expect(await sent).toBe(true);
  });

  it('reports it not taken when the helper refuses', async () => {
    const sent = offerToEmrHelper(offer, 1000);
    arrive(ack(lastId(), false));
    expect(await sent).toBe(false);
  });

  it('reports it not taken when the helper never answers', async () => {
    expect(await offerToEmrHelper(offer, 20)).toBe(false);
  });

  it('does not let an "I am here" or an answer to another question pass for "taken"', async () => {
    const sent = offerToEmrHelper(offer, 60);
    const id = lastId();
    arrive(pong(id));
    arrive(ack('another-send', true));
    arrive(ack(id, true), { origin: 'https://elsewhere.example' });
    expect(await sent).toBe(false);
  });

  it('counts only a plain yes as taken', async () => {
    const sent = offerToEmrHelper(offer, 1000);
    arrive({ source: 'gptdoc-emr-helper', version: 1, type: 'emr-helper/ack', id: lastId(), ok: 'yes' });
    expect(await sent).toBe(false);
  });
});

describe('telling the EMR helper to forget', () => {
  it('posts the request to this page and waits for nothing', () => {
    clearEmrHelper();
    expect(posted).toHaveLength(1);
    expect(posted[0]!.targetOrigin).toBe(window.location.origin);
    expect(posted[0]!.message).toMatchObject({ source: 'gptdoc-app', version: 1, type: 'emr-helper/clear' });
    expect(posted[0]!.message.payload).toBeUndefined();
  });

  it('never gets in the way of a sign-out', () => {
    vi.mocked(window.postMessage).mockImplementation(() => {
      throw new Error('no window to post to');
    });
    expect(() => clearEmrHelper()).not.toThrow();
  });
});
