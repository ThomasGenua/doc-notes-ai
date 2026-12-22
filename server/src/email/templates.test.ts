import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

/**
 * The account emails, in English and then in French.
 *
 * They were English only: the first thing a clinician who signed up in French
 * received. The server does not know which language someone reads when it
 * sends these — they are asked for before anyone is signed in — so each
 * carries both, and each half carries the link.
 */

describe('account emails', () => {
  let templates: typeof import('./mailer.js').templates;
  let accountMail: typeof import('./mailer.js').accountMail;

  before(async () => {
    // mailer.ts reads config.ts, which validates the environment at import.
    // Nothing here connects to anything; these only have to be well-formed.
    process.env.DATABASE_URL ??= 'postgres://user:pw@localhost:5432/db';
    process.env.JWT_SIGNING_KEY ??= 'a-signing-key-that-is-at-least-32-bytes-long';
    ({ templates, accountMail } = await import('./mailer.js'));
  });

  it('constructs token mail from permitted inputs and rejects US clinical recipients before transport', async () => {
    const { sendClinicalMail } = await import('./mailer.js');
    const to='clinician@example.test';
    const token='A'.repeat(43);
    for (const kind of ['passwordReset','verifyEmail','magicLink'] as const) {
      const input={kind,token,text:'synthetic note',subject:'synthetic subject'};
      const mail=accountMail(to,input);
      assert.match(mail.text,new RegExp(token));
      assert.doesNotMatch(JSON.stringify(mail),/synthetic/);
    }
    assert.throws(()=>accountMail(to,{kind:'magicLink',token:'clinical free text'}));
    const notice={kind:'accountSuspended' as const,accountEmail:to,reason:'synthetic clinical reason'};
    assert.doesNotMatch(accountMail(to,{...notice,country:'US'}).text,/synthetic clinical reason/);
    assert.match(accountMail(to,{...notice,country:'CA'}).text,/synthetic clinical reason/);
    await assert.rejects(sendClinicalMail({to:'patient@example.test',subject:'fixture',text:'fixture'},'US'),/unavailable/);
  });

  const cases = [
    { name: 'verification', build: () => templates.verifyEmail('tok-v'), mode: 'verify', token: 'tok-v', english: /Confirm your email address/, french: /Confirmez votre adresse courriel/ },
    { name: 'password reset', build: () => templates.passwordReset('tok-r'), mode: 'reset', token: 'tok-r', english: /choose a new password/, french: /choisir un nouveau mot de passe/ },
    { name: 'finished sign-up', build: () => templates.finishSignUp('tok-f'), mode: 'reset', token: 'tok-f', english: /Choose a password to finish/, french: /Choisissez un mot de passe pour terminer/ },
    { name: 'sign-in link', build: () => templates.magicLink('tok-m'), mode: 'magic', token: 'tok-m', english: /Sign in with this link/, french: /Connectez-vous avec ce lien/ },
  ];

  for (const c of cases) {
    it(`says the ${c.name} in English, then in French, with the link in each`, () => {
      const mail = c.build();
      assert.match(mail.subject, /GPTDoc .*\/ .*GPTDoc/);
      assert.ok(mail.text.startsWith('(Le français suit.)'), 'a French reader is told where their half is');
      const english = mail.text.search(c.english);
      const french = mail.text.search(c.french);
      assert.ok(english > 0 && french > english, 'English first, then French');
      const link = `/auth?mode=${c.mode}&token=${c.token}`;
      const first = mail.text.indexOf(link);
      assert.ok(first > english && first < french, 'the link is in the English half');
      assert.ok(mail.text.indexOf(link, first + 1) > french, 'and again in the French half');
    });
  }

  it('tells a clinic’s new owner what is theirs now, and does not put the clinic’s own words under our name', () => {
    const mail = accountMail('new-owner@example.test', { kind: 'clinicOwner' });
    assert.match(mail.subject, /GPTDoc .*\/ .*GPTDoc/);
    assert.match(mail.text, /previous owner’s card[\s\S]*carte de l’ancien propriétaire/);
  });

  it('tells an address that already has an account how to get into it, in both languages', () => {
    const mail = accountMail('here-already@example.test', { kind: 'accountExists' });
    assert.match(mail.subject, /GPTDoc .*\/ .*GPTDoc/);
    assert.match(mail.text, /already has an account[\s\S]*a déjà un compte/);
    assert.equal(mail.text.match(/\/auth\n/g)?.length, 2, 'the way in, once in each half');
    assert.doesNotMatch(mail.text, /token=/, 'nothing in it opens the account');
  });

  it('keeps the expiry the same in both languages', () => {
    assert.match(templates.verifyEmail('t').text, /expires in 24 hours[\s\S]*expire dans 24 heures/);
    assert.match(templates.finishSignUp('t').text, /expires in 24 hours[\s\S]*expire dans 24 heures/);
    assert.match(templates.passwordReset('t').text, /expires in 60 minutes[\s\S]*expire dans 60 minutes/);
    assert.match(templates.magicLink('t').text, /expires in 15 minutes[\s\S]*expire dans 15 minutes/);
  });
});
