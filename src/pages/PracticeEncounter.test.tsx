// @vitest-environment jsdom
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import PracticeEncounter from './PracticeEncounter';
import { PRACTICE_KEY } from '@/lib/practiceEncounter';

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('completes a simulated encounter without fetch, sockets, clipboard, or clinical storage', () => {
  const fetch = vi.fn(() => { throw new Error('Practice made a network request'); });
  const socket = vi.fn(() => { throw new Error('Practice opened a socket'); });
  vi.stubGlobal('fetch', fetch); vi.stubGlobal('WebSocket', socket);
  localStorage.setItem('ehr_search_history', 'PRIVATE PATIENT SENTINEL');
  render(<PracticeEncounter />);
  const button = (name: string | RegExp) => screen.getByRole('button', { name });
  expect((button('Load sample transcript and draft') as HTMLButtonElement).disabled).toBe(true);
  screen.getAllByRole('checkbox').forEach(box => fireEvent.click(box));
  fireEvent.click(button('Load sample transcript and draft'));
  expect((button('Continue to signing review') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button('Review correction diff'));
  fireEvent.click(button('Accept practice correction'));
  fireEvent.click(button('Undo correction'));
  expect((button('Continue to signing review') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button('Review correction diff'));
  fireEvent.click(button('Accept practice correction'));
  fireEvent.click(button('Continue to signing review'));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Simulate signing — practice only'));
  fireEvent.click(button('Preview practice export'));
  fireEvent.click(button('Simulate copy/export'));
  expect(screen.getByText('Still not confirmed in the EMR.')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Simulate EMR filing confirmation'));
  expect(screen.getByText('Practice complete')).toBeTruthy();
  expect(screen.queryByText('PRIVATE PATIENT SENTINEL')).toBeNull();
  expect(fetch).not.toHaveBeenCalled(); expect(socket).not.toHaveBeenCalled();
  expect(localStorage.getItem('ehr_search_history')).toBe('PRIVATE PATIENT SENTINEL');
  expect(Object.keys(sessionStorage)).toEqual([PRACTICE_KEY]);
  cleanup(); render(<PracticeEncounter />);
  expect(screen.getByText('Practice complete')).toBeTruthy();
  fireEvent.click(button('Replay practice'));
  expect(screen.getByRole('heading', { name: 'Confirm the fictional patient' })).toBeTruthy();
});

it('continues with an honest warning when session storage is unavailable', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  render(<PracticeEncounter />);
  expect(screen.getByRole('alert').textContent).toContain('cannot remember practice progress');
});
