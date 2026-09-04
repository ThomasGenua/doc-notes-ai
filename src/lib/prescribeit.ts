/**
 * PrescribeIT, stated plainly.
 *
 * Electronic prescribing in Canada runs through PrescribeIT, operated by
 * Canada Health Infoway, and a system joins it by becoming (or integrating
 * with) a conformed vendor under contract — onboarding, conformance testing
 * and an agreement with Infoway. None of that can be done from inside this
 * codebase, so there is no transport here and the status below says so.
 *
 * This module exists so the prescription screen can offer the button doctors
 * look for, wired to the truth instead of a mock: the adapter interface is
 * the shape a future integration fills in, and until then the interim path
 * is print, or fax through the clinic's contracted fax line (/fax/send),
 * which many Ontario pharmacies still accept as the primary channel.
 */

export interface PrescribeItAdapter {
  readonly status: 'not_onboarded' | 'connected';
  /** Filled in by a real integration; absent until one exists. */
  send?(prescriptionId: string): Promise<{ ok: boolean; error?: string }>;
}

export const prescribeIt: PrescribeItAdapter = {
  status: 'not_onboarded',
};

export const PRESCRIBEIT_EXPLANATION =
  'Electronic prescribing runs through PrescribeIT (Canada Health Infoway). ' +
  'Joining requires vendor onboarding, conformance testing and an Infoway agreement — ' +
  'not a setting in this app. Until that exists, print the prescription or fax it ' +
  'to the pharmacy through the clinic\'s contracted fax provider.';
