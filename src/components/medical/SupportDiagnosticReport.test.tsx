// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SupportDiagnosticReport } from './SupportDiagnosticReport';
import { recordDiagnostic, resetSupportSession } from '@/lib/supportDiagnostics';
afterEach(() => { cleanup(); resetSupportSession(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it('requires preview before download, does not send anything and exports only the preview', async () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const create = vi.fn<(blob: Blob) => string>(() => 'blob:synthetic'), revoke = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  recordDiagnostic('workspace', 'http_error', 503);
  render(<SupportDiagnosticReport screen="note" />);
  expect(screen.queryByText('Download technical report')).toBeNull();
  fireEvent.click(screen.getByText('Preview technical report'));
  const preview = screen.getByLabelText('Technical report preview').textContent!;
  expect(JSON.parse(preview).observations[0].operation).toBe('workspace');
  fireEvent.click(screen.getByText('Download technical report'));
  expect(create).toHaveBeenCalledWith(expect.any(Blob)); expect(click).toHaveBeenCalledTimes(1);
  const downloaded = await new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(create.mock.calls[0][0] as Blob); });
  expect(downloaded).toBe(preview);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Clear technical history')); expect(screen.queryByLabelText('Technical report preview')).toBeNull();
  fireEvent.click(screen.getByText('Preview technical report'));
  expect(JSON.parse(screen.getByLabelText('Technical report preview').textContent!).observations).toEqual([]);
});
