// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('@/lib/api/client', () => ({ API_URL: 'https://api.example.invalid' }));
import { DeploymentUpdateNotice } from './DeploymentUpdateNotice';
import { registerReloadBlocker } from '@/lib/updateSafety';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('warns about a valid mismatch without navigation, credentials or an automatic reload', async () => {
  vi.stubGlobal('__GPTDOC_BUILD__', { revision: 'a'.repeat(40) });
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ schemaVersion: 1, revision: 'b'.repeat(40) })));
  vi.stubGlobal('fetch', fetcher);
  render(<DeploymentUpdateNotice />);
  await screen.findByText(/This tab and the API are running different builds/);
  expect(fetcher).toHaveBeenCalledWith('https://api.example.invalid/version', expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error' }));
  let release!: () => void;
  act(() => { release = registerReloadBlocker(() => true); });
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
  act(release); expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false);
  fireEvent.focus(window); expect(fetcher).toHaveBeenCalledTimes(1);
});
it('does not label an old or unavailable API as a mismatched deployment', async () => {
  vi.stubGlobal('__GPTDOC_BUILD__', { revision: 'a'.repeat(40) });
  const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 404 })); vi.stubGlobal('fetch', fetcher);
  render(<DeploymentUpdateNotice />);
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  expect(screen.queryByRole('status')).toBeNull();
});
