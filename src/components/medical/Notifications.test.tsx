// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render as renderUi, screen, waitFor } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { AccountRoleContext, type PlatformRole } from '@/lib/accountCapabilities';

const render = (ui: ReactElement, role: PlatformRole = 'doctor') =>
  renderUi(<AccountRoleContext.Provider value={role}>{ui}</AccountRoleContext.Provider>);
const state = vi.hoisted(() => ({ fail: false, projections: [] as string[], user: { id: 'doctor-1', email: 'test@example.test' } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.user, signOut: vi.fn() }) }));
vi.mock('@/components/ThemeToggle', () => ({ ThemeToggle: () => null }));
vi.mock('@/components/ui/dropdown-menu', () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return Object.fromEntries(['DropdownMenu', 'DropdownMenuContent', 'DropdownMenuItem', 'DropdownMenuLabel', 'DropdownMenuSeparator', 'DropdownMenuTrigger'].map(key => [key, Box]));
});
vi.mock('@/lib/api/client', () => ({ api: { from: () => {
  const chain = {
    select: (projection: string) => { state.projections.push(projection); return chain; },
    eq: () => chain, order: () => chain,
    limit: async () => ({
      data: state.fail ? null : [{ id: 'alert-1', title: 'Review reminder', description: 'A note needs review.', severity: 'info', created_at: '2026-11-01T00:00:00Z' }],
      error: state.fail || state.projections.some(p => p.split(',').map(x => x.trim()).includes('message')) ? { message: 'column does not exist' } : null,
    }),
  };
  return chain;
} } }));
import { NotificationCenter } from './NotificationCenter';
import { AppHeader } from './AppHeader';
beforeEach(() => { state.fail = false; state.projections = []; });
afterEach(cleanup);
describe('clinical alert schema', () => {
  it.each(['page', 'bell'])('loads descriptions in the %s without querying a nonexistent message column', async view => {
    render(view === 'page' ? <NotificationCenter /> : <AppHeader onOpenNavigation={() => {}} onNewConsultation={() => {}} onNewNote={() => {}} />);
    expect(await screen.findByText('A note needs review.')).toBeTruthy();
    expect(state.projections[0]).toContain('description');
  });
  it.each(['page', 'bell'])('shows a load failure rather than an empty inbox in the %s', async view => {
    state.fail = true;
    render(view === 'page' ? <NotificationCenter /> : <AppHeader onOpenNavigation={() => {}} onNewConsultation={() => {}} onNewNote={() => {}} />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('could not be loaded'));
    expect(screen.queryByText(/all caught up/)).toBeNull();
  });
});
