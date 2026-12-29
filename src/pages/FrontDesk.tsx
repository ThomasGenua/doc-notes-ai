import { practiceFeatures } from '@/lib/jurisdiction';
import { Fragment, lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { DeskContacts } from '@/components/medical/DeskContacts';
import { ReceptionRequests } from '@/components/medical/ReceptionRequests';
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, ConciergeBell, Loader2, LogOut, Plus, Search, Shield } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { LanguageToggle } from '@/components/LanguageToggle';
import {FillCancellation,ShortNoticePreference} from '@/components/medical/CancellationDesk';
import { IdleSignOut } from '@/components/auth/IdleSignOut';
import {DeskFollowupQueue} from '@/components/medical/DeskFollowupQueue';
import { FrontDeskInvitations } from '@/components/medical/FrontDeskInvitations';
import { useAuth } from '@/hooks/useAuth';
import { useDeskDay } from '@/hooks/useDeskDay';
import { useUiLanguage, useUiTranslation } from '@/hooks/useUiTranslation';
import {
  api,
  type ApiError,
  type FrontDeskAccount,
  type FrontDeskContact,
  type FrontDeskOverview,
  type FrontDeskPatient,
  type FrontDeskVisit,
} from '@/lib/api/client';
import { clinicAppointmentTime, formatClinicTime, formatUiCalendarDate, formatUiClinicTime } from '@/lib/clinicTime';
import { usDate, validNanp } from '@/lib/usFormats';
import { validateHealthCard } from '@/lib/healthCard';
import {
  DESK_ACTION_LABELS,
  DESK_ACTION_STATUS,
  DESK_REFUSALS,
  deskActions,
  deskClosed,
  nextFreeTime,
  STAFF_SEAT_MESSAGES,
  shiftDay,
  DESK_VISIT_DURATIONS,
  DESK_VISIT_STATUS_LABELS,
  DESK_VISIT_TYPE_LABELS,
  DESK_VISIT_TYPES,
  visitsByClinician,
  type DeskAction,
} from '@/lib/officeStaff';
import { PROVINCES } from '@/lib/provinces';
import { rememberInvitationLink } from '@/lib/pendingInvitation';

/**
 * The front desk: a clinic's office staff, with a paid seat, running the
 * schedules of the clinicians who opened them.
 *
 * The day's visits for each of those clinicians, booking, confirming, checking
 * in, moving and cancelling visits, finding and registering patients, and
 * correcting a patient's contact details. Nothing clinical: the server sends no
 * note, recording, prescription, result, allergy, history or visit note to
 * this page, and records every look and change against the clinician.
 */

type Loaded<T> = { state: 'loading' } | { state: 'failed'; message: string; code?: string } | { state: 'ready'; value: T };

// The account's own security, for office staff who have no clinician's app to
// find it in: password, two-factor, sessions. Loaded only when opened.
const SecuritySettingsView = lazy(() => import('@/components/medical/SecuritySettingsView').then((m) => ({ default: m.SecuritySettingsView })));

const today = () => formatClinicTime(new Date(), 'yyyy-MM-dd');
/** A yyyy-MM-dd day as the Date the clinic time helpers read (its local calendar fields). */
const dayDate = (day: string) => new Date(`${day}T12:00:00`);

/**
 * What the server refused, in the reader's language. A failure with no reason
 * of its own (the connection, the server) is said in the caller's words.
 */
function refusal(ui: ReturnType<typeof useUiTranslation>, error: ApiError | null | undefined, otherwise: string): string {
  const code = error?.code ?? '';
  return DESK_REFUSALS[code] ? ui(DESK_REFUSALS[code]) : otherwise;
}

function accessRefused(error: ApiError | null) {
  return deskClosed(error) || error?.code === 'clinician_not_shared';
}

