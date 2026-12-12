// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { HomepageVisit } from './HomepageVisit';

afterEach(() => {
  cleanup();
  history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
});

it.each(['/app', '/auth', '/?token=example', '/#chart'])('never offers analytics at %s', path => {
  history.replaceState({}, '', path);
  render(<HomepageVisit french={false} />);
  expect(screen.queryByRole('button')).toBeNull();
});

it('requires an explicit action and sends no credentials or URL for a single visit', async () => {
  const send = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', send);
  render(<HomepageVisit french={false} />);
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button'));
  await screen.findByText('Visit sent.');
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(expect.stringMatching(/\/public\/homepage-visit$/), expect.objectContaining({
    referrerPolicy: 'no-referrer', credentials: 'omit', body: '{"consent":true}',
  }));
  expect(screen.queryByRole('button')).toBeNull();
});
