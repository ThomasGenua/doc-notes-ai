import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderNudge, type NudgeInput } from './messages.js';

/**
 * The email is allowed to say that there is something to see. It is not
 * allowed to say what, when, or with whom.
 *
 * These assertions are on the finished payload, not on the inputs: a future
 * change that started interpolating an appointment or a chart row would have
 * to pass through this test to ship.
 */

const portalUrl = 'https://clinic.example.test/portal';
const unsubscribeUrl = 'https://clinic.example.test/notifications/unsubscribe?token=v1.opaque';

describe('reminder email payload', () => {
  it('says only that a visit is coming and where to sign in', () => {
    const mail = renderNudge({ kind: 'visit-reminder', portalUrl, unsubscribeUrl });
    assert.match(mail.subject, /reminder/i);
    assert.match(mail.text, /You have an upcoming visit at your clinic\. Contact the clinic for the date and time/);
    // Nothing on the portal confirms a visit, so the email must not ask for it.
    assert.doesNotMatch(mail.text, /confirm/i);
    assert.match(mail.text, /Vous avez un rendez-vous à venir/);
    assert.match(mail.text, /https:\/\/clinic\.example\.test\/portal/);
    assert.match(mail.text, /\/notifications\/unsubscribe\?token=/);
  });

  it('says a message exists without naming its subject or content', () => {
    const mail = renderNudge({ kind: 'portal-message', portalUrl, unsubscribeUrl });
    assert.match(mail.text, /You have a new message from your clinic\./);
    assert.match(mail.text, /Vous avez un nouveau message de votre clinique\./);
  });

  it('says a follow-up needs booking without naming a window or a clinician', () => {
    const mail = renderNudge({ kind: 'follow-up', portalUrl, unsubscribeUrl });
    assert.match(mail.text, /waiting to book a follow-up visit/);
    assert.match(mail.text, /attend de fixer un rendez-vous de suivi/);
  });

  it('omits the clinic name unless the practice opted in', () => {
    const without = renderNudge({ kind: 'visit-reminder', portalUrl, unsubscribeUrl });
    assert.doesNotMatch(without.text, /Clinic:/);
    assert.doesNotMatch(without.text, /Clinique :/);

    const withName = renderNudge({
      kind: 'visit-reminder',
      portalUrl,
      unsubscribeUrl,
      clinicName: 'Synthetic Clinic',
    });
    assert.match(withName.text, /Clinic: Synthetic Clinic/);
    assert.match(withName.text, /Clinique : Synthetic Clinic/);
  });

  it('cannot carry clinical fields even when the caller passes them', () => {
    // The job never builds this object. The test does, to prove the renderer's
    // allowlist is the thing keeping the payload safe rather than the caller's
    // discipline.
    const leaky = {
      kind: 'visit-reminder',
      portalUrl,
      unsubscribeUrl,
      clinicName: null,
      patientName: 'Synthetic Patient',
      visitReason: 'Synthetic confidential reason',
      providerName: 'Dr Synthetic Provider',
      diagnosis: 'Synthetic diagnosis',
      appointmentTime: '2026-01-01T09:00:00.000Z',
      messageBody: 'Synthetic message body',
      medication: 'Synthetic medication',
    } as unknown as NudgeInput;

    const mail = renderNudge(leaky);
    for (const value of [
      'Synthetic Patient',
      'Synthetic confidential reason',
      'Dr Synthetic Provider',
      'Synthetic diagnosis',
      '2026-01-01T09:00:00.000Z',
      'Synthetic message body',
      'Synthetic medication',
    ]) {
      assert.equal(mail.text.includes(value), false, `payload leaked ${value}`);
      assert.equal(mail.subject.includes(value), false, `subject leaked ${value}`);
    }
  });
});
