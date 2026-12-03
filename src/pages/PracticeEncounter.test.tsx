// @vitest-environment jsdom
import { LanguageProvider } from '@/hooks/useLanguage';
import type { ReactElement } from 'react';
const render = (element: ReactElement) => rtlRender(element, { wrapper: LanguageProvider });
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import PracticeEncounter from './PracticeEncounter';
import { PRACTICE_KEY } from '@/lib/practiceEncounter';
import { UI_LANGUAGES } from '@/lib/uiLanguage';
import { uiMessage } from '@/lib/uiMessages';

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('completes a simulated encounter without fetch, sockets, clipboard, or clinical storage', () => {
  const fetch = vi.fn(() => { throw new Error('Practice made a network request'); });
  const socket = vi.fn(() => { throw new Error('Practice opened a socket'); });
  vi.stubGlobal('fetch', fetch); vi.stubGlobal('WebSocket', socket);
  localStorage.setItem('ehr_search_history', 'PRIVATE PATIENT SENTINEL');
  render(<PracticeEncounter />);
  expect(document.title).toBe('Sample visit — GPTDoc');
  expect(screen.getByRole('link', { name: 'Back to homepage' }).getAttribute('href')).toBe('/');
  const button = (name: string | RegExp) => screen.getByRole('button', { name });
  expect(screen.getByText('three months').closest('figure')).toBe(screen.getByText('three weeks').closest('figure'));
  expect(screen.getByText(/About three weeks/).getAttribute('lang')).toBe('en');
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Accept practice correction' })).toBeNull();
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
  expect(screen.getByText('Export simulated. Still not confirmed in the EMR.')).toBeTruthy();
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

it.each(UI_LANGUAGES)('completes the translated practice flow in $code without translating its source', ({ code }) => {
  localStorage.setItem('gptdoc-lang', code);
  const fetch = vi.fn();
  const socket = vi.fn();
  vi.stubGlobal('fetch', fetch); vi.stubGlobal('WebSocket', socket);
  render(<PracticeEncounter />);
  const click = (source: string) => fireEvent.click(screen.getByRole('button', { name: uiMessage(code, source) }));
  expect(document.title).toBe(`${uiMessage(code, 'Sample visit')} — GPTDoc`);
  expect(screen.getByRole('link', { name: uiMessage(code, 'Back to homepage') }).getAttribute('href')).toBe('/');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(uiMessage(code, 'Confirm the fictional patient'));
  screen.getAllByRole('checkbox').forEach(box => fireEvent.click(box));
  click('Load sample transcript and draft');
  expect(screen.getByText('About three weeks. Never at rest, only when I push myself.').getAttribute('lang')).toBe('en');
  click('Review correction diff'); click('Accept practice correction');
  click('Continue to signing review');
  fireEvent.click(screen.getByRole('checkbox'));
  click('Simulate signing — practice only'); click('Preview practice export'); click('Simulate copy/export');
  fireEvent.click(screen.getByRole('checkbox'));
  click('Simulate EMR filing confirmation');
  expect(screen.getByText(uiMessage(code, 'Practice complete'))).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled(); expect(socket).not.toHaveBeenCalled();
});
