import { describe, it, expect } from 'vitest';
import {
  COMMON_LANGUAGE_CODES,
  LANGUAGES,
  groupedLanguages,
  isSupportedLanguage,
  languageLabel,
} from './languages';

describe('the language list', () => {
  it('offers exactly what the server accepts', async () => {
    // The picker and the validator are two files that must not drift. A
    // language offered here that the server rejects gives the clinician a
    // 400 after they have already recorded the encounter; one the server
    // accepts but that is missing here is simply unreachable.
    const { supportedLanguageCodes } = await import('../../server/src/ai/language.js');
    expect(LANGUAGES.map((l) => l.code).sort()).toEqual(supportedLanguageCodes());
  });

  it('lists no code twice', () => {
    const codes = LANGUAGES.map((l) => l.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('gives every entry an English name', () => {
    // The English name is what goes into the prompt sent to the model, so an
    // entry without one cannot be asked for as a note language.
    for (const language of LANGUAGES) {
      expect(language.label.trim().length, language.code).toBeGreaterThan(1);
    }
  });

  it('shortlists only codes that exist', () => {
    for (const code of COMMON_LANGUAGE_CODES) {
      expect(isSupportedLanguage(code), `${code} is shortlisted but not in the list`).toBe(true);
    }
  });
});

describe('languageLabel', () => {
  it('names auto-detection rather than showing an empty box', () => {
    // The default. A blank picker reads as "not set yet" rather than as a
    // deliberate choice to let the model decide.
    expect(languageLabel(null)).toBe('Auto-detect');
    expect(languageLabel(undefined)).toBe('Auto-detect');
  });

  it('pairs the English name with the endonym where there is one', () => {
    expect(languageLabel('fr')).toBe('French — Français');
    expect(languageLabel('yue')).toBe('Cantonese — 粵語');
  });

  it('does not repeat itself when the two are the same', () => {
    expect(languageLabel('en')).toBe('English');
  });

  it('falls back to the raw code for something it does not know', () => {
    // A note stored with a code that has since been removed still renders as
    // something rather than as a blank.
    expect(languageLabel('xx')).toBe('xx');
  });
});

describe('groupedLanguages', () => {
  it('puts the shortlist first, in the order given, and the rest alphabetically', () => {
    const { common, rest } = groupedLanguages();
    expect(common.map((l) => l.code)).toEqual([...COMMON_LANGUAGE_CODES]);

    const labels = rest.map((l) => l.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
  });

  it('accounts for every language exactly once', () => {
    const { common, rest } = groupedLanguages();
    expect(common.length + rest.length).toBe(LANGUAGES.length);
    expect(new Set([...common, ...rest].map((l) => l.code)).size).toBe(LANGUAGES.length);
  });
});
