// @vitest-environment jsdom
import { afterEach, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { ScribeMoments } from './ScribeMoments';
import type { VisitMarker } from '@/lib/visitMarkers';

afterEach(cleanup);
const setup = () => {
  const show = vi.fn();
  const raw = { current: document.createElement('textarea') };
  raw.current.value = 'dose changed and DOSE reviewed';
  const player = {
    current: { currentTime: 0, play: vi.fn().mockResolvedValue(undefined) } as unknown as HTMLAudioElement,
  };
  function Visit({ active = false, clip = 'recording' }: { active?: boolean; clip?: string }) {
    const [markers, change] = useState<VisitMarker[]>([]);
    return (
      <ScribeMoments
        text={raw.current.value}
        raw={raw}
        player={player}
        show={show}
        active={active}
        disabled={false}
        markers={markers}
        change={change}
        audio={{ captureId: clip, durationSeconds: 80 }}
        live={active ? { capture: 'recording', second: 70 } : null}
      />
    );
  }
  return { Visit, player, raw, show };
};

it('pins selections, navigates hits in both directions, relinks and filters reviewed items', () => {
  const { Visit, raw, show } = setup();
  render(<Visit />);
  const search = screen.getByLabelText('Find in transcript');
  fireEvent.change(search, { target: { value: 'dose' } });
  fireEvent.keyDown(search, { key: 'Enter', shiftKey: true });
  expect(show).toHaveBeenLastCalledWith({ start: 17, end: 21 });
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(show).toHaveBeenLastCalledWith({ start: 0, end: 4 });
  raw.current.setSelectionRange(0, 0);
  fireEvent.click(screen.getByText('Pin selection'));
  expect(screen.getByRole('alert').textContent).toContain('600');
  raw.current.setSelectionRange(0, 12);
  fireEvent.change(screen.getByLabelText('Bookmark type'), { target: { value: 'medication' } });
  fireEvent.click(screen.getByText('Pin selection'));
  fireEvent.click(screen.getByText('dose changed'));
  expect(show).toHaveBeenLastCalledWith({ start: 0, end: 12 });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Medication' }));
  fireEvent.click(screen.getByLabelText('Needs review'));
  expect(screen.queryByText('dose changed')).toBeNull();
  fireEvent.click(screen.getByLabelText('Needs review'));
  raw.current.setSelectionRange(17, 21);
  fireEvent.click(screen.getByText('Link selection'));
  expect((screen.getByRole('checkbox', { name: 'Medication' }) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByText('DOSE'));
  expect(show).toHaveBeenLastCalledWith({ start: 17, end: 21 });
  fireEvent.click(screen.getByText('Remove'));
  expect(screen.queryByText('DOSE')).toBeNull();
});

it('saves the recording timestamp but allows playback only when the matching audio is available', () => {
  const { Visit, player } = setup();
  const view = render(<Visit active />);
  fireEvent.click(screen.getByText(/Mark this moment/));
  expect(screen.queryByText('Play from here')).toBeNull();
  view.rerender(<Visit clip="other" />);
  expect(screen.getByText('Playback unavailable')).toBeTruthy();
  view.rerender(<Visit />);
  fireEvent.click(screen.getByText('Play from here'));
  expect(player.current.currentTime).toBe(65);
  expect(player.current.play).toHaveBeenCalledTimes(1);
});
