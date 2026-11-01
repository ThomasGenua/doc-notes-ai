// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LanguageProvider, useLanguage } from '@/hooks/useLanguage';
import { UI_LANGUAGES, UI_LANGUAGE_KEY } from '@/lib/uiLanguage';
import { uiMessage } from '@/lib/uiMessages';
import { LanguageToggle } from './LanguageToggle';

function Preview() {
  const { ui } = useLanguage();
  return <><LanguageToggle showNotice /><h1>{ui('Make the scribe yours')}</h1></>;
}
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('switches all languages after the catalogue loads, updates metadata, and preserves unrelated preferences', async () => {
  localStorage.setItem('scribe_preferences_v1', JSON.stringify({ encounterLanguage: 'ja', noteLanguage: 'en' }));
  localStorage.setItem('selected_country', 'CA');
  localStorage.setItem('private-patient-test', 'unchanged');
  render(<LanguageProvider><Preview /></LanguageProvider>);
  for (const { code } of UI_LANGUAGES) {
    fireEvent.change(screen.getByRole('combobox'), { target: { value: code } });
    await waitFor(() => expect(screen.getByRole('heading').textContent).toBe(uiMessage(code, 'Make the scribe yours')));
    expect(document.documentElement.lang).toBe(code);
    expect(localStorage.getItem(UI_LANGUAGE_KEY)).toBe(code);
  }
  expect(localStorage.getItem('scribe_preferences_v1')).toBe('{"encounterLanguage":"ja","noteLanguage":"en"}');
  expect(localStorage.getItem('selected_country')).toBe('CA');
  expect(localStorage.getItem('private-patient-test')).toBe('unchanged');
  cleanup();
  render(<LanguageProvider><Preview /></LanguageProvider>);
  await waitFor(() => expect(screen.getByRole('heading').textContent).toBe(uiMessage('it', 'Make the scribe yours')));
});

it('keeps switching and accessibility metadata working when storage throws', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  render(<LanguageProvider><Preview /></LanguageProvider>);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zh-Hans' } });
  expect(await screen.findByLabelText('界面语言')).toBeTruthy();
  expect(document.documentElement.lang).toBe('zh-Hans');
  expect(screen.getByRole('heading').textContent).toBe('个性化您的病历助手');
});
