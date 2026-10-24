import { describe, expect, it } from 'vitest';
import { initialUiLanguage, resolveUiLanguage, UI_LANGUAGES } from './uiLanguage';
import { UI_MESSAGES, uiMessage } from './uiMessages';

describe('interface language, independent of clinical preferences', () => {
  it('offers the seven requested languages with endonyms and explicit variants', () => {
    expect(UI_LANGUAGES.map(row => row.code)).toEqual(['en', 'es', 'fr', 'pt-BR', 'zh-Hans', 'ja', 'it']);
  });
  it('normalizes browser regions and preserves previous English/French choices', () => {
    expect(resolveUiLanguage('fr-CA')).toBe('fr');
    expect(resolveUiLanguage('es-MX')).toBe('es');
    expect(resolveUiLanguage('PT_br')).toBe('pt-BR');
    expect(resolveUiLanguage('zh-CN')).toBe('zh-Hans');
    expect(resolveUiLanguage('JA-jp')).toBe('ja');
    expect(resolveUiLanguage('unsupported')).toBeNull();
    expect(initialUiLanguage({ getItem: () => 'en' }, ['fr-CA'])).toBe('en');
    expect(initialUiLanguage({ getItem: () => 'fr' }, ['es'])).toBe('fr');
  });
  it('uses the first supported browser choice, then English, even with blocked storage', () => {
    expect(initialUiLanguage({ getItem: () => { throw new Error('blocked'); } }, ['de', 'it-IT'])).toBe('it');
    expect(initialUiLanguage({ getItem: () => 'corrupt' }, ['de'])).toBe('en');
  });
  it('has complete translations and identical interpolation tokens in every message', () => {
    const tokens = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort();
    for (const [source, translations] of Object.entries(UI_MESSAGES)) {
      expect(translations).toHaveLength(6);
      for (const value of translations) {
        expect(value.trim().length, source).toBeGreaterThan(0);
        expect(tokens(value), source).toEqual(tokens(source));
      }
    }
  });
  it('interpolates once, falls back safely, and never transforms unknown clinical content', () => {
    expect(uiMessage('ja', 'Guided encounter · Step {step} of 5', { step: 2 })).toBe('診察ガイド · ステップ 2/5');
    expect(uiMessage('es', '{value}', { value: '{another}' })).toBe('{another}');
    expect(uiMessage('fr', 'Patient free text: test <script>')).toBe('Patient free text: test <script>');
    expect(uiMessage('it', '__proto__')).toBe('__proto__');
  });
});
