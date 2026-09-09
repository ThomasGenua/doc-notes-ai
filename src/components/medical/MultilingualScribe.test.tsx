// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { ScribeSettings } from './ScribeSettings';
import { TranscriptTurns } from './TranscriptTurns';
import { SCRIBE_PREFERENCES_KEY, useScribePreferences } from '@/hooks/useScribePreferences';
import { turnsToPrompt } from '@/lib/scribe';

afterEach(() => { cleanup(); localStorage.clear(); });

it('restores mixed spoken mode but never treats it as a note output language', () => {
  localStorage.setItem(SCRIBE_PREFERENCES_KEY, JSON.stringify({ encounterLanguage: 'mul', noteLanguage: 'mul' }));
  const { result } = renderHook(() => useScribePreferences());
  expect(result.current.preferences.encounterLanguage).toBe('mul');
  expect(result.current.preferences.noteLanguage).toBeNull();
});

it('shows an explicit note-language requirement and locks all settings during capture', () => {
  render(<ScribeSettings templates={[]} templateId={null} encounterLanguage="mul" noteLanguage={null} onChange={vi.fn()} disabled />);
  expect(screen.getByText('Mixed languages (auto-detect)')).toBeTruthy();
  expect(screen.getByText('Choose a note language')).toBeTruthy();
  for (const picker of screen.getAllByRole('combobox')) expect(picker.hasAttribute('disabled')).toBe(true);
  expect(screen.getByRole('status').textContent).toContain('does not guarantee code-switching accuracy');
});

it('allows a role correction without rewriting original multilingual speech', () => {
  const changed = vi.fn();
  const turns = [{ speaker: 'interpreter' as const, text: 'Ella dijo: no tengo fiebre. 熱はありません。' }];
  const { rerender } = render(<TranscriptTurns turns={turns} onSpeakerChange={changed} />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Speaker for turn 1' }), { target: { value: 'patient' } });
  expect(changed).toHaveBeenCalledWith(0, 'patient');
  expect(screen.getByText(turns[0].text).getAttribute('translate')).toBe('no');
  expect(turns[0].text).toBe('Ella dijo: no tengo fiebre. 熱はありません。');
  rerender(<TranscriptTurns turns={turns} />);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(turnsToPrompt(turns)).toContain('Interpreter:');
});
