// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TerminologyEntry } from '@/lib/terminology';
const mocks = vi.hoisted(() => ({ post: vi.fn(), toast: vi.fn(), demo: false }));
vi.mock('@/lib/api/client', () => ({ apiPost: mocks.post }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => ({ isDemoMode: mocks.demo }) }));
import { PersonalDictionary } from './PersonalDictionary';
let entries: TerminologyEntry[];
beforeEach(() => {
  entries = []; mocks.demo = false; mocks.toast.mockReset(); mocks.post.mockReset();
  mocks.post.mockImplementation(async (path: string, body: Record<string, unknown>) => {
    if (path === '/terminology/list') return { data: entries, error: null };
    if (path === '/terminology/save') entries = [{ id: 'entry-a', term: String(body.term), preferred: String(body.preferred), language: '*', enabled: Boolean(body.enabled), version: 1 }];
    return { data: {}, error: null };
  });
});
afterEach(cleanup);
it('saves only explicit preferences, previews locally, and sends exact-version undo', async () => {
  render(<PersonalDictionary />);
  fireEvent.click(screen.getByRole('button', { name: 'Personal dictionary' }));
  await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/terminology/list', {}));
  const save = screen.getByRole('button', { name: 'Save preference' }) as HTMLButtonElement;
  await waitFor(() => expect((screen.getByLabelText('Original term') as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(screen.getByLabelText('Original term'), { target: { value: 'metforman' } });
  fireEvent.change(screen.getByLabelText('Preferred spelling'), { target: { value: 'metformin' } });
  expect(mocks.post.mock.calls.filter(([path]) => path === '/terminology/save')).toHaveLength(0);
  fireEvent.click(save);
  await screen.findByRole('button', { name: 'Undo last change' });
  expect(mocks.post).toHaveBeenCalledWith('/terminology/save', { term: 'metforman', preferred: 'metformin', language: '*', enabled: true });
  const before = mocks.post.mock.calls.length;
  fireEvent.change(screen.getByLabelText('Preview with fictional text only'), { target: { value: 'Fictional metforman.' } });
  expect(screen.getByRole('status').textContent).toBe('Fictional metformin.');
  expect(mocks.post.mock.calls).toHaveLength(before);
  fireEvent.click(screen.getByRole('button', { name: 'Undo last change' }));
  await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/terminology/undo', { id: 'entry-a', expectedVersion: 1 }));
});
it('does not contact a live dictionary in demo mode', () => {
  mocks.demo = true; render(<PersonalDictionary />);
  const button = screen.getByRole('button', { name: 'Personal dictionary' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true); fireEvent.click(button); expect(mocks.post).not.toHaveBeenCalled();
});
