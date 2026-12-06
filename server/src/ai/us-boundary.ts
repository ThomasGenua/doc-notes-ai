import { createHash } from 'node:crypto';
import { boundaryPublicState } from './boundary.js';
import type { CodingJurisdiction } from './codingJurisdiction.js';
import { resolveUsRoute, RoutingRefusal } from './us-routing.js';

export function practiceBoundary(country: CodingJurisdiction) {
  const legacy = boundaryPublicState();
  if (country !== 'US') return legacy;
  const routingIssues: string[] = [];
  const names = (['chat','transcription'] as const).map(operation => {
    try {
      const route = resolveUsRoute(country, operation)!;
      const location = 'region' in route ? route.region : new URL(route.url).host;
      return `${route.id} (${location})`;
    } catch (error) {
      if (!(error instanceof RoutingRefusal)) throw error;
      routingIssues.push(error.message);
      return 'unavailable';
    }
  });
  const gatewayHost = names.join(' / ');
  const version = createHash('sha256').update(gatewayHost).digest('hex').slice(0,16);
  return { ...legacy, gatewayHost, residesInCanada:false, acknowledged:false, defaultGateway:false,
    careDraftsEnabled:false, discrepancyDraftsEnabled:false, workbenchDraftsEnabled:false,
    consentKind:'cross-border' as const, consentNoticeVersion:'us-v1-' + version,
    consentNotice:`I obtained permission to record this visit and send encounter content for note drafting to ${names[0]} and audio for transcription to ${names[1]}.`,
    routingIssues };
}
