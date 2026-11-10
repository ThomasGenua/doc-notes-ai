import { describe, expect, it, vi } from 'vitest';
import {
  announcePlanRefused,
  announcePlanUsageChanged,
  newVisitRefusal,
  onPlanRefused,
  onPlanUsageChanged,
  planNotice,
  planRefusalCode,
  type PlanAccess,
} from './planAccess';

const plan = (access: Partial<PlanAccess['access']>, trial: PlanAccess['trial'] = null): PlanAccess => ({
  access: { level: 'full', reason: 'subscription', paymentDueBy: null, ...access },
  trial,
});
const trial = (notesUsed: number, noteLimit = 10, finishUntil: string | null = null) => ({
  noteLimit, notesUsed, notesLeft: Math.max(0, noteLimit - notesUsed), endedAt: finishUntil ? '2026-11-10T15:00:00.000Z' : null, finishUntil,
});

describe('a refusal for the plan', () => {
  it('is a 402 that carries one of the server\'s plan codes', () => {
    for (const code of ['subscription_required', 'trial_ended', 'subscription_inactive', 'trial_ai_allowance_used']) {
      expect(planRefusalCode(402, code)).toBe(code);
    }
  });

  it('is not the model provider running out of credit, or any other refusal', () => {
    // The gateway's own 402 passes through with no code: that is the
    // operator's bill, and a subscription offer would not fix it.
    expect(planRefusalCode(402, undefined)).toBeNull();
    expect(planRefusalCode(402, 'plan_limit_reached')).toBeNull();
    expect(planRefusalCode(403, 'trial_ended')).toBeNull();
    expect(planRefusalCode(undefined, 'trial_ended')).toBeNull();
  });
});

describe('the standing notice', () => {
  it('says nothing to a paying account or an administrator, or before the plan is known', () => {
    expect(planNotice(plan({}))).toBeNull();
    expect(planNotice(plan({ reason: 'superadmin' }))).toBeNull();
    expect(planNotice(null)).toBeNull();
    expect(planNotice(undefined)).toBeNull();
  });

  it('counts the free notes left', () => {
    expect(planNotice(plan({ reason: 'trial' }, trial(7)))).toEqual({ kind: 'trial', notesLeft: 3, noteLimit: 10 });
  });

  it('says what a used-up trial can still do, and until when', () => {
    const until = '2026-11-24T15:00:00.000Z';
    expect(planNotice(plan({ level: 'finishing', reason: 'trial_ended' }, trial(10, 10, until)))).toEqual({ kind: 'trial_finishing', finishUntil: until });
    expect(planNotice(plan({ level: 'read_only', reason: 'trial_ended' }, trial(10, 10, until)))).toEqual({ kind: 'trial_over' });
  });

  it('warns of a failed payment while access continues, and says when a subscription has ended', () => {
    expect(planNotice(plan({ paymentDueBy: '2026-11-17T15:00:00.000Z' }))).toEqual({ kind: 'payment_due', dueBy: '2026-11-17T15:00:00.000Z' });
    expect(planNotice(plan({ level: 'read_only', reason: 'lapsed' }))).toEqual({ kind: 'lapsed' });
    expect(planNotice(plan({ level: 'none', reason: 'no_plan' }))).toEqual({ kind: 'no_plan' });
  });
});

describe('whether a recording may start', () => {
  it('may when access is full, including a trial with notes left and a payment in its grace period', () => {
    expect(newVisitRefusal(plan({}))).toBeNull();
    expect(newVisitRefusal(plan({ reason: 'trial' }, trial(9)))).toBeNull();
    expect(newVisitRefusal(plan({ paymentDueBy: '2026-11-17T15:00:00.000Z' }))).toBeNull();
  });

  it('may when the plan is not known, because the server decides', () => {
    expect(newVisitRefusal(null)).toBeNull();
    expect(newVisitRefusal(undefined)).toBeNull();
  });

  it('may not once the free notes are used or the subscription has ended, and says which', () => {
    expect(newVisitRefusal(plan({ level: 'finishing', reason: 'trial_ended' }, trial(10)))).toBe('trial_ended');
    expect(newVisitRefusal(plan({ level: 'read_only', reason: 'trial_ended' }, trial(10)))).toBe('trial_ended');
    expect(newVisitRefusal(plan({ level: 'read_only', reason: 'lapsed' }))).toBe('subscription_inactive');
    expect(newVisitRefusal(plan({ level: 'none', reason: 'no_plan' }))).toBe('subscription_required');
  });
});

describe('announcements', () => {
  it('reach every listener until it stops listening, and survive one that throws', () => {
    const heard = vi.fn();
    const stop = onPlanRefused(heard);
    const stopBroken = onPlanRefused(() => { throw new Error('listener bug'); });
    announcePlanRefused({ code: 'trial_ended', acted: true });
    expect(heard).toHaveBeenCalledWith({ code: 'trial_ended', acted: true });
    stop();
    stopBroken();
    announcePlanRefused({ code: 'trial_ended', acted: true });
    expect(heard).toHaveBeenCalledTimes(1);

    const saved = vi.fn();
    const stopSaved = onPlanUsageChanged(saved);
    announcePlanUsageChanged();
    stopSaved();
    announcePlanUsageChanged();
    expect(saved).toHaveBeenCalledTimes(1);
  });
});
