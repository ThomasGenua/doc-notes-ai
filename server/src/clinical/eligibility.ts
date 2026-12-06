import { requireAccountCapability } from '../authz/accountCapabilities.js';
import type { Express } from 'express';
import { authenticate, requirePaidSubscription } from '../middleware.js';

/**
 * Mock eligibility checker, ported verbatim from verify-eligibility/index.ts.
 * The original's own comments say a real integration would call a clearing
 * house (Availity, Change Healthcare) or a payer's EDI 270/271 endpoint — that
 * integration was never built, so this remains a demonstration returning
 * canned data keyed on payer name. Flagged here so it isn't mistaken for a
 * real eligibility check when this is wired up to a live payer.
 */
interface EligibilityRequest {
  payerId: string;
  memberId: string;
  subscriberDob?: string;
  serviceDate?: string;
  serviceType?: string;
}

interface EligibilityResponse {
  success: boolean;
  status: 'active' | 'inactive' | 'unknown';
  planName?: string;
  memberId?: string;
  groupNumber?: string;
  effectiveDate?: string;
  copay?: Record<string, number>;
  deductible?: Record<string, number>;
  outOfPocketMax?: Record<string, number>;
  coinsurance?: number;
  priorAuthRequired?: boolean;
  error?: string;
}

const MOCK_RESPONSES: Record<string, Partial<EligibilityResponse>> = {
  BCBS: {
    status: 'active',
    planName: 'Blue Cross Blue Shield PPO',
    copay: { office: 25, specialist: 40, urgent: 75, er: 250 },
    deductible: { individual: 1500, family: 3000, remaining: 750 },
    outOfPocketMax: { individual: 6000, family: 12000, remaining: 4500 },
    coinsurance: 20,
    priorAuthRequired: false,
  },
  AETNA: {
    status: 'active',
    planName: 'Aetna HMO Select',
    copay: { office: 20, specialist: 35, urgent: 50, er: 200 },
    deductible: { individual: 1000, family: 2000, remaining: 500 },
    outOfPocketMax: { individual: 5000, family: 10000, remaining: 3500 },
    coinsurance: 15,
    priorAuthRequired: true,
  },
  UNITED: {
    status: 'active',
    planName: 'UnitedHealthcare Choice Plus',
    copay: { office: 30, specialist: 50, urgent: 100, er: 300 },
    deductible: { individual: 2000, family: 4000, remaining: 1500 },
    outOfPocketMax: { individual: 8000, family: 16000, remaining: 6000 },
    coinsurance: 25,
    priorAuthRequired: false,
  },
  MEDICARE: {
    status: 'active',
    planName: 'Medicare Part B',
    copay: { office: 0, specialist: 0, urgent: 0, er: 0 },
    deductible: { individual: 226, family: 0, remaining: 0 },
    outOfPocketMax: { individual: 0, family: 0, remaining: 0 },
    coinsurance: 20,
    priorAuthRequired: false,
  },
};

export function eligibilityRoutes(app: Express): void {
  app.post('/clinical/verify-eligibility', authenticate, requireAccountCapability('clinical'), requirePaidSubscription, async (req, res) => {
    const body = (req.body ?? {}) as EligibilityRequest;
    if (!body.payerId || !body.memberId) {
      return res
        .status(400)
        .json({ success: false, status: 'unknown', error: 'Payer ID and Member ID are required' });
    }

    const FALLBACK: Partial<EligibilityResponse> = {
      status: 'active',
      planName: 'Standard Health Plan',
      copay: { office: 25, specialist: 40, urgent: 75, er: 250 },
      deductible: { individual: 1500, family: 3000, remaining: 1000 },
      outOfPocketMax: { individual: 6000, family: 12000, remaining: 5000 },
      coinsurance: 20,
      priorAuthRequired: false,
    };

    const payerKey = Object.keys(MOCK_RESPONSES).find((key) =>
      body.payerId.toUpperCase().includes(key),
    );
    // payerKey, once found, is guaranteed present in MOCK_RESPONSES — it came
    // from Object.keys() of that same object — but noUncheckedIndexedAccess
    // can't see that correlation, hence the fallback rather than a bare `!`.
    const mock = (payerKey ? MOCK_RESPONSES[payerKey] : undefined) ?? FALLBACK;

    // The always-required fields are spread LAST and set concretely, not
    // merged from `mock`. Spreading `...mock` after them would type as
    // `string | undefined` for anything mock's Partial<> type marks
    // optional — even fields no actual mock entry sets, like effectiveDate —
    // because TypeScript widens by declared type, not by which literals are
    // reachable at runtime.
    return res.json({
      ...mock,
      success: true,
      status: mock.status ?? 'active',
      memberId: body.memberId,
      groupNumber: `GRP${Math.random().toString(36).slice(2, 9).toUpperCase()}`,
      effectiveDate: new Date(Date.now() - 365 * 86_400_000).toISOString().split('T')[0]!,
    } satisfies EligibilityResponse);
  });
}
