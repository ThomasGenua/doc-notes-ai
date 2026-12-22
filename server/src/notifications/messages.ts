/**
 * What a reminder email may say, and — more importantly — what it may not.
 *
 * A reminder leaves the clinic's systems and lands in an inbox that may be
 * shared, forwarded, or read over someone's shoulder. The security posture is
 * therefore deliberately boring: the email says that there is something to
 * see and where to sign in. It never says what the visit is for, who the
 * clinician is, what the patient's name is, or when the appointment is.
 *
 * `NudgeInput` is the complete set of data the renderer can see. There is no
 * patient object, no appointment, no note, no diagnosis and no provider name
 * to interpolate by mistake. The job builds one of these from identifiers and
 * links only; the test in messages.test.ts passes a deliberately leaky object
 * and asserts none of it reaches the payload.
 */

export type NudgeKind = 'visit-reminder' | 'portal-message' | 'follow-up';

export interface NudgeInput {
  kind: NudgeKind;
  portalUrl: string;
  unsubscribeUrl: string;
  /** The practice's own name, and only when the practice opted in. */
  clinicName?: string | null;
}

export interface RenderedNudge {
  subject: string;
  text: string;
}

const SUBJECT = 'GPTDoc reminder / Rappel GPTDoc';

const ENGLISH: Record<NudgeKind, string> = {
  // Not "sign in to confirm": the portal shows a visit and has nothing to
  // confirm it with, and a patient can be reminded without a portal account.
  'visit-reminder':
    'You have an upcoming visit at your clinic. Contact the clinic for the date and time, or if you need to change it. ' +
    'If you use its patient portal, you can also see the visit there:',
  'portal-message': 'You have a new message from your clinic.',
  'follow-up': 'Your clinic is waiting to book a follow-up visit with you — sign in to see the request.',
};

const FRENCH: Record<NudgeKind, string> = {
  'visit-reminder':
    'Vous avez un rendez-vous à venir à votre clinique. Communiquez avec la clinique pour en connaître la date et l’heure ou pour le modifier. ' +
    'Si vous utilisez son portail patient, vous pouvez aussi y voir le rendez-vous :',
  'portal-message': 'Vous avez un nouveau message de votre clinique.',
  'follow-up': 'Votre clinique attend de fixer un rendez-vous de suivi avec vous — connectez-vous pour voir la demande.',
};

function clinicLine(clinicName: string | null | undefined, language: 'en' | 'fr'): string | null {
  const name = clinicName?.trim();
  if (!name) return null;
  return language === 'en' ? `Clinic: ${name}` : `Clinique : ${name}`;
}

export function renderNudge(input: NudgeInput): RenderedNudge {
  const englishClinic = clinicLine(input.clinicName, 'en');
  const frenchClinic = clinicLine(input.clinicName, 'fr');

  const english = [
    ENGLISH[input.kind],
    input.portalUrl,
    ...(englishClinic ? ['', englishClinic] : []),
    '',
    `To stop these reminder emails: ${input.unsubscribeUrl}`,
  ].join('\n');

  const french = [
    FRENCH[input.kind],
    input.portalUrl,
    ...(frenchClinic ? ['', frenchClinic] : []),
    '',
    `Pour ne plus recevoir ces courriels de rappel : ${input.unsubscribeUrl}`,
  ].join('\n');

  return {
    subject: SUBJECT,
    text: `(Le français suit.)\n\n${english}\n\n—\n\n${french}`,
  };
}
