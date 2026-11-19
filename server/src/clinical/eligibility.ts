import type { Express } from 'express';
import { authenticate, requirePaidSubscription } from '../middleware.js';
import { config } from '../config.js';

/**
 * Insurance eligibility verification.
 *
 * This route used to be a "mock eligibility checker": it invented copays,
 * deductibles, coinsurance and a random group number keyed off the payer-name
 * string, and returned `success: true` for all of it. That was a fabricated
 * answer to "is this member covered?" presented to a paid clinician as fact,
 * and it is gone. A member's coverage can only come from a real EDI 270/271
 * clearinghouse (Availity, Change Healthcare, …), and until one is contracted
 * and its adapter built there is no truthful answer, so the route refuses
 * rather than inventing one.
 *
 * The config flag `ELIGIBILITY_CLEARINGHOUSE_URL` is the future gate: with it
 * set AND an adapter built, this route would call the clearinghouse and return
 * only what the payer actually returned. Neither exists yet, so both the
 * unconfigured and the configured-but-unimplemented cases answer honestly and
 * never with `success: true`.
 */
interface EligibilityRequest {
  payerId: string;
  memberId: string;
  subscriberDob?: string;
  serviceDate?: string;
  serviceType?: string;
}

export function eligibilityRoutes(app: Express): void {
  app.post('/clinical/verify-eligibility', authenticate, requirePaidSubscription, async (req, res) => {
    const body = (req.body ?? {}) as EligibilityRequest;
    if (!body.payerId || !body.memberId) {
      return res
        .status(400)
        .json({ success: false, status: 'unknown', error: 'Payer ID and Member ID are required' });
    }

    // No clearinghouse configured: the one honest answer is "we cannot verify
    // this", which must never read as coverage or a denial of it. status is
    // 'unknown', not 'active'/'inactive', so the front desk cannot quote a
    // copay or bill against a number this server did not receive.
    if (!config.ELIGIBILITY_CLEARINGHOUSE_URL) {
      return res.status(503).json({
        success: false,
        status: 'unknown',
        error:
          'No insurance clearinghouse is configured — eligibility cannot be verified. ' +
          'Configure ELIGIBILITY_CLEARINGHOUSE_URL before quoting or billing.',
      });
    }

    // A URL is set but no adapter exists to speak EDI 270/271 to it. Still not
    // a success, and still no fabricated coverage. This is the insertion point
    // for the real clearinghouse call; until it exists the route stays honest.
    return res.status(501).json({
      success: false,
      status: 'unknown',
      error:
        'A clearinghouse is configured but the EDI 270/271 adapter is not implemented yet — ' +
        'eligibility could not be verified.',
    });
  });
}
