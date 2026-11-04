import { expect, it } from 'vitest';
import { APPOINTMENT_IMPORT_MESSAGES } from './appointmentImportMessages';
import { translatorFor } from './uiMessages';

it('keeps all six locale translations and interpolation placeholders in the existing pipeline', () => {
  const locales = ['fr', 'es', 'pt-BR', 'zh-Hans', 'ja', 'it'] as const;
  for (const [source, translations] of Object.entries(APPOINTMENT_IMPORT_MESSAGES)) {
    const placeholders = source.match(/\{[^}]+\}/g)?.sort() ?? [];
    for (const [i, locale] of locales.entries()) {
      expect(translations[i].match(/\{[^}]+\}/g)?.sort() ?? [], `${locale}: ${source}`).toEqual(placeholders);
      expect(translatorFor(locale)(source), `${locale}: ${source}`).toBe(translations[i]);
    }
  }
});
