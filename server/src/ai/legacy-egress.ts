import { withActor, type Actor } from '../db.js';
import { practiceCodingJurisdiction } from './practiceJurisdiction.js';
import type { CodingJurisdiction } from './codingJurisdiction.js';
import { resolveUsRoute, RoutingRefusal } from './us-routing.js';

export async function refuseLegacyEgress(actor: Actor, provider: string) {
  if (await practiceCodingJurisdiction(actor) === 'US') {
    return denyTransfer(actor, new RoutingRefusal('transfer', provider, 'This workflow has no approved US adapter. Use the configured US documentation workflow.'));
  }
}

async function denyTransfer(actor: Actor, error: RoutingRefusal): Promise<never> {
  error.log();
  await withActor(actor, tx => tx.query(
    `INSERT INTO public.audit_logs(physician_id,actor_id,table_name,action,new_values)
     VALUES ($1,$1,'us_phi_routing','view',$2::jsonb)`,
    [actor.userId, JSON.stringify({event:'transfer_refused', operation:error.operation, provider:error.provider})],
  )).catch(() => { /* The operational refusal event was emitted even if the database is unavailable. */ });
  throw error;
}

export async function routeForTransfer(actor: Actor, country: CodingJurisdiction, operation: 'chat' | 'transcription') {
  try { return resolveUsRoute(country, operation); }
  catch (error) {
    if (error instanceof RoutingRefusal) return denyTransfer(actor, error);
    throw error;
  }
}

export function unavailableProvider(actor: Actor, operation: 'chat' | 'transcription', provider: string) {
  const setting = operation === 'chat' ? 'US_PHI_CHAT_PROVIDER' : 'US_PHI_TRANSCRIBE_PROVIDER';
  return denyTransfer(actor, new RoutingRefusal(operation, provider,
    `Check ${setting}, its credentials, endpoint and model or regional service permissions. No alternate provider was contacted.`));
}
