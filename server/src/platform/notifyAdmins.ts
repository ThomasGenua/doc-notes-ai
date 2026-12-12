import { adminPool } from '../db.js';
import { ADMIN_VERIFICATION_RECIPIENTS, mailDeliveryConfigured, sendAccountMail } from '../email/mailer.js';

export async function notifyAdminsOfVerificationSubmission(userId: string): Promise<void> {
  // Do not claim an event that has no configured delivery destination.
  if (ADMIN_VERIFICATION_RECIPIENTS.length === 0 || !mailDeliveryConfigured()) return;
  const eventKey = `verification_submitted:${userId}`;
  const claimed = await adminPool.query<{ event_key: string }>(
    `INSERT INTO public.gptdoc_admin_notification_ledger (event_key, event_type, target_user_id)
     VALUES ($1, 'verification_submitted', $2)
     ON CONFLICT (event_key) DO NOTHING
     RETURNING event_key`,
    [eventKey, userId],
  );
  if (!claimed.rows[0]) return;

  const {rows} = await adminPool.query<{email:string}>('SELECT email FROM public.users WHERE id=$1',[userId]);
  if (!rows[0]) return;
  const submittedAt = new Date().toISOString();
  for (const to of ADMIN_VERIFICATION_RECIPIENTS) {
    await sendAccountMail(to, {kind:'doctorVerificationSubmitted',accountEmail:rows[0].email,submittedAt});
  }
}
