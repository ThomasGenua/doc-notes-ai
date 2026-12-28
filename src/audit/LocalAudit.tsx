import { useState } from 'react';
import { LanguageContext } from '@/lib/uiLanguageContext';
import { type Language, UI_LANGUAGES } from '@/lib/uiLanguage';
import { translatorFor } from '@/lib/uiMessages';
import { HistoricalAudit } from '@/components/medical/HistoricalAudit';

export function LocalAudit() {
  const [language, setLanguage] = useState<Language>('en');
  const ui = translatorFor(language);
  return (
    <LanguageContext.Provider value={{ language, setLanguage, ui, t: ui }}>
      <div lang={language}>
        <header>
          <strong>
            GPTDoc <small> / ONTARIO</small>
          </strong>
          <select
            aria-label={ui('Language')}
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
          >
            {UI_LANGUAGES.map((l) => (
              <option value={l.code} key={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </header>
        <main>
          <HistoricalAudit />
        </main>
        <footer>
          {ui('Offline review only. No submission or connection to the ministry or a billing partner.')}
        </footer>
      </div>
    </LanguageContext.Provider>
  );
}
