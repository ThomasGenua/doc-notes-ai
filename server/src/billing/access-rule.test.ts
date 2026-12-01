import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { accessRefusal, decideAccess, TRIAL_FINISHING_DAYS, type AccessFacts } from './access-rule.js';

const NOW = new Date('2026-11-10T15:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

function facts(over: Partial<AccessFacts> = {}): AccessFacts {
  return {
    platformRole: 'doctor',
    subscription: null,
    trialNoteLimit: 10,
    pastDueGraceDays: 7,
    notesUsed: 0,
    capReachedAt: null,
    now: NOW,
    ...over,
  };
}
const subscription = (status: string, planKey = 'pro_monthly', currentPeriodStart: Date | null = daysAgo(3)) =>
  ({ status, planKey, currentPeriodStart });

describe('what an account may do', () => {
  it('gives a paid subscription full access, whatever the trial ledger says', () => {
    const access = decideAccess(facts({ subscription: subscription('active'), notesUsed: 500 }));
    assert.deepEqual(access, { level: 'full', reason: 'subscription', trial: null, paymentDueBy: null });
  });

  it('keeps an existing annual subscriber on full access after annual stops being sold', () => {
    const access = decideAccess(facts({ subscription: subscription('active', 'pro_yearly'), notesUsed: 500 }));
    assert.deepEqual(access, { level: 'full', reason: 'subscription', trial: null, paymentDueBy: null });
  });

  it('gives a seat on a paid clinic plan full access, even after the trial and a lapsed plan of its own', () => {
    const seat = subscription('active', 'clinic_monthly');
    assert.deepEqual(
      decideAccess(facts({ clinicSeat: seat, notesUsed: 10, capReachedAt: daysAgo(90), trialNoteLimit: 0 })),
      { level: 'full', reason: 'clinic', trial: null, paymentDueBy: null },
    );
    assert.equal(decideAccess(facts({ clinicSeat: seat, subscription: subscription('canceled') })).reason, 'clinic');
    // The account's own paid plan is still the one it is shown.
    assert.equal(decideAccess(facts({ clinicSeat: seat, subscription: subscription('active') })).reason, 'subscription');
  });

  it('keeps a clinic seat through the grace period of a failed clinic renewal, without a payment date for the member', () => {
    const inGrace = decideAccess(facts({ clinicSeat: subscription('past_due', 'clinic_monthly', daysAgo(3)) }));
    assert.deepEqual(inGrace, { level: 'full', reason: 'clinic', trial: null, paymentDueBy: null });
    const pastGrace = decideAccess(facts({ clinicSeat: subscription('past_due', 'clinic_monthly', daysAgo(8)), notesUsed: 10, capReachedAt: daysAgo(90) }));
    assert.equal(pastGrace.reason, 'trial_ended');
  });

  it('gives nothing for an ended clinic plan, or a seat on a plan that is not the clinic plan', () => {
    assert.equal(decideAccess(facts({ clinicSeat: subscription('canceled', 'clinic_monthly') })).reason, 'trial');
    assert.equal(decideAccess(facts({ clinicSeat: subscription('active', 'pro_monthly') })).reason, 'trial');
  });

  it('gives a platform administrator full access without a plan', () => {
    assert.equal(decideAccess(facts({ platformRole: 'superadmin', trialNoteLimit: 0 })).level, 'full');
  });

  it('gives a new account its free notes and counts them down', () => {
    const fresh = decideAccess(facts());
    assert.equal(fresh.level, 'full');
    assert.equal(fresh.reason, 'trial');
    assert.deepEqual(fresh.trial, { noteLimit: 10, notesUsed: 0, notesLeft: 10, endedAt: null, finishUntil: null });
    assert.equal(decideAccess(facts({ notesUsed: 9 })).trial?.notesLeft, 1);
  });

  it('lets a used-up trial finish what it started for two weeks, then only read', () => {
    const justEnded = decideAccess(facts({ notesUsed: 10, capReachedAt: daysAgo(1) }));
    assert.equal(justEnded.level, 'finishing');
    assert.equal(justEnded.reason, 'trial_ended');
    assert.equal(justEnded.trial?.notesLeft, 0);
    assert.equal(justEnded.trial?.endedAt, daysAgo(1).toISOString());
    assert.equal(justEnded.trial?.finishUntil, daysAgo(1 - TRIAL_FINISHING_DAYS).toISOString());

    assert.equal(decideAccess(facts({ notesUsed: 10, capReachedAt: daysAgo(TRIAL_FINISHING_DAYS - 1) })).level, 'finishing');
    assert.equal(decideAccess(facts({ notesUsed: 10, capReachedAt: daysAgo(TRIAL_FINISHING_DAYS) })).level, 'read_only');
    assert.equal(decideAccess(facts({ notesUsed: 12, capReachedAt: daysAgo(90) })).level, 'read_only');
  });

  it('reads a cap with no date as reached now, so finishing work is not stranded', () => {
    const access = decideAccess(facts({ notesUsed: 10, capReachedAt: null }));
    assert.equal(access.level, 'finishing');
    assert.equal(access.trial?.endedAt, NOW.toISOString());
  });

  it('refuses an account with no plan when no trial is on offer', () => {
    assert.deepEqual(decideAccess(facts({ trialNoteLimit: 0 })), {
      level: 'none', reason: 'no_plan', trial: null, paymentDueBy: null,
    });
  });

  it('keeps a subscriber working through a failed renewal for the grace period, and no longer', () => {
    const inGrace = decideAccess(facts({ subscription: subscription('past_due', 'pro_yearly', daysAgo(3)) }));
    assert.equal(inGrace.level, 'full');
    assert.equal(inGrace.reason, 'subscription');
    assert.equal(inGrace.paymentDueBy, daysAgo(3 - 7).toISOString());

    const after = decideAccess(facts({ subscription: subscription('past_due', 'pro_yearly', daysAgo(7)) }));
    assert.deepEqual(after, { level: 'read_only', reason: 'lapsed', trial: null, paymentDueBy: null });
  });

  it('ends access at the first failed payment when the grace period is turned off or cannot be dated', () => {
    assert.equal(decideAccess(facts({ pastDueGraceDays: 0, subscription: subscription('past_due') })).level, 'read_only');
    assert.equal(decideAccess(facts({ subscription: subscription('past_due', 'pro_monthly', null) })).level, 'read_only');
  });

  it('leaves a subscription that has ended able to read and nothing else, with no second trial', () => {
    for (const status of ['canceled', 'unpaid', 'paused']) {
      const access = decideAccess(facts({ subscription: subscription(status) }));
      assert.deepEqual(access, { level: 'read_only', reason: 'lapsed', trial: null, paymentDueBy: null }, status);
    }
  });

  it('does not count a checkout that was never paid for as a subscription', () => {
    for (const status of ['incomplete', 'incomplete_expired']) {
      assert.equal(decideAccess(facts({ subscription: subscription(status) })).reason, 'trial', status);
      assert.equal(decideAccess(facts({ subscription: subscription(status), trialNoteLimit: 0 })).reason, 'no_plan', status);
    }
  });

  it('ignores a row for a plan that is not sold', () => {
    // The retired free plan: the table's own default for a row with no plan.
    assert.equal(decideAccess(facts({ subscription: subscription('active', 'free') })).reason, 'trial');
    assert.equal(decideAccess(facts({ subscription: subscription('active', 'free'), trialNoteLimit: 0 })).level, 'none');
  });

  it('tells a refused request which of these it is', () => {
    assert.equal(accessRefusal({ reason: 'trial_ended' }).code, 'trial_ended');
    assert.equal(accessRefusal({ reason: 'lapsed' }).code, 'subscription_inactive');
    assert.deepEqual(accessRefusal({ reason: 'no_plan' }), {
      code: 'subscription_required',
      error: 'An active GPTDoc subscription is required.',
    });
  });
});
