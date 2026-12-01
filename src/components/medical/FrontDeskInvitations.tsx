import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import { api, type FrontDeskInvitation } from '@/lib/api/client';
import { formatUiInstantDate } from '@/lib/clinicTime';
import { forgetPendingInvitation } from '@/lib/pendingInvitation';

/** What the server refuses an answer for, by its code, in words the person can act on. */
const INVITATION_REFUSALS = {
  invitation_closed: 'This invitation has expired, was withdrawn or was already answered. Ask the clinic for a new one.',
  already_member: 'This account is already a member of that clinic.',
  invitation_not_found: 'This invitation is not for this account. Sign in with the email address it was sent to.',
} as const;
type RefusalCode = keyof typeof INVITATION_REFUSALS;
const isRefusalCode = (code: string | undefined): code is RefusalCode => !!code && code in INVITATION_REFUSALS;

/**
 * Office staff invitations waiting for this account, answered at the front
 * desk, where the work they open is.
 *
 * Said before the answer: what office staff can do, and what they never see.
 * Accepting goes through the same database function as the dashboard's
 * invitations (verified address, expiry, an inviter still allowed to invite).
 */
export function FrontDeskInvitations({ invitations, onAnswered }: { invitations: FrontDeskInvitation[]; onAnswered: () => void }) {
  return <>{invitations.map((invitation) => <InvitationCard key={invitation.id} invitation={invitation} onAnswered={onAnswered} />)}</>;
}

function InvitationCard({ invitation, onAnswered }: { invitation: FrontDeskInvitation; onAnswered: () => void }) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const answer = async (choice: 'accept' | 'decline') => {
    setBusy(true);
    setRefusal(null);
    const result = await api.frontDesk.answerInvitation(invitation.id, choice).catch(() => null);
    setBusy(false);
    if (!result || result.error) {
      const code = result?.error?.code;
      setRefusal(isRefusalCode(code) ? ui(INVITATION_REFUSALS[code]) : ui('The invitation could not be answered. Try again.'));
      return;
    }
    forgetPendingInvitation();
    if (choice === 'accept') toast.success(ui('You joined {clinic} as office staff.', { clinic: invitation.practiceName }));
    else toast.success(ui('Invitation declined.'));
    onAnswered();
  };

  return (
    <Card aria-label={ui('Invitation to {clinic}', { clinic: invitation.practiceName })}>
      <CardHeader>
        <CardTitle className="text-base">{ui('Join {clinic} as office staff', { clinic: invitation.practiceName })}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>
          {ui('{sender} invited you to the clinic’s front desk. The invitation expires on {date}.', {
            sender: invitation.senderEmail,
            date: formatUiInstantDate(invitation.expiresAt, language),
          })}
        </p>
        <p className="text-muted-foreground">
          {ui('As office staff you run the schedules of the clinicians there who allow it: the day’s visits, booking, check-in, and patients’ contact details. You never see notes or anything clinical, and each clinician can see what you looked at and changed.')}
        </p>
        {refusal && <p role="alert" className="text-destructive">{refusal}</p>}
        {declining ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="w-full">{ui('Decline this invitation? The clinic will have to send a new one.')}</p>
            <Button variant="destructive" disabled={busy} onClick={() => void answer('decline')}>{ui('Yes, decline')}</Button>
            <Button variant="outline" disabled={busy} onClick={() => setDeclining(false)}>{ui('Keep the invitation')}</Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void answer('accept')}>{ui(busy ? 'Saving…' : 'Accept invitation')}</Button>
            <Button variant="outline" disabled={busy} onClick={() => setDeclining(true)}>{ui('Decline')}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