export default function FrontDesk() {
  const ui = useUiTranslation();
  const { user, loading: authLoading, signOut } = useAuth();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const showingSecurity = searchParams.get('view') === 'security';
  const [practiceId, setPracticeId] = useState<string | undefined>();
  const [overview, setOverview] = useState<Loaded<FrontDeskOverview>>({ state: 'loading' });
  // Where this account starts, and the office staff invitations waiting for it.
  const [account, setAccount] = useState<Loaded<FrontDeskAccount>>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const again = useCallback(() => {
    setOverview({ state: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  // The tab says which of a receptionist's tabs this is.
  const title = `${ui('Front desk')} — GPTDoc`;
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => { document.title = before; };
  }, [title]);

  const userId = user?.id ?? null;
  useEffect(() => {
    if (!userId) return;
    let active = true;
    setOverview({ state: 'loading' });
    void api.frontDesk.overview(practiceId).then((result) => {
      if (!active) return;
      setOverview(result.error || !result.data
        ? { state: 'failed', message: refusal(ui, result.error, ui('The front desk could not be loaded.')), code: result.error?.code }
        : { state: 'ready', value: result.data });
    });
    return () => { active = false; };
    // `ui` changes with the language; the answer does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, practiceId, attempt]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void api.frontDesk.account().then((result) => {
      if (!active) return;
      setAccount(result.error || !result.data
        ? { state: 'failed', message: result.error?.message ?? '', code: result.error?.code }
        : { state: 'ready', value: result.data });
    });
    return () => { active = false; };
  }, [userId, attempt]);

  if (!authLoading && !user) {
    // An office staff invitation link outlasts sign-up and verification.
    rememberInvitationLink(location.hash);
    return <Navigate to="/auth?next=front-desk" replace />;
  }
  const invitations = account.state === 'ready' ? account.value.invitations : [];
  // Office staff have no workspace of their own to go back to: /app sends them here.
  const hasWorkspace = account.state === 'failed' || (account.state === 'ready' && account.value.arrival === 'workspace');

  return (
    <div className="min-h-dvh bg-muted/20">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          <ConciergeBell className="h-5 w-5 text-primary" aria-hidden />
          <div className="min-w-0">
            <h1 className="text-lg font-semibold">{ui('Front desk')}</h1>
            {overview.state === 'ready' && <p className="text-sm text-muted-foreground" translate="no">{overview.value.practice.name}</p>}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {overview.state === 'ready' && overview.value.practices.length > 1 && (
              <Select value={overview.value.practice.id} onValueChange={setPracticeId}>
                <SelectTrigger className="w-56" aria-label={ui('Clinic')}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {overview.value.practices.map((p) => <SelectItem key={p.id} value={p.id}><span translate="no">{p.name}</span></SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <LanguageToggle />
            {hasWorkspace && <Button asChild variant="ghost" size="sm"><Link to="/app"><ArrowLeft className="mr-2 h-4 w-4" aria-hidden />{ui('Back to GPTDoc')}</Link></Button>}
            {!showingSecurity && <Button variant="ghost" size="sm" onClick={() => setSearchParams({ view: 'security' })}><Shield className="mr-2 h-4 w-4" aria-hidden />{ui('Account security')}</Button>}
            <Button variant="outline" size="sm" onClick={() => void signOut()}><LogOut className="mr-2 h-4 w-4" aria-hidden />{ui('Sign out')}</Button>
          </div>
        </div>
      </header>
      {user && <IdleSignOut />}
      {showingSecurity ? (
        <main className="mx-auto max-w-6xl space-y-2 px-4 py-6">
          {/* Asked again on the way back: two-factor may have just been turned on. */}
          <Button variant="outline" size="sm" onClick={() => { setSearchParams({}); again(); }}><ArrowLeft className="mr-2 h-4 w-4" aria-hidden />{ui('Back to the front desk')}</Button>
          <Suspense fallback={<Centered><Loader2 className="h-6 w-6 animate-spin text-primary" aria-label={ui('Loading…')} /></Centered>}>
            <SecuritySettingsView clinicalSettings={false} />
          </Suspense>
        </main>
      ) : (
      <main className="mx-auto max-w-6xl space-y-4 px-4 py-6">
        {(authLoading || overview.state === 'loading') && <Centered><Loader2 className="h-6 w-6 animate-spin text-primary" aria-label={ui('Loading…')} /></Centered>}
        {invitations.length > 0 && <FrontDeskInvitations invitations={invitations} onAnswered={again} />}
        {overview.state === 'failed' && overview.code === 'not_practice_staff' && invitations.length === 0 && account.state !== 'loading' && (
          <Notice>
            <p role="alert">{ui('The front desk is for a clinic’s office staff. This account is not office staff in a practice.')}</p>
            <p className="text-sm text-muted-foreground">{ui('If a clinic invited you, sign in with the email address the invitation was sent to.')}</p>
          </Notice>
        )}
        {overview.state === 'failed' && overview.code !== 'not_practice_staff' && (
          <Notice>
            <p role="alert">{overview.message}</p>
            <Button variant="outline" onClick={again}>{ui('Try again')}</Button>
          </Notice>
        )}
        {overview.state === 'ready' && !overview.value.practice.covered && (
          <Notice><p role="status">{ui(STAFF_SEAT_MESSAGES[overview.value.practice.state])}</p></Notice>
        )}
        {overview.state === 'ready' && overview.value.practice.covered && overview.value.practice.twoFactorNeeded && (
          // The clinic's rule: the seat is theirs, the desk opens once two-factor is on.
          <Notice>
            <p role="status">{ui('Your clinic requires two-factor authentication at the front desk. Turn it on in Account security, then come back here.')}</p>
            <Button variant="medical" onClick={() => setSearchParams({ view: 'security' })}><Shield className="mr-2 h-4 w-4" aria-hidden />{ui('Open Account security')}</Button>
          </Notice>
        )}
        {overview.state === 'ready' && overview.value.practice.covered && !overview.value.practice.twoFactorNeeded && <Desk key={overview.value.practice.id} overview={overview.value} onClosed={again} />}
      </main>
      )}
    </div>
  );
}

/** `onClosed`: the server no longer lets this account use the desk, and the page has to ask again why. */
function Desk({ overview, onClosed }: { overview: FrontDeskOverview; onClosed: () => void }) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const practiceId = overview.practice.id;
  const [day, setDay] = useState(today);
  const [refresh, setRefresh] = useState(0);
  const [booking, setBooking] = useState<string | null>(null);
  const [moving, setMoving] = useState<FrontDeskVisit | null>(null);

  // Nobody's schedule is open: there is nothing to ask for.
  const anyone = overview.clinicians.length > 0;
  const sheet = useDeskDay(practiceId, day, refresh, anyone);
  const reload = useCallback(() => setRefresh((n) => n + 1), []);
  // As the last answer had them: a clinician can close their schedule while the desk is open.
  const clinicians = (sheet.state === 'ready' && sheet.clinicians) || overview.clinicians;

  // Dialogs and queues contain patient details of their own. Close them on a
  // refusal, even when the clinician who withdrew access was one of several.
  const canBook = sheet.state === 'ready' && clinicians.some(c => c.id === booking);
  const canMove = sheet.state === 'ready' && moving && clinicians.some(c => c.id === moving.clinicianId)
    && sheet.visits.some(v => v.id === moving.id && v.patientId === moving.patientId
      && v.scheduledAt === moving.scheduledAt && v.durationMinutes === moving.durationMinutes && deskActions(v.status).includes('move'));
  useEffect(() => {
    if (booking && !canBook) setBooking(null);
    if (moving && !canMove) setMoving(null);
  }, [booking, canBook, moving, canMove]);

  if (sheet.state === 'failed' && deskClosed(sheet.error)) {
    return (
      <Notice>
        <p role="alert">{refusal(ui, sheet.error, ui('The front desk could not be loaded.'))}</p>
        <Button variant="outline" onClick={onClosed}>{ui('Try again')}</Button>
      </Notice>
    );
  }

  if (clinicians.length === 0) {
    return (
      <Notice>
        <p role="status">{ui('No clinician has opened their schedule to the front desk yet. Each clinician turns it on under Subscription in GPTDoc.')}</p>
        <Button variant="outline" onClick={onClosed}>{ui('Try again')}</Button>
      </Notice>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" aria-label={ui('Previous day')} onClick={() => setDay((d) => shiftDay(d, -1))}><ChevronLeft className="h-4 w-4" /></Button>
        <Button variant="outline" size="icon" aria-label={ui('Next day')} onClick={() => setDay((d) => shiftDay(d, 1))}><ChevronRight className="h-4 w-4" /></Button>
        <Button variant="ghost" onClick={() => setDay(today())}>{ui('Today')}</Button>
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden />
          <Input type="date" aria-label={ui('Date')} className="w-44" value={day} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} />
        </div>
        <h2 className="text-base font-medium">{formatUiCalendarDate(day, language)}</h2>
        <Button className="ml-auto" variant="medical" disabled={sheet.state !== 'ready'} onClick={() => setBooking(clinicians[0]!.id)}>
          <Plus className="mr-2 h-4 w-4" aria-hidden />{ui('Book visit')}
        </Button>
      </div>

      {sheet.state === 'loading' && <Centered><Loader2 className="h-6 w-6 animate-spin text-primary" aria-label={ui('Loading…')} /></Centered>}
      {sheet.state === 'failed' && (
        <Notice>
          <p role="alert">{refusal(ui, sheet.error, ui('The schedule could not be loaded.'))}</p>
          <Button variant="outline" onClick={reload}>{ui('Try again')}</Button>
        </Notice>
      )}
      {sheet.state === 'ready' && sheet.outOfDate && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <span>{ui('This may be out of date: the last check for changes did not get through.')}</span>
          <Button variant="outline" size="sm" onClick={reload}>{ui('Try again')}</Button>
        </div>
      )}
      {sheet.state === 'ready' && sheet.more && <p role="status" className="text-sm">{ui('This day has more visits than can be shown. Some are missing below.')}</p>}
      {sheet.state === 'ready' && (
        <div className="grid gap-4 lg:grid-cols-2">
          {visitsByClinician(sheet.visits, clinicians).map(({ clinician, visits: theirs }) => (
            <Card key={clinician.id}>
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="text-base" translate="no">{clinician.name}</CardTitle>
                <Button variant="outline" size="sm" aria-label={`${ui('Book')} ${clinician.name}`} onClick={() => setBooking(clinician.id)}>
                  <Plus className="mr-1 h-4 w-4" aria-hidden />{ui('Book')}<span className="sr-only"> {clinician.name}</span>
                </Button>
              </CardHeader>
              <CardContent className="space-y-2">
                {theirs.length === 0 && <p className="text-sm text-muted-foreground">{ui('No visits')}</p>}
                {theirs.map((visit) => (
                  <VisitRow key={`${visit.id}:${visit.patientId}:${visit.scheduledAt}:${visit.durationMinutes}`}
                    visit={visit} now={sheet.checkedAt} practiceId={practiceId} onChanged={reload} onClosed={onClosed} onMove={() => setMoving(visit)} />
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {sheet.state === 'ready' && (
        <Fragment key={clinicians.map(c => c.id).join()}>
          <ReceptionRequests practiceId={practiceId} clinicians={clinicians} onBook={setBooking} />
          <DeskContacts key={practiceId} practiceId={practiceId} clinicians={clinicians} />
          <DeskFollowupQueue practiceId={practiceId} clinicians={clinicians} refresh={refresh} onBooked={reload} />
        </Fragment>
      )}
      {booking && canBook && (
        <BookVisitDialog
          us={practiceFeatures(overview.practice.country).usesUsDemographics}
          practiceId={practiceId}
          clinicians={clinicians}
          clinicianId={booking}
          onClinicianChange={setBooking}
          onClosed={onClosed}
          day={day}
          visits={sheet.visits}
          onClose={() => setBooking(null)}
          onBooked={(visit) => {
            setBooking(null);
            setDay(formatClinicTime(new Date(visit.scheduledAt), 'yyyy-MM-dd'));
            reload();
            toast.success(ui('Visit booked for {name}.', { name: visit.patientName }));
          }}
        />
      )}
      {moving && canMove && (
        <MoveVisitDialog
          visit={moving}
          onClosed={onClosed}
          practiceId={practiceId}
          onClose={() => setMoving(null)}
          onMoved={() => { setMoving(null); reload(); toast.success(ui('Visit moved.')); }}
        />
      )}
    </>
  );
}

function VisitRow({ visit, now, practiceId, onChanged, onClosed, onMove }: { visit: FrontDeskVisit; now: number; practiceId: string; onChanged: () => void; onClosed: () => void; onMove: () => void }) {
  const ui = useUiTranslation();
  const language = useUiLanguage();
  const [busy, setBusy] = useState(false);
  // Cancelling and no-show cannot be undone at the desk, so each asks once more.
  const [confirming, setConfirming] = useState<'cancel' | 'no-show' | null>(null);
  const at = new Date(visit.scheduledAt);
  const actions = deskActions(visit.status, {
    day: formatClinicTime(at, 'yyyy-MM-dd'), today: formatClinicTime(new Date(now), 'yyyy-MM-dd'), due: at.getTime() <= now,
  });
  // Somebody else may have changed the visit while this one was being asked about.
  const asking = confirming && actions.includes(confirming) ? confirming : null;

  const act = async (action: Exclude<DeskAction, 'move'>) => {
    setBusy(true);
    const result = await api.frontDesk.changeVisit(visit.id, { practiceId, status: DESK_ACTION_STATUS[action] });
    setBusy(false);
    setConfirming(null);
    if (result.error) {
      toast.error(refusal(ui, result.error, ui('That change was not saved.')));
      if (accessRefused(result.error)) return onClosed();
      // Refused because of how the visit stands now: show it as it stands.
      if (result.error.code) onChanged();
      return;
    }
    onChanged();
  };

  return (
    <div role="group" className="rounded-lg border p-3" aria-label={`${formatUiClinicTime(at, language)} ${visit.patientName}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-sm">{formatUiClinicTime(at, language)}</span>
        <span className="font-medium" translate="no">{visit.patientName}</span>
        <span className="text-sm text-muted-foreground">{ui(DESK_VISIT_TYPE_LABELS[visit.appointmentType] ?? 'Follow-up')} · {ui('{count} minutes', { count: visit.durationMinutes })}</span>
        <Badge variant={visit.status === 'cancelled' || visit.status === 'no-show' ? 'outline' : 'secondary'} className="ml-auto">
          {ui(DESK_VISIT_STATUS_LABELS[visit.status] ?? 'Scheduled')}
        </Badge>
      </div>
      {visit.status==='cancelled'&&Date.parse(visit.scheduledAt)>Date.now()&&<FillCancellation key={practiceId+visit.id} practiceId={practiceId} clinicianId={visit.clinicianId} slotId={visit.id} onBooked={onChanged}/>}
      {actions.length > 0 && (
        asking ? (
          <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label={ui('Confirm the change')}>
            <span className="text-sm">{ui(asking === 'cancel' ? 'Cancel this visit? This will not book a replacement.' : 'Mark as a no-show? It cannot be undone from here.')}</span>
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => void act(asking)}>{ui(asking === 'cancel' ? 'Yes, cancel it' : 'Yes, mark it')}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>{ui('Keep the visit')}</Button>
          </div>
        ) : (
          <div className="mt-2 flex flex-wrap gap-2">
            {actions.map((action) => (
              <Button
                key={action}
                size="sm"
                variant={action === 'cancel' || action === 'no-show' ? 'ghost' : 'outline'}
                disabled={busy}
                onClick={() => {
                  if (action === 'move') onMove();
                  else if (action === 'cancel' || action === 'no-show') setConfirming(action);
                  else void act(action);
                }}
              >
                {ui(DESK_ACTION_LABELS[action])}
              </Button>
            ))}
          </div>
        )
      )}
    </div>
  );
}

interface BookProps {
  us: boolean;
  practiceId: string;
  clinicians: FrontDeskOverview['clinicians'];
  clinicianId: string;
  onClinicianChange: (id: string) => void;
  onClosed: () => void;
  day: string;
  /** The visits on screen, of `day`: what a free time is worked out from. */
  visits: FrontDeskVisit[];
  onClose: () => void;
  onBooked: (visit: FrontDeskVisit) => void;
}

const FIRST_DURATION = 15;

function BookVisitDialog({ us, practiceId, clinicians, clinicianId, onClinicianChange, day, visits, onClose, onClosed, onBooked }: BookProps) {
  const ui = useUiTranslation();
  const [mode, setMode] = useState<'find' | 'new'>('find');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ patients: FrontDeskPatient[]; more: boolean } | null>(null);
  // Who a registration may already be on the list as, and what was entered for it.
  const [possible, setPossible] = useState<{ matches: FrontDeskPatient[]; values: PatientValues } | null>(null);
  const [patient, setPatient] = useState<FrontDeskPatient | null>(null);
  const [editingContact, setEditingContact] = useState(false);
  const [date, setDate] = useState(day);
  const [time, setTime] = useState(() => nextFreeTime(visits, clinicianId, day, FIRST_DURATION, new Date()));
  const [timeChosen, setTimeChosen] = useState(false);
  const [duration, setDuration] = useState(FIRST_DURATION);
  const [type, setType] = useState<string>('follow-up');
  const [busy, setBusy] = useState(false);
  const [savingPatient, setSavingPatient] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The list a search was made of. A slow answer about one clinician's patients
  // must not be offered as another's.
  const searched = useRef(0);

  // Suggested again when who, how long or which day changes, until a time is
  // typed. Not when the day is refreshed: the time may have just been said aloud.
  const suggestTime = (who: string, minutes: number, on: string) => {
    if (!timeChosen) setTime(nextFreeTime(on === day ? visits : [], who, on, minutes, new Date()));
  };

  // Results, including an empty result, belong only to the submitted query.
  const clearSearch = () => {
    searched.current += 1;
    setBusy(false);
    setFailure(null);
    setFound(null);
  };

  const chooseClinician = (id: string) => {
    clearSearch();
    onClinicianChange(id);
    setQuery('');
    setPossible(null);
    setPatient(null);
    setEditingContact(false);
    suggestTime(id, duration, date);
  };

  const switchMode = (next: typeof mode) => {
    if (mode === next) return;
    clearSearch();
    setPossible(null);
    setMode(next);
  };

  const search = async (event: FormEvent) => {
    event.preventDefault();
    const question = searched.current + 1;
    searched.current = question;
    setFailure(null);
    setFound(null);
    setBusy(true);
    const result = await api.frontDesk.findPatients(practiceId, clinicianId, query.trim());
    if (question !== searched.current) return;
    setBusy(false);
    if (accessRefused(result.error)) return onClosed();
    if (result.error || !result.data) {
      setFound(null);
      setFailure(refusal(ui, result.error, ui('The search did not work. Try again.')));
      return;
    }
    setFound({ patients: result.data.patients, more: result.data.more === true });
  };

  /** Null when it was registered, or when somebody on the list has to be looked at first; otherwise what went wrong. */
  const register = async (values: PatientValues, confirmedNew = false): Promise<string | null> => {
    setSavingPatient(true);
    const result = await api.frontDesk.registerPatient({ practiceId, clinicianId, ...values, ...(confirmedNew ? { confirmedNew: true } : {}) });
    setSavingPatient(false);
    if (accessRefused(result.error)) {
      onClosed();
      return null;
    }
    if (result.error || !result.data) return refusal(ui, result.error, ui('The patient was not registered. Try again.'));
    if (result.data.patient) {
      setPossible(null);
      setPatient(result.data.patient);
    } else {
      setPossible({ matches: result.data.matches ?? [], values });
    }
    return null;
  };

  const book = async () => {
    if (!patient) return;
    setFailure(null);
    let scheduledAt: string;
    try {
      scheduledAt = clinicAppointmentTime(dayDate(date), time).toISOString();
    } catch {
      setFailure(ui('That time does not exist on this day, or happens twice because of the clock change. Choose another time.'));
      return;
    }
    setBusy(true);
    const result = await api.frontDesk.bookVisit({ practiceId, clinicianId, patientId: patient.id, scheduledAt, durationMinutes: duration, appointmentType: type });
    setBusy(false);
    if (accessRefused(result.error)) return onClosed();
    if (result.error || !result.data) {
      setFailure(refusal(ui, result.error, ui('The visit was not booked. Try again.')));
      return;
    }
    onBooked(result.data.visit);
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{ui('Book visit')}</DialogTitle>
          <DialogDescription>{ui('Find the patient on the clinician’s list, or register a new one, then choose the time.')}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={savingPatient || (busy && !!patient)} className="min-w-0 space-y-4">
          {clinicians.length > 1 && (
            <Field label={ui('Clinician')} htmlFor="book-clinician">
              <Select value={clinicianId} onValueChange={chooseClinician}>
                <SelectTrigger id="book-clinician"><SelectValue /></SelectTrigger>
                <SelectContent>{clinicians.map((c) => <SelectItem key={c.id} value={c.id}><span translate="no">{c.name}</span></SelectItem>)}</SelectContent>
              </Select>
            </Field>
          )}

          {!patient && (
            <div className="space-y-3 rounded-lg border p-3">
              <div className="flex gap-2" role="tablist" aria-label={ui('Patient')}>
                <Button type="button" role="tab" aria-selected={mode === 'find'} size="sm" variant={mode === 'find' ? 'secondary' : 'ghost'} onClick={() => switchMode('find')}>{ui('Find a patient')}</Button>
                <Button type="button" role="tab" aria-selected={mode === 'new'} size="sm" variant={mode === 'new' ? 'secondary' : 'ghost'} onClick={() => switchMode('new')}>{ui('New patient')}</Button>
              </div>
              {mode === 'find' ? (
                <form className="space-y-2" onSubmit={(e) => void search(e)}>
                  <Label htmlFor="book-search">{ui('Name, date of birth or health card number')}</Label>
                  <div className="flex gap-2">
                    <Input id="book-search" value={query} onChange={(e) => { clearSearch(); setQuery(e.target.value); }} autoComplete="off" />
                    <Button type="submit" variant="outline" disabled={busy || query.trim().length < 2}><Search className="mr-2 h-4 w-4" aria-hidden />{ui('Search')}</Button>
                  </div>
                  {found && found.patients.length === 0 && <p className="text-sm text-muted-foreground">{ui('No patient on this clinician’s list matches. Check the spelling, or register a new patient.')}</p>}
                  {found && found.patients.length > 0 && <PatientChoices us={us} label={ui('Patients found')} patients={found.patients} onSelect={setPatient} />}
                  {found?.more && <p role="status" className="text-sm">{ui('More patients match than are listed. Add the first name, or search by date of birth or health card number.')}</p>}
                </form>
              ) : (
                <>
                  <PatientForm key={clinicianId} us={us} submitLabel={ui('Register patient')} onEdit={() => setPossible(null)} onSubmit={(values) => register(values)} />
                  {possible && (
                    <PossiblyListed
                      us={us}
                      matches={possible.matches}
                      onSelect={(chosen) => { setPossible(null); setPatient(chosen); }}
                      onRegister={() => register(possible.values, true)}
                    />
                  )}
                </>
              )}
            </div>
          )}

          {patient && (
            <div className="space-y-2 rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium" translate="no">{patient.lastName}, {patient.firstName}</span>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditingContact((v) => !v)}>{ui('Edit contact details')}</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => { clearSearch(); setPatient(null); setEditingContact(false); }}>{ui('Change')}</Button>
                </div>
              </div>
              <p className="text-muted-foreground">
                {[us && patient.dateOfBirth ? usDate(patient.dateOfBirth) : patient.dateOfBirth, patient.phone, patient.email, !us && patient.healthCardNumber && `${patient.healthCardNumber} ${patient.healthCardProvince ?? ''}`.trim()].filter(Boolean).join(' · ') || ui('No contact details on file')}
              </p>
              <ShortNoticePreference key={practiceId+clinicianId+patient.id} practiceId={practiceId} clinicianId={clinicianId} patientId={patient.id}/>
              {editingContact && (
                <ContactForm us={us}
                  patient={patient}
                  onSaved={(updated) => { setPatient(updated); setEditingContact(false); toast.success(ui('Contact details saved.')); }}
                  save={async (values) => {
                    setSavingPatient(true);
                    const result = await api.frontDesk.updateContact(patient.id, { practiceId, ...values });
                    setSavingPatient(false);
                    if (accessRefused(result.error)) onClosed();
                    return result;
                  }}
                />
              )}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={ui('Date')} htmlFor="book-date"><Input id="book-date" type="date" value={date} onChange={(e) => { setDate(e.target.value); if (e.target.value) suggestTime(clinicianId, duration, e.target.value); }} /></Field>
            <Field label={ui('Time')} htmlFor="book-time"><Input id="book-time" type="time" step={300} value={time} onChange={(e) => { setTimeChosen(true); setTime(e.target.value); }} /></Field>
            <Field label={ui('Duration')} htmlFor="book-duration">
              <Select value={String(duration)} onValueChange={(v) => { setDuration(Number(v)); suggestTime(clinicianId, Number(v), date); }}>
                <SelectTrigger id="book-duration"><SelectValue /></SelectTrigger>
                <SelectContent>{DESK_VISIT_DURATIONS.map((m) => <SelectItem key={m} value={String(m)}>{ui('{count} minutes', { count: m })}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label={ui('Visit type')} htmlFor="book-type">
              <Select value={type} onValueChange={setType}>
                <SelectTrigger id="book-type"><SelectValue /></SelectTrigger>
                <SelectContent>{DESK_VISIT_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{ui(t.label)}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          </div>
          {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{ui('Cancel')}</Button>
          <Button variant="medical" disabled={busy || savingPatient || !patient || !date || !time} onClick={() => void book()}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{ui('Book visit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MoveVisitDialog({ visit, practiceId, onClose, onClosed, onMoved }: { visit: FrontDeskVisit; practiceId: string; onClose: () => void; onClosed: () => void; onMoved: () => void }) {
  const ui = useUiTranslation();
  const at = new Date(visit.scheduledAt);
  const [date, setDate] = useState(formatClinicTime(at, 'yyyy-MM-dd'));
  const [time, setTime] = useState(formatClinicTime(at, 'HH:mm'));
  const [duration, setDuration] = useState(visit.durationMinutes);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const durations = DESK_VISIT_DURATIONS.includes(visit.durationMinutes as (typeof DESK_VISIT_DURATIONS)[number]) ? [...DESK_VISIT_DURATIONS] : [...DESK_VISIT_DURATIONS, visit.durationMinutes].sort((a, b) => a - b);

  const move = async () => {
    setFailure(null);
    let scheduledAt: string;
    try {
      scheduledAt = clinicAppointmentTime(dayDate(date), time).toISOString();
    } catch {
      setFailure(ui('That time does not exist on this day, or happens twice because of the clock change. Choose another time.'));
      return;
    }
    setBusy(true);
    const result = await api.frontDesk.changeVisit(visit.id, { practiceId, scheduledAt, durationMinutes: duration });
    setBusy(false);
    if (accessRefused(result.error)) return onClosed();
    if (result.error) {
      setFailure(refusal(ui, result.error, ui('That change was not saved.')));
      return;
    }
    onMoved();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{ui('Reschedule')}</DialogTitle>
          <DialogDescription translate="no">{visit.patientName}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={ui('Date')} htmlFor="move-date"><Input id="move-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label={ui('Time')} htmlFor="move-time"><Input id="move-time" type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} /></Field>
          <Field label={ui('Duration')} htmlFor="move-duration">
            <Select value={String(duration)} onValueChange={(v) => setDuration(Number(v))}>
              <SelectTrigger id="move-duration"><SelectValue /></SelectTrigger>
              <SelectContent>{durations.map((m) => <SelectItem key={m} value={String(m)}>{ui('{count} minutes', { count: m })}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
        </div>
        {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{ui('Cancel')}</Button>
          <Button variant="medical" disabled={busy || !date || !time} onClick={() => void move()}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{ui('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface PatientValues extends FrontDeskContact {
  firstName: string;
  lastName: string;
  dateOfBirth?: string;
}

/** Patients to choose one from, each with what tells two of the same name apart. */
function PatientChoices({ us, label, patients, onSelect }: { us: boolean; label: string; patients: FrontDeskPatient[]; onSelect: (patient: FrontDeskPatient) => void }) {
  const ui = useUiTranslation();
  return (
    <ul className="divide-y rounded-md border bg-background" aria-label={label}>
      {patients.map((p) => (
        <li key={p.id} className="flex items-center justify-between gap-2 p-2 text-sm">
          <span>
            <span className="font-medium" translate="no">{p.lastName}, {p.firstName}</span>
            <span className="text-muted-foreground"> · {(us && p.dateOfBirth ? usDate(p.dateOfBirth) : p.dateOfBirth) ?? '—'}{!us && p.healthCardNumber ? ` · ${p.healthCardNumber}` : ''}</span>
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => onSelect(p)}>{ui('Select')}</Button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Who a new registration may already be. A second chart for the same person has
 * none of their history in it, so the desk is asked before one is made.
 */
function PossiblyListed({ us, matches, onSelect, onRegister }: {
  us: boolean;
  matches: FrontDeskPatient[];
  onSelect: (patient: FrontDeskPatient) => void;
  onRegister: () => Promise<string | null>;
}) {
  const ui = useUiTranslation();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const registerAnyway = async () => {
    setFailure(null);
    setBusy(true);
    const problem = await onRegister();
    setBusy(false);
    if (problem) setFailure(problem);
  };

  return (
    <div role="alert" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
      <p>{ui('This patient may already be on the clinician’s list. If it is the same person, select them: a second chart would not have their history.')}</p>
      <PatientChoices us={us} label={ui('May already be on the list')} patients={matches} onSelect={onSelect} />
      {failure && <p className="text-destructive">{failure}</p>}
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void registerAnyway()}>
        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{ui('It is somebody else: register a new patient')}
      </Button>
    </div>
  );
}

/** Registers a patient: who they are and how to reach them. `onEdit`: something entered has changed. */
function PatientForm({ us, submitLabel, onEdit, onSubmit }: { us: boolean; submitLabel: string; onEdit: () => void; onSubmit: (values: PatientValues) => Promise<string | null> }) {
  const ui = useUiTranslation();
  const [values, setValues] = useState({ firstName: '', lastName: '', dateOfBirth: '', phone: '', email: '', healthCardNumber: '', healthCardProvince: 'ON' });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const change = (key: keyof typeof values, value: string) => { setValues((v) => ({ ...v, [key]: value })); onEdit(); };
  const set = (key: keyof typeof values) => (e: { target: { value: string } }) => change(key, e.target.value);
  const card = values.healthCardNumber.trim() ? validateHealthCard(values.healthCardProvince, values.healthCardNumber, ui) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (us && values.phone.trim() && !validNanp(values.phone)) {
      setFailure(ui('Check the 10-digit phone number.'));
      return;
    }
    setFailure(null);
    setBusy(true);
    const problem = await onSubmit({
      firstName: values.firstName.trim(),
      lastName: values.lastName.trim(),
      ...(values.dateOfBirth ? { dateOfBirth: values.dateOfBirth } : {}),
      ...(values.phone.trim() ? { phone: values.phone.trim() } : {}),
      ...(values.email.trim() ? { email: values.email.trim() } : {}),
      ...(!us && values.healthCardNumber.trim() ? { healthCardNumber: values.healthCardNumber.trim(), healthCardProvince: values.healthCardProvince } : {}),
    });
    setBusy(false);
    if (problem) setFailure(problem);
  };

  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => void submit(e)}>
      <Field label={ui('First Name')} htmlFor="patient-first"><Input id="patient-first" required value={values.firstName} onChange={set('firstName')} autoComplete="off" /></Field>
      <Field label={ui('Last Name')} htmlFor="patient-last"><Input id="patient-last" required value={values.lastName} onChange={set('lastName')} autoComplete="off" /></Field>
      <Field label={ui('Date of birth')} htmlFor="patient-dob"><Input id="patient-dob" type="date" value={values.dateOfBirth} onChange={set('dateOfBirth')} /></Field>
      <Field label={ui('Phone')} htmlFor="patient-phone"><Input id="patient-phone" type="tel" value={values.phone} onChange={set('phone')} autoComplete="off" /></Field>
      <Field label={ui('Email')} htmlFor="patient-email"><Input id="patient-email" type="email" value={values.email} onChange={set('email')} autoComplete="off" /></Field>
      {!us && <><Field label={ui('Health card province')} htmlFor="patient-card-province">
        <Select value={values.healthCardProvince} onValueChange={(v) => change('healthCardProvince', v)}>
          <SelectTrigger id="patient-card-province"><SelectValue /></SelectTrigger>
          <SelectContent>{PROVINCES.map((p) => <SelectItem key={p.code} value={p.code}>{p.code}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <div className="sm:col-span-2">
        <Field label={ui('Health card number')} htmlFor="patient-card"><Input id="patient-card" value={values.healthCardNumber} onChange={set('healthCardNumber')} autoComplete="off" /></Field>
        {card && !card.valid && <p className="mt-1 text-xs text-muted-foreground">{card.message}</p>}
      </div></>}
      {failure && <p role="alert" className="text-sm text-destructive sm:col-span-2">{failure}</p>}
      <div className="sm:col-span-2">
        <Button type="submit" variant="outline" disabled={busy || !values.firstName.trim() || !values.lastName.trim()}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** Corrects how to reach a patient, and their health card. Name and date of birth stay with the clinician. */
function ContactForm({ us, patient, save, onSaved }: {
  us: boolean;
  patient: FrontDeskPatient;
  save: (values: FrontDeskContact) => ReturnType<typeof api.frontDesk.updateContact>;
  onSaved: (patient: FrontDeskPatient) => void;
}) {
  const ui = useUiTranslation();
  const [values, setValues] = useState({
    phone: patient.phone ?? '',
    email: patient.email ?? '',
    address: patient.address ?? '',
    healthCardNumber: patient.healthCardNumber ?? '',
    healthCardProvince: patient.healthCardProvince ?? 'ON',
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const set = (key: keyof typeof values) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value }));
  const card = values.healthCardNumber.trim() ? validateHealthCard(values.healthCardProvince, values.healthCardNumber, ui) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (us && values.phone.trim() && !validNanp(values.phone)) {
      setFailure(ui('Check the 10-digit phone number.'));
      return;
    }
    setFailure(null);
    setBusy(true);
    const result = await save({
      phone: values.phone,
      email: values.email,
      address: values.address,
      ...(!us ? { healthCardNumber: values.healthCardNumber,
        healthCardProvince: values.healthCardNumber.trim() ? values.healthCardProvince : '' } : {}),
    });
    setBusy(false);
    if (result.error || !result.data) {
      setFailure(refusal(ui, result.error, ui('That change was not saved.')));
      return;
    }
    onSaved(result.data.patient);
  };

  return (
    <form className="grid gap-3 border-t pt-3 sm:grid-cols-2" onSubmit={(e) => void submit(e)}>
      <Field label={ui('Phone')} htmlFor="contact-phone"><Input id="contact-phone" type="tel" value={values.phone} onChange={set('phone')} autoComplete="off" /></Field>
      <Field label={ui('Email')} htmlFor="contact-email"><Input id="contact-email" type="email" value={values.email} onChange={set('email')} autoComplete="off" /></Field>
      <div className="sm:col-span-2"><Field label={ui('Address')} htmlFor="contact-address"><Input id="contact-address" value={values.address} onChange={set('address')} autoComplete="off" /></Field></div>
      {!us && <><Field label={ui('Health card number')} htmlFor="contact-card"><Input id="contact-card" value={values.healthCardNumber} onChange={set('healthCardNumber')} autoComplete="off" /></Field>
      <Field label={ui('Health card province')} htmlFor="contact-card-province">
        <Select value={values.healthCardProvince} onValueChange={(v) => setValues((s) => ({ ...s, healthCardProvince: v }))}>
          <SelectTrigger id="contact-card-province"><SelectValue /></SelectTrigger>
          <SelectContent>{PROVINCES.map((p) => <SelectItem key={p.code} value={p.code}>{p.code}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      {card && !card.valid && <p className="text-xs text-muted-foreground sm:col-span-2">{card.message}</p>}</>}
      {failure && <p role="alert" className="text-sm text-destructive sm:col-span-2">{failure}</p>}
      <div className="sm:col-span-2">
        <Button type="submit" variant="outline" size="sm" disabled={busy}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{ui('Save')}
        </Button>
      </div>
    </form>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return <div className="space-y-1"><Label htmlFor={htmlFor}>{label}</Label>{children}</div>;
}
function Centered({ children }: { children: ReactNode }) {
  return <div className="flex min-h-48 items-center justify-center">{children}</div>;
}
function Notice({ children }: { children: ReactNode }) {
  return <Card><CardContent className="space-y-3 p-6 text-sm">{children}</CardContent></Card>;
}
