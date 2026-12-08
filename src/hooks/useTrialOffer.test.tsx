// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { resetTrialOfferForTests, usePublicOffer, useTrialOffer } from './useTrialOffer';

afterEach(() => { cleanup(); resetTrialOfferForTests(); vi.unstubAllGlobals(); });

it('shares one anonymous request and accepts free-note data from an older API without inventing prices', async () => {
  const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ trialNoteLimit: 0 }) }));
  vi.stubGlobal('fetch', fetch);
  const publicOffer = renderHook(usePublicOffer);
  const trial = renderHook(useTrialOffer);
  await waitFor(() => expect(trial.result.current).toBe(0));
  expect(publicOffer.result.current).toEqual({ trialNoteLimit: 0, prices: {} });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/billing\/offer$/), expect.objectContaining({ credentials: 'omit' }));
});

it('keeps the page usable when a browser cannot start a request', async () => {
  const fetch = vi.fn(() => { throw Error('offline'); });
  vi.stubGlobal('fetch', fetch);
  const hook = renderHook(usePublicOffer);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(hook.result.current).toEqual({ trialNoteLimit: null, prices: {} });
});
