import { useRef, useState } from 'react';
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ConfirmIdentityFields } from '@/components/auth/ConfirmIdentityFields';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { api, type AccountClosing, type ApiError } from '@/lib/api/client';
import { ACCOUNT_DELETION_PROBLEMS, NO_PROOF, proofGiven, REAUTH_PROBLEMS } from '@/lib/reauth';

/** What has to be typed. The same word in every language: it is what the check compares against. */
const WORD = 'DELETE';

/**
 * Deleting the account, for good.
 *
 * The dialog says what is deleted, what is kept, and what else closes with it:
 * a subscription stops, and so does a clinic nobody else runs. An owner whose
 * clinic has other clinicians is told to hand it over first. All of it is asked
 * of the server when the dialog opens, and decided again by the server when the
 * account is deleted (server/src/account/delete.ts).
 *
 * `officeStaff`: a receptionist's account has no charts in it, and being told
 * that every patient would be deleted is not what would happen.
 */
export function DeleteAccountCard({ officeStaff = false }: { officeStaff?: boolean }) {
  const ui = useUiTranslation();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState<AccountClosing | 'asking' | 'unknown'>('asking');
  const [typed, setTyped] = useState('');
  const [proof, setProof] = useState(NO_PROOF);
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const asked = useRef(0);

  const openChange = (next: boolean) => {
    // Once it is on its way there is nothing to cancel.
    if (deleting) return;
    setOpen(next);
    setTyped('');
    setProof(NO_PROOF);
    setProblem(null);
    if (!next) return;
    const question = asked.current + 1;
    asked.current = question;
    setClosing('asking');
    void api.account.closing().then((result) => {
      if (question === asked.current) setClosing(result.data ?? 'unknown');
    });
  };

  const known = typeof closing === 'object' ? closing : null;
  const toHandOver = known?.clinics.filter((clinic) => clinic.clinicians > 0) ?? [];
  const closingClinics = known?.clinics.filter((clinic) => clinic.clinicians === 0 && clinic.staff > 0) ?? [];

  const explain = (error: ApiError): string => {
    const code = error.code ?? '';
    if (ACCOUNT_DELETION_PROBLEMS[code]) return ui(ACCOUNT_DELETION_PROBLEMS[code]);
    if (REAUTH_PROBLEMS[code]) return ui(REAUTH_PROBLEMS[code]);
    if (error.status === 401) return ui('Please sign in again to delete your account');
    return ui('Your account was not deleted. Try again, or contact support.');
  };

  const remove = async () => {
    if (typed !== WORD || deleting) return;
    setDeleting(true);
    setProblem(null);
    const result = await api.account.remove(proof);
    setDeleting(false);
    if (result.error || !result.data) {
      setProblem(explain(result.error ?? { message: '' }));
      return;
    }
    // The server says whether the uploaded files could be removed too. If not,
    // the account is gone but the files are not, and the clinician is told so.
    if (result.data.storageCleared === false) toast.warning(ui('Your account was deleted, but some stored files could not be removed. Contact support to have them removed.'));
    else if (result.data.subscriptionCancelled) toast.success(ui('Your account is deleted and your subscription is cancelled. Your card will not be charged again.'));
    else toast.success(ui('Account deleted successfully'));
    await signOut();
    navigate('/');
  };

  return (
    <Card className="border-destructive/50">
      <CardHeader className="bg-destructive/5">
        <CardTitle className="flex items-center gap-2 text-destructive">
          <Trash2 className="h-5 w-5" aria-hidden />
          {ui('Danger Zone')}
        </CardTitle>
        <CardDescription>{ui('Irreversible actions that permanently affect your account')}</CardDescription>
      </CardHeader>
      <CardContent className="pt-6">
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
          <h4 className="mb-2 font-medium text-foreground">{ui('Delete Account')}</h4>
          <p className="mb-4 text-sm text-muted-foreground">
            {ui(officeStaff
              ? 'Permanently delete your account and your place in the clinic. This action cannot be undone. The clinic’s patients and visits are not affected.'
              : 'Permanently delete your account, every patient chart in it and the files you uploaded. This action cannot be undone. The confirmation lists what is deleted and what is kept.')}
          </p>

          <AlertDialog open={open} onOpenChange={openChange}>
            <AlertDialogTrigger asChild>
              <Button variant="destructive"><Trash2 className="mr-2 h-4 w-4" aria-hidden />{ui('Delete My Account')}</Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
              <AlertDialogHeader>
                <AlertDialogTitle className="flex items-center gap-2 text-destructive">
                  <AlertTriangle className="h-5 w-5" aria-hidden />
                  {ui('Are you absolutely sure?')}
                </AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-4 text-left">
                    {officeStaff ? (
                      <p>
                        <strong>{ui('This action cannot be undone.')}</strong>{' '}
                        {ui('This permanently deletes your profile, your sign-in and your place in the clinic. What you booked and changed stays in each clinician’s audit log.')}
                      </p>
                    ) : (
                      <>
                        <p>
                          <strong>{ui('This action cannot be undone.')}</strong>{' '}
                          {ui('This permanently deletes your account and the following from our servers:')}
                        </p>
                        <ul className="list-inside list-disc space-y-1 text-sm">
                          <li>{ui('Your profile and sign-in')}</li>
                          <li>{ui('Every patient chart: history, notes (including signed notes), letters, referrals, pre-visit briefs, vitals, prescriptions, lab orders and results, immunizations, appointments, forms and documents')}</li>
                          <li>{ui('Clinic tools: tasks and handoffs, patient intake reports, results follow-up, form drafts and the blank forms you published')}</li>
                          <li>{ui('Tasks and reminders, messages, scribe workspaces and phrases, templates and favourites')}</li>
                          <li>{ui('OHIP claims and batches, EMR hand-off records, fax records, lab interface messages, superbills and patient payments')}</li>
                          <li>{ui('The files you uploaded: documents, photos and recordings')}</li>
                        </ul>
                        <p className="text-sm">
                          <strong>{ui('Kept:')}</strong>{' '}
                          {ui('The audit log (who opened or changed records) is kept, as are sign-in records and consent and merge history; none of these hold chart content. Records from tools outside the pilot (care plans, flowsheets, medication reconciliations, billing claims and remittances, and AI request logs) are not removed automatically. Contact support to have those removed.')}
                        </p>
                      </>
                    )}
                    {closing === 'unknown' && <p className="text-sm">{ui('If you pay for a subscription, it is cancelled too.')}</p>}
                    {known?.paying && <p className="text-sm font-medium text-foreground">{ui('Your subscription is cancelled too, and your card is not charged again.')}</p>}
                    {closingClinics.map((clinic) => (
                      <p key={clinic.id} className="text-sm font-medium text-foreground">
                        {ui('{clinic} closes with your account. Its office staff can no longer open the front desk.', { clinic: clinic.name })}
                      </p>
                    ))}
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>

              {toHandOver.length > 0 ? (
                <div role="alert" className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                  {toHandOver.map((clinic) => (
                    <p key={clinic.id}>{ui('You own {clinic}, and other clinicians work in it. On the Subscription screen, make one of them its owner, then delete your account.', { clinic: clinic.name })}</p>
                  ))}
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Typing the word is this browser checking itself: it stops the
                      wrong button being clicked. What makes the deletion safe is
                      the credential below, which the server checks. */}
                  <div className="space-y-2">
                    <Label htmlFor="delete-confirm" className="text-foreground">{ui('Type {word} to confirm:', { word: WORD })}</Label>
                    <Input id="delete-confirm" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder={WORD} autoComplete="off" />
                  </div>
                  <ConfirmIdentityFields id="delete" proof={proof} onChange={setProof} />
                </div>
              )}
              {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}

              <AlertDialogFooter>
                <AlertDialogCancel disabled={deleting}>{ui('Cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  // At least one credential, not a guess about which: an empty
                  // submit would spend one of three attempts an hour on a
                  // message this page could have given for free.
                  disabled={typed !== WORD || !proofGiven(proof) || deleting || toHandOver.length > 0}
                  onClick={(event) => { event.preventDefault(); void remove(); }}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  {deleting
                    ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />{ui('Deleting...')}</>
                    : <><Trash2 className="mr-2 h-4 w-4" aria-hidden />{ui('Delete Account Permanently')}</>}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </CardContent>
    </Card>
  );
}
