import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '@/hooks/useAuth';
import { DesktopProvider } from '@/components/DesktopProvider';
import { WorkspaceRegionProvider } from './WorkspaceRegionProvider';
import { CountryProvider } from '@/hooks/useCountry';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/toaster';
import { Toaster as Sonner } from '@/components/ui/sonner';
import { RateLimitNotice } from '@/components/RateLimitNotice';
import { UnsavedWorkGuard } from '@/components/UnsavedWorkGuard';
import { DeploymentUpdateNotice } from '@/components/DeploymentUpdateNotice';

import { PracticeJurisdictionProvider } from '@/hooks/usePracticeJurisdiction';

const client = new QueryClient();
export default function ClinicalProviders() {
  return <QueryClientProvider client={client}><AuthProvider><DesktopProvider><PracticeJurisdictionProvider><CountryProvider><WorkspaceRegionProvider><TooltipProvider>
    <Toaster /><Sonner /><RateLimitNotice /><UnsavedWorkGuard /><DeploymentUpdateNotice />
    <Suspense fallback={<p role="status" className="p-8">Loading your workspace…</p>}><Outlet /></Suspense>
  </TooltipProvider></WorkspaceRegionProvider></CountryProvider></PracticeJurisdictionProvider></DesktopProvider></AuthProvider></QueryClientProvider>;
}
