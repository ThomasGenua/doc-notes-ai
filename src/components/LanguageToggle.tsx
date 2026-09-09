import { useId } from 'react';
import { Languages } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { UI_LANGUAGES } from '@/lib/uiLanguage';
import { cn } from '@/lib/utils';

export const LanguageToggle = ({ className, showNotice = false }: { className?: string; showNotice?: boolean }) => {
  const { language, setLanguage, ui } = useLanguage();
  const id = useId();
  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={id} className="flex items-center gap-2">
        <Languages className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="sr-only">{ui('Interface language')}</span>
        <select id={id} value={language} className="min-h-10 min-w-0 max-w-full rounded-md border bg-background p-2 text-sm text-foreground"
          onChange={event => {
            const selected = UI_LANGUAGES.find(option => option.code === event.target.value);
            if (selected) setLanguage(selected.code);
          }}>
          {UI_LANGUAGES.map(option => <option key={option.code} value={option.code} lang={option.code}>{option.label}</option>)}
        </select>
      </label>
      {showNotice && <LanguageCoverageNotice className="mt-2" />}
    </div>
  );
};

export const LanguageCoverageNotice = ({ className }: { className?: string }) => {
  const { language, ui } = useLanguage();
  return language === 'en' ? null : <p lang={language} className={cn('text-xs text-muted-foreground', className)} role="status">
    {ui('Some screens remain in English. This changes interface text, not recordings, notes, region or timezone.')}
  </p>;
};
