import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import {
  CLINICAL_PDF_TEMPLATES,
  isClinicalNotePdfFormat,
  type ClinicalNotePdfFormat,
} from '@/utils/pdfGenerator';

/**
 * Per-clinician PDF export preferences, held on `profiles`.
 *
 * These used to live in localStorage. That made them per-browser: a second
 * workstation, a cleared cache, or a colleague on a shared machine all saw
 * the factory default, and the note-export picker never read them. They
 * follow the account now, the same way session timeout does.
 *
 * A leftover browser copy is imported once, and only when the profile is
 * still at the factory default — otherwise a customised profile would be
 * overwritten by whichever machine happened to open next. The keys are then
 * removed so nothing keeps writing them.
 */

export const DEFAULT_PDF_TEMPLATE: ClinicalNotePdfFormat = 'clinical-summary';

export const LEGACY_DEFAULT_PDF_TEMPLATE_KEY = 'default_pdf_template';
export const LEGACY_FAVORITE_PDF_TEMPLATES_KEY = 'favorite_pdf_templates';

export function parseFavoritePdfTemplates(value: unknown): ClinicalNotePdfFormat[] {
  if (!Array.isArray(value)) return [];
  const known = new Set<ClinicalNotePdfFormat>();
  for (const item of value) {
    if (isClinicalNotePdfFormat(item)) known.add(item);
  }
  return CLINICAL_PDF_TEMPLATES.map((t) => t.id).filter((id) => known.has(id));
}

function readLegacyBrowserCopy(): {
  defaultTemplate: ClinicalNotePdfFormat | null;
  favorites: ClinicalNotePdfFormat[];
} {
  let defaultTemplate: ClinicalNotePdfFormat | null = null;
  let favorites: ClinicalNotePdfFormat[] = [];
  try {
    const rawDefault = localStorage.getItem(LEGACY_DEFAULT_PDF_TEMPLATE_KEY);
    if (isClinicalNotePdfFormat(rawDefault)) defaultTemplate = rawDefault;
  } catch {
    // Storage disabled. Treat as no leftover copy.
  }
  try {
    const rawFavorites = localStorage.getItem(LEGACY_FAVORITE_PDF_TEMPLATES_KEY);
    if (rawFavorites) favorites = parseFavoritePdfTemplates(JSON.parse(rawFavorites));
  } catch {
    // Invalid JSON or storage disabled.
  }
  return { defaultTemplate, favorites };
}

function clearLegacyBrowserCopy(): void {
  try {
    localStorage.removeItem(LEGACY_DEFAULT_PDF_TEMPLATE_KEY);
    localStorage.removeItem(LEGACY_FAVORITE_PDF_TEMPLATES_KEY);
  } catch {
    // Storage disabled. Nothing useful to do.
  }
}

function profileIsStillDefault(
  defaultTemplate: ClinicalNotePdfFormat,
  favorites: ClinicalNotePdfFormat[],
): boolean {
  return defaultTemplate === DEFAULT_PDF_TEMPLATE && favorites.length === 0;
}

export interface PdfTemplatePreferences {
  defaultTemplate: ClinicalNotePdfFormat;
  favorites: ClinicalNotePdfFormat[];
  loading: boolean;
}

export function usePdfTemplatePreferences() {
  const { user } = useAuth();
  const userId = user?.id;
  const [preferences, setPreferences] = useState<PdfTemplatePreferences>({
    defaultTemplate: DEFAULT_PDF_TEMPLATE,
    favorites: [],
    loading: true,
  });

  useEffect(() => {
    if (!userId) {
      setPreferences((p) => ({ ...p, loading: false }));
      return;
    }
    let cancelled = false;

    void (async () => {
      const { data, error } = await supabase
        .from('profiles')
        .select('default_pdf_template, favorite_pdf_templates')
        .eq('user_id', userId)
        .maybeSingle();

      if (cancelled) return;

      if (error) {
        setPreferences((p) => ({ ...p, loading: false }));
        return;
      }

      let defaultTemplate = isClinicalNotePdfFormat(data?.default_pdf_template)
        ? data.default_pdf_template
        : DEFAULT_PDF_TEMPLATE;
      let favorites = parseFavoritePdfTemplates(data?.favorite_pdf_templates ?? []);

      if (profileIsStillDefault(defaultTemplate, favorites)) {
        const legacy = readLegacyBrowserCopy();
        const importedDefault = legacy.defaultTemplate ?? defaultTemplate;
        const importedFavorites = legacy.favorites;
        const hasLegacy =
          (legacy.defaultTemplate && legacy.defaultTemplate !== DEFAULT_PDF_TEMPLATE) ||
          importedFavorites.length > 0;

        if (hasLegacy) {
          const { error: writeError } = await supabase
            .from('profiles')
            .update({
              default_pdf_template: importedDefault,
              favorite_pdf_templates: importedFavorites,
            })
            .eq('user_id', userId);

          if (cancelled) return;

          if (!writeError) {
            defaultTemplate = importedDefault;
            favorites = importedFavorites;
            clearLegacyBrowserCopy();
          }
          // Left in place on failure: the browser copy is still the only
          // record of the preference, same as the letter-template importer.
        } else {
          clearLegacyBrowserCopy();
        }
      } else {
        // Profile already has a choice. The leftover keys are redundant.
        clearLegacyBrowserCopy();
      }

      if (cancelled) return;
      setPreferences({ defaultTemplate, favorites, loading: false });
    })();

    return () => {
      cancelled = true;
    };
  }, [userId]);

  /**
   * Writes one preference and reflects it locally on success.
   *
   * Local state is updated only after the write lands. Updating first would
   * show a saved value that is not saved.
   */
  const save = useCallback(
    async (
      patch: Partial<Pick<PdfTemplatePreferences, 'defaultTemplate' | 'favorites'>>,
    ) => {
      if (!userId) return { error: new Error('Not signed in') };

      const row: {
        default_pdf_template?: ClinicalNotePdfFormat;
        favorite_pdf_templates?: ClinicalNotePdfFormat[];
      } = {};
      if ('defaultTemplate' in patch && patch.defaultTemplate) {
        row.default_pdf_template = patch.defaultTemplate;
      }
      if ('favorites' in patch && patch.favorites) {
        row.favorite_pdf_templates = patch.favorites;
      }

      const { error } = await supabase.from('profiles').update(row).eq('user_id', userId);
      if (error) return { error };

      setPreferences((p) => ({ ...p, ...patch }));
      return { error: null };
    },
    [userId],
  );

  return { ...preferences, save };
}
