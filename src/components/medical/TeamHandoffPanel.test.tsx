// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ user: { id: 'doctor-a' } as { id: string } | null, read: vi.fn(), options: vi.fn(), change: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('@/lib/taskHandoffs', () => ({ readHandoffs: state.read, handoffOptions: state.options, changeHandoff: state.change }));
import { TeamHandoffPanel } from './TeamHandoffPanel';
const options = { members: [{ practice_id: 'practice', user_id: 'staff', practice_name: 'Clinic', display_name: 'Colleague' }],
  tasks: [{ id: 'task', title: 'Private source task', patient_name: 'Synthetic Patient' }], limited: false };
beforeEach(() => { state.user = { id: 'doctor-a' }; state.read.mockReset().mockResolvedValue({ data: { items: [], nextCursor: null } });
  state.options.mockReset().mockResolvedValue({ data: options }); state.change.mockReset().mockResolvedValue({ data: { item: {} } }); });
afterEach(cleanup);
const open = () => { const details = screen.getByText('Clinic team handoffs').parentElement as HTMLDetailsElement; details.open = true; fireEvent(details, new Event('toggle')); };
describe('explicit staff sharing and handoff confirmation', () => {
  it('does not auto-copy the source task and requires an explicit share confirmation', async () => {
    render(<TeamHandoffPanel />); expect(state.read).not.toHaveBeenCalled(); open(); await screen.findByText('Assign a task handoff');
    fireEvent.change(screen.getByRole('combobox', { name: 'Source task' }), { target: { value: 'task' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Assigned colleague' }), { target: { value: 'practice:staff' } });
    expect((screen.getByRole('textbox', { name: 'Shared handoff title' }) as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByRole('textbox', { name: 'Shared handoff title' }), { target: { value: 'Explicit shared title' } });
    expect((screen.getByRole('button', { name: 'Assign handoff' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'I checked what will be shared with this colleague.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Assign handoff' }));
    await waitFor(() => expect(state.change).toHaveBeenCalledWith('assign', expect.objectContaining({ title: 'Explicit shared title', instructions: '', version: 0 })));
  });
  it('retains inputs after an unconfirmed request and retries with the same mutation identity', async () => {
    state.change.mockResolvedValue({ error: { message: 'lost response' } });
    render(<TeamHandoffPanel />); open(); await screen.findByText('Assign a task handoff');
    fireEvent.change(screen.getByRole('combobox', { name: 'Source task' }), { target: { value: 'task' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Assigned colleague' }), { target: { value: 'practice:staff' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Shared handoff title' }), { target: { value: 'Keep my input' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'I checked what will be shared with this colleague.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Assign handoff' })); await screen.findByRole('alert');
    const first = state.change.mock.calls[0]![1];
    expect((screen.getByRole('textbox', { name: 'Shared handoff title' }) as HTMLInputElement).value).toBe('Keep my input');
    fireEvent.click(screen.getByRole('button', { name: 'Assign handoff' }));
    await waitFor(() => expect(state.change).toHaveBeenCalledTimes(2));
    expect(state.change.mock.calls[1]![1].mutationId).toBe(first.mutationId);
  });
  it('offers staff acknowledgment but never clinician acceptance or clinical completion', async () => {
    state.read.mockResolvedValue({ data: { items: [{ id: 'handoff', taskId: 'task', title: 'Shared only', instructions: 'Explicit content',
      state: 'assigned', version: 1, isOwner: false, sourceCurrent: true }], nextCursor: null } });
    render(<TeamHandoffPanel />); open(); await screen.findByText('Shared only');
    expect(screen.queryByRole('button', { name: 'Accept staff handoff' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Complete/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Acknowledge handoff' }));
    await waitFor(() => expect(state.change).toHaveBeenCalledWith('acknowledge', expect.objectContaining({ id: 'handoff', version: 1 })));
  });
  it('removes visible shared content immediately after account change', async () => {
    state.read.mockResolvedValue({ data: { items: [{ id: 'handoff', title: 'Previous account content', state: 'assigned', version: 1, isOwner: true }], nextCursor: null } });
    const view = render(<TeamHandoffPanel />); open(); await screen.findByText('Previous account content');
    state.read.mockResolvedValue({ data: { items: [], nextCursor: null } }); state.user = { id: 'doctor-b' }; view.rerender(<TeamHandoffPanel />);
    expect(screen.queryByText('Previous account content')).toBeNull();
  });
});
