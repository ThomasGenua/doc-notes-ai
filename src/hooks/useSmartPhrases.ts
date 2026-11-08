import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { mergePhrases, normalizeTrigger, phraseProblem, type SmartPhrase } from '@/lib/smartPhrases';

const KEY = (userId: string | undefined) => ['smart-phrases', userId ?? 'signed-out'];

/**
 * The doctor's own shortcuts merged over the starter ones. A failed read still
 * returns the starters, so typing ".normalpe" works even when the list of
 * personal phrases could not be loaded.
 */
export function useSmartPhrases() {
  const { user } = useAuth();
  const userId = user?.id;
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: KEY(userId),
    enabled: Boolean(userId),
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<SmartPhrase[]> => {
      const { data, error } = await supabase
        .from('smart_phrases')
        .select('id, trigger, expansion')
        .eq('physician_id', userId!)
        .order('trigger', { ascending: true });
      if (error) throw error;
      return (data ?? []).map((r: { id: string; trigger: string; expansion: string }) => ({
        id: r.id,
        trigger: r.trigger,
        expansion: r.expansion,
      }));
    },
  });

  const own = query.data ?? [];
  const phrases = useMemo(() => mergePhrases(own), [own]);
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: KEY(userId) }), [queryClient, userId]);

  /** Saves a new phrase or replaces the doctor's phrase with the same shortcut. */
  const save = useCallback(
    async (trigger: string, expansion: string, id?: string): Promise<string | null> => {
      if (!userId) return 'Sign in to save shortcuts.';
      const problem = phraseProblem(trigger, expansion);
      if (problem) return problem;
      const t = normalizeTrigger(trigger);
      const clash = own.find((p) => p.trigger === t && p.id !== id);
      if (clash) return `You already have a ${t} shortcut. Edit that one instead.`;
      const { error } = id
        ? await supabase.from('smart_phrases').update({ trigger: t, expansion }).eq('id', id)
        : await supabase.from('smart_phrases').insert({ physician_id: userId, trigger: t, expansion });
      if (error) return error.message || 'The shortcut could not be saved.';
      await refresh();
      return null;
    },
    [own, refresh, userId],
  );

  const remove = useCallback(
    async (id: string): Promise<string | null> => {
      const { error } = await supabase.from('smart_phrases').delete().eq('id', id);
      if (error) return error.message || 'The shortcut could not be deleted.';
      await refresh();
      return null;
    },
    [refresh],
  );

  return { phrases, own, loading: query.isLoading, loadFailed: query.isError, save, remove };
}
