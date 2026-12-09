import { createContext, useContext } from 'react';
import type { RegionSource, RegionPreference, ResourceRegion } from '@/lib/workspaceRegion';
import type { ProvinceCode } from '@/lib/provinces';

interface RegionContext {
  region: ResourceRegion;
  clinicalRegion: ResourceRegion | null;
  province: ProvinceCode | null;
  source: RegionSource;
  preference: RegionPreference;
  ready: boolean;
  failed: boolean;
  reload: () => void;
  save: (preference: RegionPreference) => Promise<void>;
}

export const workspaceRegionFallback: RegionContext = {
  region: 'international', clinicalRegion: null, province: null, source: 'general', preference: 'auto',
  ready: false, failed: false, reload: () => {}, save: async () => { throw Error('Sign in to save a region.'); },
};
export const WorkspaceRegion = createContext<RegionContext>(workspaceRegionFallback);
export const useWorkspaceRegion = () => useContext(WorkspaceRegion);
