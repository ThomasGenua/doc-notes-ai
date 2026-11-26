import { config } from '../config.js';
import { providerFromEnv, type FaxProvider } from './provider.js';

/**
 * The process-wide fax adapter, resolved once like the AI gateway.
 *
 * Kept out of routes.ts so the cron poller and the webhook ingestion share the
 * same instance. `undefined` means "not resolved yet"; `null` means "no
 * provider configured" and must stay meaningful: queued is not sent, and the
 * inbound poller reports a skip rather than "nothing arrived".
 */
let provider: FaxProvider | null | undefined;

export function faxProvider(): FaxProvider | null {
  if (provider === undefined) provider = providerFromEnv(config);
  return provider;
}

/** Test seam: lets a suite install a fake wire and restore the real one. */
export function setFaxProviderForTests(next: FaxProvider | null | undefined): void {
  provider = next;
}
