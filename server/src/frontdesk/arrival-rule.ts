/**
 * Where an account starts when it opens GPTDoc: the clinician's workspace, or
 * the front desk.
 *
 * Office staff sign up like anybody else, and every account used to be walked
 * through the clinician's setup (specialty, licence, note style), offered a
 * clinician's plan and shown a dashboard that asks them to add their first
 * patient: a chart of their own, which office staff must not keep. The front
 * desk is where their work is.
 *
 * The workspace wins whenever there is any sign of a clinician: a finished
 * scribe setup, a clinician's place in a practice, or patients and notes of the
 * account's own. Sending a clinician away from their own charts would be far
 * worse than showing a receptionist the setup screen, so the front desk is
 * chosen only when nothing points the other way.
 */

export interface ArrivalFacts {
  /** The scribe setup was saved as completed. */
  setupCompleted: boolean;
  /** Active memberships as a practice's owner, admin or provider. */
  clinicianRoles: number;
  /** Patients or notes this account keeps. */
  ownsRecords: boolean;
  /** Active memberships as a practice's office staff. */
  staffRoles: number;
  /**
   * Office staff memberships that have ended (the owner removed them). The
   * account was made for the front desk, which says it is no longer staff,
   * rather than the clinician's setup.
   */
  formerStaffRoles: number;
  /** Open invitations to this account's verified address, as office staff. */
  staffInvitations: number;
  /** Open invitations to this account's verified address, in any other role. */
  otherInvitations: number;
}

export type Arrival = 'front-desk' | 'workspace';

export function arrivalFor(facts: ArrivalFacts): Arrival {
  if (facts.setupCompleted || facts.clinicianRoles > 0 || facts.ownsRecords) return 'workspace';
  if (facts.staffRoles > 0 || facts.formerStaffRoles > 0) return 'front-desk';
  // Invited as staff and as nothing else: the front desk shows the invitation.
  // Invited as a clinician too, the dashboard is where both are answered.
  if (facts.staffInvitations > 0 && facts.otherInvitations === 0) return 'front-desk';
  return 'workspace';
}
