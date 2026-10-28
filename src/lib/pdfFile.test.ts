// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { downloadBase64 } from './pdfFile';
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
it('clicks a connected anchor and keeps its Blob alive until after download handoff', () => {
  vi.useFakeTimers(); const revoke = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:synthetic'), revokeObjectURL: revoke });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    expect(this.isConnected).toBe(true); expect(this.download).toBe('synthetic.pdf'); expect(revoke).not.toHaveBeenCalled();
  });
  downloadBase64('synthetic.pdf', btoa('%PDF-synthetic'));
  expect(click).toHaveBeenCalledOnce(); expect(document.querySelector('a[download]')).toBeNull(); expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(30_000); expect(revoke).toHaveBeenCalledWith('blob:synthetic');
});
