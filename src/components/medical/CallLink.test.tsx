// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CallLink } from './CallLink';
import type { DesktopBridge } from '@/lib/desktop';
afterEach(() => { cleanup(); delete window.gptdocDesktop; });
it('uses the native bridge on deliberate click and prevents native window creation', async () => {
  const openCall = vi.fn().mockResolvedValue(true); window.gptdocDesktop = { openCall } as unknown as DesktopBridge;
  render(<CallLink href="https://clinic.example.test/room">Join call</CallLink>);
  expect(fireEvent.click(screen.getByRole('link'))).toBe(false);
  await waitFor(() => expect(openCall).toHaveBeenCalledWith('https://clinic.example.test/room'));
});
it('keeps an ordinary secure link in the browser, rejects unsafe URLs and shows native failure', async () => {
  const view = render(<CallLink href="https://clinic.example.test/room">Join call</CallLink>);
  expect(screen.getByRole('link').getAttribute('rel')).toBe('noopener noreferrer');
  view.rerender(<CallLink href="javascript:alert(1)">Join call</CallLink>); expect(screen.queryByRole('link')).toBeNull();
  window.gptdocDesktop = { openCall: vi.fn().mockRejectedValue(Error('Locked')) } as unknown as DesktopBridge;
  view.rerender(<CallLink href="https://clinic.example.test/room">Join call</CallLink>);
  fireEvent.click(screen.getByRole('link')); await screen.findByRole('alert');
});
