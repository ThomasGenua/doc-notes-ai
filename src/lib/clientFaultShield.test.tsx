// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazy, Suspense } from 'react';
import { render, screen } from '@testing-library/react';
import { isChunkLoadFailure, reloadForCurrentBuild } from './clientFaultShield';
import { ErrorBoundary } from '@/components/ErrorBoundary';

const CHUNK = new TypeError('Failed to fetch dynamically imported module: http://localhost/assets/Sidebar-abc.js');

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.useRealTimers());

describe('a chunk that could not be fetched', () => {
  it('is told apart from other errors', () => {
    expect(isChunkLoadFailure(CHUNK)).toBe(true);
    expect(isChunkLoadFailure(new Error('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadFailure('ChunkLoadError: Loading chunk 7 failed.')).toBe(true);
    expect(isChunkLoadFailure(new TypeError("Cannot read properties of undefined (reading 'name')"))).toBe(false);
    expect(isChunkLoadFailure(undefined)).toBe(false);
  });

  it('reloads the page once a minute at most', () => {
    vi.useFakeTimers({ now: new Date('2026-10-27T12:00:00Z') });
    const reload = vi.fn();
    expect(reloadForCurrentBuild(reload)).toBe(true);
    // Straight after a reload, another one would only loop.
    vi.setSystemTime(new Date('2026-10-27T12:00:30Z'));
    expect(reloadForCurrentBuild(reload)).toBe(false);
    vi.setSystemTime(new Date('2026-10-27T12:01:01Z'));
    expect(reloadForCurrentBuild(reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does not reload when it cannot remember having reloaded', () => {
    const reload = vi.fn();
    const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(reloadForCurrentBuild(reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    blocked.mockRestore();
  });
});

describe('the error boundary', () => {
  it('reloads for a screen whose code could not be fetched, and only for that', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Missing = lazy(() => Promise.reject(CHUNK));
    const { unmount } = render(<ErrorBoundary><Suspense fallback={null}><Missing /></Suspense></ErrorBoundary>);
    await screen.findByText('Server is busy');
    // The reload itself is the browser's; what the boundary decides is recorded.
    expect(sessionStorage.getItem('gptdoc_busy_reload')).not.toBeNull();
    unmount();

    sessionStorage.clear();
    const Broken = () => { throw new TypeError('Cannot read properties of undefined'); };
    render(<ErrorBoundary><Broken /></ErrorBoundary>);
    await screen.findByText('Server is busy');
    expect(sessionStorage.getItem('gptdoc_busy_reload')).toBeNull();
  });
});
