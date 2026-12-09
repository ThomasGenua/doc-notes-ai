import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { WorkspaceRegion, workspaceRegionFallback } from '@/hooks/useWorkspaceRegion';
import { apiGet, apiPut } from '@/lib/api/client';
import { browserRegion, deviceRegion, clinicalProvince, featuredRegion, resourceRegion, type AccountRegion, type RegionPreference } from '@/lib/workspaceRegion';

export function WorkspaceRegionProvider({ children }: { children: ReactNode }) {
  const { user, session } = useAuth();
  const client = useQueryClient();
  const [device] = useState(() => browserRegion(false));
  const [language] = useState(() => deviceRegion(undefined, navigator.language));
  const key = ['workspace-region', user?.id];
  const query = useQuery({
    queryKey: key, enabled: Boolean(session && user), gcTime: 0, retry: 1,
    queryFn: async () => {
      const result = await apiGet<AccountRegion>('/account/workspace-region');
      if (!result.data || result.error) throw Error(result.error?.message || 'Could not load the workspace region.');
      return result.data;
    },
  });
  useEffect(() => {
    if (!user?.id || !session) return;
    const refresh = () => { void client.invalidateQueries({queryKey:['workspace-region',user.id]}); };
    window.addEventListener('workspace-region-changed', refresh);
    return () => window.removeEventListener('workspace-region-changed', refresh);
  }, [user?.id,session,client]);
  async function save(preference: RegionPreference) {
    if (!query.data) throw Error('Reload the region before saving.');
    await client.cancelQueries({ queryKey: key });
    const result = await apiPut<AccountRegion>('/account/workspace-region', { preference, previous: query.data.preference });
    if (result.error || !result.data) {
      void client.invalidateQueries({ queryKey: key });
      throw Error(result.error?.message || 'Could not save the region.');
    }
    client.setQueryData(key, result.data);
  }
  const state = query.data;
  return <WorkspaceRegion.Provider value={{
    ...(state ? featuredRegion(state, device, language) : { region: workspaceRegionFallback.region, source: workspaceRegionFallback.source }),
    clinicalRegion: state ? resourceRegion(state.practiceCountry ?? state.profileCountry) : null,
    province: state ? clinicalProvince(state, user?.user_metadata?.province) : null,
    ready: !!state, failed: query.isError, preference: state?.preference ?? 'auto',
    reload: () => { void query.refetch(); }, save,
  }}>{children}</WorkspaceRegion.Provider>;
}
