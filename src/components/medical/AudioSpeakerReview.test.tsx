// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioSpeakerReview } from './AudioSpeakerReview';
import type { ListeningIndex } from '@/lib/audioReviewIndex';

afterEach(cleanup);
const index = {
  id: 'audio-1', status: 'complete', speakerSource: 'audio-provider', speakerRoles: {},
  segments: [
    { index: 0, start: 0, end: 60, text: 'First minute', provider: [{ start: 1, end: 5, text: 'How are you feeling?', speakerId: '0:A' }] },
    { index: 1, start: 60, end: 120, text: 'Second minute', provider: [{ start: 61, end: 68, text: 'My cough is better.', speakerId: '1:A' }] },
  ],
} as ListeningIndex;

describe('reviewing actual audio-provider turns', () => {
  it('requires explicit role selection and seeks only the measured provider passage', async () => {
    const assign = vi.fn().mockResolvedValue(undefined), seek = vi.fn();
    render(<AudioSpeakerReview index={index} onAssign={assign} onSeek={seek} />);
    fireEvent.click(screen.getByText('Audio speaker review'));
    expect(screen.getByText(/labels reset for each minute/)).toBeTruthy();
    expect((screen.getByRole('combobox', { name: 'Role for voice 0:A' }) as HTMLSelectElement).value).toBe('');
    fireEvent.change(screen.getByRole('combobox', { name: 'Role for voice 0:A' }), { target: { value: 'clinician' } });
    await waitFor(() => expect(assign).toHaveBeenCalledWith('0:A', 'clinician'));
    fireEvent.click(screen.getByRole('button', { name: 'Listen to this passage' }));
    expect(seek).toHaveBeenCalledWith(1, 5);
    fireEvent.change(screen.getByRole('combobox', { name: 'Recording segment' }), { target: { value: '1' } });
    expect(screen.getByText('My cough is better.')).toBeTruthy();
    expect((screen.getByRole('combobox', { name: 'Role for voice 1:A' }) as HTMLSelectElement).value).toBe('');
  });
  it('never presents text-inferred turns as audio voices', () => {
    render(<AudioSpeakerReview index={{ ...index, speakerSource: 'none' }} onAssign={vi.fn()} />);
    expect(screen.queryByText('Audio speaker review')).toBeNull();
  });
  it('requires listening confirmation before cross-minute linking and exposes undo', async () => {
    const review = vi.fn().mockResolvedValue(undefined);
    render(<AudioSpeakerReview index={{ ...index, speakerUndoAvailable: true }} onAssign={vi.fn()} onReview={review} />);
    fireEvent.click(screen.getByText('Audio speaker review'));
    fireEvent.click(screen.getByText('Link reviewed voices across minutes'));
    fireEvent.click(screen.getByRole('checkbox', { name: '0:01 · Voice 0:A' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '1:01 · Voice 1:A' }));
    expect((screen.getByRole('button', { name: 'Link selected voices' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'I listened and confirm these voices are the same participant.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Link selected voices' }));
    await waitFor(() => expect(review).toHaveBeenCalledWith('link', ['0:A', '1:A'], undefined));
    fireEvent.click(screen.getByRole('button', { name: 'Undo last speaker change' }));
    await waitFor(() => expect(review).toHaveBeenCalledWith('undo', [], undefined));
  });
  it('shows a failed role save without hiding the warning in the linking panel', async () => {
    render(<AudioSpeakerReview index={index} onAssign={vi.fn().mockRejectedValue(new Error('unconfirmed'))} onReview={vi.fn()} />);
    fireEvent.click(screen.getByText('Audio speaker review'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Role for voice 0:A' }), { target: { value: 'clinician' } });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('not confirmed'));
  });
});
