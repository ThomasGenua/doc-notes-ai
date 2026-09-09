/** UI language is deliberately independent of country, clinic time, and scribe language. */
export const UI_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'pt-BR', label: 'Português (Brasil)' },
  { code: 'zh-Hans', label: '简体中文' },
  { code: 'ja', label: '日本語' },
  { code: 'it', label: 'Italiano' },
] as const;
export type Language = typeof UI_LANGUAGES[number]['code'];
export const UI_LANGUAGE_KEY = 'gptdoc-lang';

export function resolveUiLanguage(value: string | null | undefined): Language | null {
  if (!value) return null;
  const base = value.trim().toLowerCase().replace(/_/g, '-').split('-')[0];
  if (base === 'pt') return 'pt-BR';
  if (base === 'zh') return 'zh-Hans';
  return UI_LANGUAGES.find(option => option.code === base)?.code ?? null;
}

export function initialUiLanguage(storage: Pick<Storage, 'getItem'> | null, preferences: readonly string[]): Language {
  try {
    const saved = resolveUiLanguage(storage?.getItem(UI_LANGUAGE_KEY));
    if (saved) return saved;
  } catch { /* Storage can be disabled; the interface must remain usable. */ }
  for (const preference of preferences) {
    const supported = resolveUiLanguage(preference);
    if (supported) return supported;
  }
  return 'en';
}
