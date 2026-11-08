import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { mergePhrases, normalizeTrigger, phraseProblem, type SmartPhrase } from '@/lib/smartPhrases';

/**
 * One copy per signed-in doctor, shared by every note editor and the
 * shortcuts dialog, so a phrase saved in the dialog expands in the note at once.
 */
interface Cache {
  userId: string;
  own: SmartPhrase[];
  failed: boolean;
  loaded: boolean;
}
let cache: Cache | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

async function load(userId: string): Promise<void> {
  const { data, error } = await supabase
    .from('smart_phrases')
    .select('id, trigger, expansion')
    .eq('physician_id', userId)
    .order('trigger', { ascending: true });
  cache = {
    userId,
    loaded: true,
    failed: Boolean(error),
    own: error
      ? cache?.userId === userId ? cache.own : []
      : (data ?? []).map((r: { id: string; trigger: string; expansion: string }) => ({
          id: r.id,
          trigger: r.trigger,
          expansion: r.expansion,
        })),
  };
  notify();
}

function ensureLoaded(userId: string) {
  if (cache?.userId === userId && cache.loaded) return;
  if (inflight) return;
  inflight = load(userId).finally(() => { inflight = null; });
}

/**
 * The doctor's own shortcuts merged over the starter ones. A failed read still
 * returns the starters, so typing ".normalpe" works even when the list of
 * personal phrases could not be loaded.
 */
export function useSmartPhrases() {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const userId = user?.id;
  const [, setTick] = useState(0);

  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    if (userId) ensureLoaded(userId);
    return () => { listeners.delete(l); };
  }, [userId]);

  const mine = cache && cache.userId === userId ? cache : null;
  const own = useMemo(() => mine?.own ?? [], [mine?.own]);
  const phrases = useMemo(() => mergePhrases(own), [own]);

  /** Saves a new phrase or replaces the doctor's phrase with the same shortcut. */
  const save = useCallback(
    async (trigger: string, expansion: string, id?: string): Promise<string | null> => {
      if (!userId) return ui('Sign in to save shortcuts.');
      const problem = phraseProblem(trigger, expansion, ui);
      if (problem) return problem;
      const t = normalizeTrigger(trigger);
      if (own.some((p) => p.trigger === t && p.id !== id)) {
        return ui('You already have a {trigger} shortcut. Edit that one instead.', { trigger: t });
      }
      const { error } = id
        ? await supabase.from('smart_phrases').update({ trigger: t, expansion }).eq('id', id)
        : await supabase.from('smart_phrases').insert({ physician_id: userId, trigger: t, expansion });
      if (error) return error.message || ui('The shortcut could not be saved.');
      await load(userId);
      return null;
    },
    [own, userId, ui],
  );

  const remove = useCallback(
    async (id: string): Promise<string | null> => {
      if (!userId) return ui('Sign in to delete shortcuts.');
      const { error } = await supabase.from('smart_phrases').delete().eq('id', id);
      if (error) return error.message || ui('The shortcut could not be deleted.');
      await load(userId);
      return null;
    },
    [userId, ui],
  );

  return { phrases, own, loading: !mine?.loaded, loadFailed: Boolean(mine?.failed), save, remove };
}
