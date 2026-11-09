// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazy, Suspense } from 'react';
import { render, screen } from '@testing-library/react';
import { isChunkLoadFailure, installClientFaultShield } from './clientFaultShield';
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

  it('handles script failures without attempting reload or requiring session storage', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const storage = vi.spyOn(Storage.prototype, 'setItem');
    installClientFaultShield();
    const event = new ErrorEvent('error', { error: CHUNK, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(storage).not.toHaveBeenCalled(); storage.mockRestore();
  });
});

describe('the error boundary', () => {
  it('shows an explicit recovery choice without reloading for a failed import or render', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Missing = lazy(() => Promise.reject(CHUNK));
    const { unmount } = render(<ErrorBoundary><Suspense fallback={null}><Missing /></Suspense></ErrorBoundary>);
    await screen.findByText('Server is busy');
    // The reload itself is the browser's; what the boundary decides is recorded.
    expect(sessionStorage.getItem('gptdoc_busy_reload')).toBeNull();
    expect(screen.getByText(/Your tab has not been reloaded/)).toBeTruthy();
    unmount();

    sessionStorage.clear();
    const Broken = () => { throw new TypeError('Cannot read properties of undefined'); };
    render(<ErrorBoundary><Broken /></ErrorBoundary>);
    await screen.findByText('Server is busy');
    expect(sessionStorage.getItem('gptdoc_busy_reload')).toBeNull();
  });
});
