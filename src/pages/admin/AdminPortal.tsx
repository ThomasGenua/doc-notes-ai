import { PasswordInput } from '@/components/auth/PasswordInput';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import {
  Activity, ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, Building2, Check, Copy, CreditCard, Gauge, Loader2, LogOut,
  Mail, Settings, ShieldCheck, UserCog, Users, type LucideIcon,
} from 'lucide-react';
import {
  api,
  type AdminAccountAccess,
  type AdminUserDetailResponse,
  type Result,
} from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import {
  accessSummary,
  adminSection,
  adminSectionPath,
  auditDetailLine,
  auditEventLabel,
  clinicSeats,
  licenceSummary,
  replacedVerifiedNumber,
  stripeReason,
  verificationLabel,
  type AccessSummary,
  type AdminSection,
  type LicenceColumns,
} from '@/lib/adminAccounts';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import logoUrl from '@/assets/gptdoc-logo.png';
import { IdleSignOut } from '@/components/auth/IdleSignOut';

/**
 * The administrator's console: who has signed up, the licence each gave and
 * whether it has been checked, who is subscribed or on free notes, which
 * clinics pay for what, and suspending an account or restoring it.
 *
 * Account and billing facts only. Nothing here reads a patient, a note or a
 * transcript, and the server routes behind it (server/src/platform/routes.ts)
 * have no query that could.
 *
 * Every request is decided by the server, for an active administrator, each
 * time. What this page hides is not what keeps anyone out.
 *
 * In English. It has one reader, the operator, and is not part of the
 * clinician's interface that the catalogs translate.
 */

const NAVIGATION: ReadonlyArray<readonly [AdminSection, string, LucideIcon]> = [
  ['dashboard', 'Dashboard', Gauge],
  ['users', 'Accounts', Users],
  ['verifications', 'Licences', UserCog],
  ['subscriptions', 'Subscriptions', CreditCard],
  ['clinics', 'Clinics', Building2],
  ['system', 'System', Activity],
  ['audit', 'Audit', ShieldCheck],
  ['settings', 'Settings', Settings],
];

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 20;

/** Routed at /admin: the section is the `section` query parameter. */
export default function AdminConsole() {
  const [params] = useSearchParams();
  return <AdminPortal section={adminSection(params.get('section'))} />;
}

export function AdminPortal({ section }: { section: AdminSection }) {
  const { user, loading: authLoading, signOut } = useAuth();
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied'>('checking');
  const [toReview, setToReview] = useState<number | null>(null);

  const userId = user?.id ?? null;
  useEffect(() => {
    if (authLoading) return;
    if (!userId) { setAccess('denied'); return; }
    let active = true;
    setAccess('checking');
    void api.admin.session().then(({ error }) => { if (active) setAccess(error ? 'denied' : 'allowed'); });
    return () => { active = false; };
  }, [authLoading, userId]);

  useEffect(() => {
    if (access !== 'allowed') return;
    let active = true;
    void api.admin.dashboard().then(({ data }) => {
      const count = data?.metrics?.pending_verifications;
      if (active && typeof count === 'number') setToReview(count);
    });
    return () => { active = false; };
  }, [access, section]);

  // Signing in returns here: the emailed "review in the administrator portal" link is this address.
  if (!authLoading && !user) return <Navigate to="/auth?next=admin" replace />;
  if (authLoading || access === 'checking') return <Centered><Loader2 className="h-7 w-7 animate-spin text-primary" aria-label="Loading" /></Centered>;
  if (access === 'denied') {
    return (
      <Centered>
        <div className="max-w-md text-center">
          <ShieldCheck className="mx-auto mb-4 h-10 w-10 text-muted-foreground" aria-hidden />
          <h1 className="text-2xl font-semibold">Administrator access required</h1>
          <p className="mt-2 text-sm text-muted-foreground">This console is open to administrator accounts only. The server decides that on every request.</p>
          <Button asChild className="mt-5"><Link to="/app">Return to GPTDoc</Link></Button>
        </div>
      </Centered>
    );
  }

  const label = (id: AdminSection, text: string) => (id === 'verifications' && toReview ? `${text} (${toReview})` : text);
  const title = NAVIGATION.find(([id]) => id === section)?.[1] ?? 'Dashboard';

  return (
    <div className="flex min-h-dvh bg-muted/20">
      {/* Accounts, licences and audit on screen: signed out when left, like the clinician's app. */}
      <IdleSignOut />
      <aside className="hidden w-64 shrink-0 border-r bg-card lg:flex lg:flex-col">
        <Link to="/admin" className="flex items-center gap-3 border-b px-5 py-5">
          <div>
            <img src={logoUrl} alt="GPTDoc" className="h-8 w-auto max-w-[145px] object-contain" />
            <div className="mt-1 text-xs text-muted-foreground">Administrator console</div>
          </div>
        </Link>
        <nav className="flex-1 space-y-1 p-3" aria-label="Console sections">
          {NAVIGATION.map(([id, text, Icon]) => (
            <Link
              key={id}
              to={adminSectionPath(id)}
              aria-current={section === id ? 'page' : undefined}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${section === id ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}
            >
              <Icon className="h-4 w-4" aria-hidden />{label(id, text)}
            </Link>
          ))}
        </nav>
        <div className="border-t p-3">
          <Link to="/app" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
            <ArrowLeft className="h-4 w-4" aria-hidden />Back to GPTDoc
          </Link>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex min-h-16 items-center border-b bg-card px-4 md:px-6">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-primary">Administrator console</p>
            <h1 className="text-lg font-semibold">{title}</h1>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-sm text-muted-foreground sm:inline">{user?.email}</span>
            <Button asChild variant="ghost" size="sm" className="lg:hidden"><Link to="/app">Back to GPTDoc</Link></Button>
            <Button variant="outline" size="sm" onClick={() => void signOut()}><LogOut className="mr-2 h-4 w-4" aria-hidden />Sign out</Button>
          </div>
        </header>
        <nav className="flex gap-1 overflow-x-auto border-b bg-card p-2 lg:hidden" aria-label="Console sections">
          {NAVIGATION.map(([id, text]) => (
            <Button asChild key={id} variant={section === id ? 'secondary' : 'ghost'} size="sm">
              <Link to={adminSectionPath(id)} aria-current={section === id ? 'page' : undefined}>{label(id, text)}</Link>
            </Button>
          ))}
        </nav>
        <main className="p-4 md:p-6">
          {section === 'dashboard' && <Dashboard />}
          {section === 'users' && <Accounts />}
          {section === 'verifications' && <Licences onDecided={() => setToReview(null)} />}
          {section === 'subscriptions' && <Subscriptions />}
          {section === 'clinics' && <Clinics />}
          {section === 'system' && <SystemHealth />}
          {section === 'audit' && <Audit />}
          {section === 'settings' && <SettingsPage />}
        </main>
      </div>
    </div>
  );
}

function Dashboard() {
  const [nonce, setNonce] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, error } = useAdminLoad(() => api.admin.dashboard(), String(nonce));
  const newest = useAdminLoad(() => api.admin.users({ page: 1, pageSize: 5, sortBy: 'registered', sortDir: 'desc' }), String(nonce));
  if (error) return <PageError message={error} />;
  if (!data) return <PageLoading />;
  const metrics = data.metrics;
  const cards: Array<{ label: string; value: number; hint?: string; to?: string }> = [
    { label: 'Sign-ups, last 7 days', value: metrics.signups_last_7_days, to: adminSectionPath('users') },
    {
      label: 'Licences to review',
      value: metrics.pending_verifications,
      hint: metrics.no_licence_number > 0 ? `Another ${metrics.no_licence_number} gave no number` : 'Waiting, with a number to check',
      to: adminSectionPath('verifications'),
    },
    { label: 'Subscribed', value: metrics.active_subscriptions, hint: 'On a plan of their own', to: adminSectionPath('subscriptions') },
    {
      label: 'Clinics paying',
      value: metrics.paying_clinics ?? 0,
      hint: `Doctor seats: ${metrics.clinician_seats ?? 0}. Office staff seats: ${metrics.staff_seats ?? 0}.`,
      to: adminSectionPath('clinics'),
    },
    { label: 'Not subscribed', value: metrics.never_subscribed, hint: 'On free notes, or with none left', to: adminSectionPath('subscriptions') },
    {
      label: 'Payment failed',
      value: metrics.past_due_subscriptions + (metrics.past_due_clinic_plans ?? 0),
      hint: metrics.past_due_clinic_plans ? `Renewal did not go through. ${metrics.past_due_clinic_plans} of them for a clinic.` : 'Renewal did not go through',
    },
    { label: 'Subscriptions ended', value: metrics.ended_subscriptions, hint: 'Read only' },
    { label: 'Suspended', value: metrics.suspended_doctors },
    { label: 'Accounts', value: metrics.total_users, to: adminSectionPath('users') },
  ];
  return (
    <div className="space-y-6">
      <SectionHeading title="Dashboard" description="Accounts and billing as the database has them now. No patient, note or transcript is read here." />
      {data.formulary && data.formulary.state !== 'current' && <p role="alert" className="rounded border p-3">
        <strong>Ontario drug formulary: release owner action required.</strong>{' '}
        {data.formulary.state === 'refresh' ? <>Listings from {data.formulary.effective} are usable only through {data.formulary.lastUsable} (Ontario time).</> : 'The current index cannot be used for listing checks.'}
        {' '}Review and import the latest Ministry XML extract, then restart the API.
      </p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => {
          const body = (
            <CardContent className="p-5">
              <p className="text-sm text-muted-foreground">{card.label}</p>
              <p className="mt-2 text-3xl font-semibold">{card.value ?? '—'}</p>
              {card.hint && <p className="mt-1 text-xs text-muted-foreground">{card.hint}</p>}
            </CardContent>
          );
          return card.to
            ? <Link key={card.label} to={card.to} className="rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Card className="h-full transition-colors hover:border-primary/40">{body}</Card></Link>
            : <Card key={card.label}>{body}</Card>;
        })}
      </div>
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle className="text-base">Newest accounts</CardTitle>
          <Button asChild variant="link" size="sm" className="h-auto p-0"><Link to={adminSectionPath('users')}>All accounts</Link></Button>
        </CardHeader>
        <CardContent className="relative overflow-x-auto p-0">
          {newest.error ? <p className="p-5 text-sm text-destructive">{newest.error}</p> : !newest.data ? <PageLoading /> : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y bg-muted/30 text-left text-xs text-muted-foreground">
                  <th className="p-3 font-medium">Account</th>
                  <th className="p-3 font-medium">Licence</th>
                  <th className="p-3 font-medium">Plan</th>
                  <th className="p-3 font-medium">Signed up</th>
                  <th className="p-3 font-medium"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {newest.data.users.length === 0 && <tr><td className="p-5 text-muted-foreground" colSpan={5}>No accounts yet</td></tr>}
                {newest.data.users.map((row) => (
                  <tr key={row.id} className="border-b last:border-0">
                    <td className="p-3"><AccountCell name={row.name} email={row.email} administrator={row.platform_role === 'superadmin'} suspended={!row.is_active} /></td>
                    <td className="p-3"><LicenceCell row={row} /></td>
                    <td className="p-3"><AccessCell row={row} /></td>
                    <td className="whitespace-nowrap p-3 text-muted-foreground">{dateOnly(row.created_at)}</td>
                    <td className="p-3 text-right"><Button variant="outline" size="sm" aria-label={`Open ${row.email}`} onClick={() => setOpenId(row.id)}>Open</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
      <SimpleTable title="Recent system issues" empty="Nothing has failed" rows={data.recentSystemIssues ?? []} columns={['source', 'category', 'reason', 'occurred_at']} />
      <AccountDialog userId={openId} onClose={() => setOpenId(null)} onChanged={() => setNonce((value) => value + 1)} />
    </div>
  );
}

function Accounts() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [sortBy, setSortBy] = useState('registered');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [nonce, setNonce] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const sought = useDebounced(search.trim(), 300);

  const onSort = (column: string) => {
    setPage(1);
    if (sortBy === column) setSortDir((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    else { setSortBy(column); setSortDir(column === 'name' ? 'asc' : 'desc'); }
  };

  const loader = useCallback(
    () => api.admin.users({ search: sought, status: status === 'all' ? '' : status, page, pageSize, sortBy, sortDir }),
    [sought, status, page, pageSize, sortBy, sortDir],
  );
  const { data, error } = useAdminLoad(loader, `${sought}|${status}|${page}|${pageSize}|${sortBy}|${sortDir}|${nonce}`);

  return (
    <div className="space-y-5">
      <SectionHeading title="Accounts" description="Everyone who has signed up, newest first. Open an account to check its licence, see its plan, or suspend it." />
      <div className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-[1fr_14rem]">
        <Input
          aria-label="Search accounts"
          placeholder="Search name, email or licence number"
          value={search}
          onChange={(event) => { setPage(1); setSearch(event.target.value); }}
        />
        <FilterSelect label="Account state" value={status} onChange={(value) => { setPage(1); setStatus(value); }} options={[['all', 'Active and suspended'], ['active', 'Active'], ['suspended', 'Suspended']]} />
      </div>
      {error ? <PageError message={error} /> : !data ? <PageLoading /> : (
        <>
          <div className="relative overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <SortableTh label="Account" column="name" sortBy={sortBy} sortDir={sortDir} onSort={onSort} />
                  <th className="p-3 font-medium">Licence</th>
                  <SortableTh label="Checked" column="verification" sortBy={sortBy} sortDir={sortDir} onSort={onSort} />
                  <th className="p-3 font-medium">Plan</th>
                  <SortableTh label="Signed up" column="registered" sortBy={sortBy} sortDir={sortDir} onSort={onSort} />
                  <SortableTh label="Last sign-in" column="last_sign_in" sortBy={sortBy} sortDir={sortDir} onSort={onSort} />
                  <th className="p-3 font-medium"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {data.users.length === 0 && <tr><td className="p-5 text-muted-foreground" colSpan={7}>No account matches</td></tr>}
                {data.users.map((row) => (
                  <tr key={row.id} className="border-b last:border-0">
                    <td className="p-3"><AccountCell name={row.name} email={row.email} administrator={row.platform_role === 'superadmin'} suspended={!row.is_active} /></td>
                    <td className="p-3"><LicenceCell row={row} /></td>
                    <td className="p-3">{row.platform_role === 'superadmin' || row.office_staff ? <span className="text-muted-foreground">—</span> : <VerificationBadge status={row.professional_verification_status} />}</td>
                    <td className="p-3"><AccessCell row={row} /></td>
                    <td className="whitespace-nowrap p-3 text-muted-foreground">{dateOnly(row.created_at)}</td>
                    <td className="whitespace-nowrap p-3 text-muted-foreground">{row.last_sign_in_at ? dateOnly(row.last_sign_in_at) : 'Never'}</td>
                    <td className="p-3 text-right"><Button variant="outline" size="sm" aria-label={`Open ${row.email}`} onClick={() => setOpenId(row.id)}>Open</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={pageSize} total={data.total} onChange={setPage} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
        </>
      )}
      <AccountDialog userId={openId} onClose={() => setOpenId(null)} onChanged={() => setNonce((value) => value + 1)} />
    </div>
  );
}

const LICENCE_FILTERS: string[][] = [
  ['to_review', 'To review'],
  ['no_number', 'No number given'],
  ['needs_more_information', 'More information asked'],
  ['verified', 'Verified'],
  ['rejected', 'Rejected'],
  ['suspended', 'Suspended'],
  ['all', 'All'],
];

function Licences({ onDecided }: { onDecided: () => void }) {
  const [status, setStatus] = useState('to_review');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [sortBy, setSortBy] = useState('registered');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [nonce, setNonce] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);

  const onSort = (column: string) => {
    setPage(1);
    if (sortBy === column) setSortDir((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    else { setSortBy(column); setSortDir(column === 'name' || column === 'licence' ? 'asc' : 'desc'); }
  };

  const loader = useCallback(
    () => api.admin.verifications({ status, page, pageSize, sortBy, sortDir }),
    [status, page, pageSize, sortBy, sortDir],
  );
  const { data, error } = useAdminLoad(loader, `${status}|${page}|${pageSize}|${sortBy}|${sortDir}|${nonce}`);

  return (
    <div className="space-y-4">
      <SectionHeading
        title="Licences"
        description="The number each clinician gave, and the college that would have issued it. Look the number up on that college’s public register, then record what you found. A clinician who later changes the number comes back here by itself."
      />
      <div className="max-w-xs">
        <FilterSelect label="Show" value={status} onChange={(value) => { setPage(1); setStatus(value); }} options={LICENCE_FILTERS} />
      </div>
      {status === 'no_number' && (
        <p className="text-sm text-muted-foreground">The licence number is optional when an account is set up, so these accounts gave none. There is nothing to check until they add one in Settings.</p>
      )}
      {error ? <PageError message={error} /> : !data ? <PageLoading /> : (
        <>
          <div className="relative overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <SortableTh label="Clinician" column="name" sortBy={sortBy} sortDir={sortDir} onSort={onSort} />
                  <SortableTh label="Licence" column="licence" sortBy={sortBy} sortDir={sortDir} onSort={onSort} />
                  <SortableTh label="Checked" column="status" sortBy={sortBy} sortDir={sortDir} onSort={onSort} />
                  <th className="p-3 font-medium">Plan</th>
                  <SortableTh label="Signed up" column="registered" sortBy={sortBy} sortDir={sortDir} onSort={onSort} />
                  <th className="p-3 font-medium"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {data.verifications.length === 0 && <tr><td className="p-5 text-muted-foreground" colSpan={6}>{status === 'to_review' ? 'Nothing is waiting to be checked' : 'No account matches'}</td></tr>}
                {data.verifications.map((row) => (
                  <tr key={row.id} className="border-b last:border-0">
                    <td className="p-3"><AccountCell name={row.name} email={row.email} suspended={!row.is_active} /></td>
                    <td className="p-3"><LicenceCell row={row} /></td>
                    <td className="p-3"><VerificationBadge status={row.verification_status} /></td>
                    <td className="p-3"><AccessCell row={row} /></td>
                    <td className="whitespace-nowrap p-3 text-muted-foreground">{dateOnly(row.created_at)}</td>
                    <td className="p-3 text-right"><Button size="sm" variant="outline" aria-label={`Open ${row.email}`} onClick={() => setOpenId(row.id)}>Open</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={pageSize} total={data.total} onChange={setPage} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
        </>
      )}
      <AccountDialog
        userId={openId}
        onClose={() => setOpenId(null)}
        onChanged={() => { setNonce((value) => value + 1); onDecided(); }}
      />
    </div>
  );
}

function Subscriptions() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [nonce, setNonce] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, error } = useAdminLoad(() => api.admin.subscriptions({ page, pageSize }), `${page}|${pageSize}|${nonce}`);
  if (error) return <PageError message={error} />;
  if (!data) return <PageLoading />;
  return (
    <div className="space-y-5">
      <SectionHeading title="Subscriptions" description="What each account may do, by the same rule that answers its requests, next to what Stripe last reported for it." />
      <div className="relative overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th className="p-3 font-medium">Account</th>
              <th className="p-3 font-medium">Plan</th>
              <th className="p-3 font-medium">Stripe says</th>
              <th className="p-3 font-medium">Period ends</th>
              <th className="p-3 font-medium">Stripe customer</th>
              <th className="p-3 font-medium"><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          <tbody>
            {data.subscriptions.length === 0 && <tr><td className="p-5 text-muted-foreground" colSpan={6}>No accounts yet</td></tr>}
            {data.subscriptions.map((row) => (
              <tr key={row.user_id} className="border-b last:border-0">
                <td className="p-3"><AccountCell name={row.name} email={row.email} /></td>
                <td className="p-3"><AccessCell row={row} /></td>
                <td className="p-3">{row.plan_key === 'none' ? <span className="text-muted-foreground">Never subscribed</span> : <span className="capitalize">{row.status.replace(/_/g, ' ')}</span>}</td>
                <td className="whitespace-nowrap p-3 text-muted-foreground">
                  {row.current_period_end ? dateOnly(row.current_period_end) : '—'}
                  {row.cancel_at_period_end && row.current_period_end && <div className="text-xs">Cancels then</div>}
                </td>
                <td className="p-3 font-mono text-xs text-muted-foreground">{row.stripe_customer_id || '—'}</td>
                <td className="p-3 text-right"><Button size="sm" variant="outline" aria-label={`Open ${row.email}`} onClick={() => setOpenId(row.user_id)}>Open</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination page={page} pageSize={pageSize} total={data.total} onChange={setPage} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
      <AccountDialog userId={openId} onClose={() => setOpenId(null)} onChanged={() => setNonce((value) => value + 1)} />
    </div>
  );
}

function Clinics() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const { data, error } = useAdminLoad(() => api.admin.clinics({ page, pageSize }), `${page}|${pageSize}`);
  if (error) return <PageError message={error} />;
  if (!data) return <PageLoading />;
  return (
    <div className="space-y-5">
      <SectionHeading title="Clinics" description="Each clinic, who owns it, and what it pays for: a seat for each doctor on its clinic plan, and a seat for each of its office staff. Those that pay for something first. The owner buys and changes seats; nothing is changed here." />
      <div className="relative overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th className="p-3 font-medium">Clinic</th>
              <th className="p-3 font-medium">Owner</th>
              <th className="p-3 font-medium">Clinic plan</th>
              <th className="p-3 font-medium">Office staff seats</th>
              <th className="p-3 font-medium">Stripe customer</th>
              <th className="p-3 font-medium">Created</th>
            </tr>
          </thead>
          <tbody>
            {data.clinics.length === 0 && <tr><td className="p-5 text-muted-foreground" colSpan={6}>No clinics yet</td></tr>}
            {data.clinics.map((clinic) => (
              <tr key={clinic.id} className="border-b align-top last:border-0">
                <td className="p-3"><div className="font-medium">{clinic.name}</div><div className="text-xs text-muted-foreground">{clinic.country || 'Country not known'}</div></td>
                <td className="p-3">{clinic.owner_email ? <AccountCell name={clinic.owner_name} email={clinic.owner_email} /> : <span className="text-muted-foreground">No owner</span>}</td>
                <td className="p-3"><SeatsCell status={clinic.clinic_status} seats={clinic.clinic_seats} members={clinic.clinicians} periodEnd={clinic.clinic_period_end} cancels={clinic.clinic_cancels} /></td>
                <td className="p-3"><SeatsCell status={clinic.staff_status} seats={clinic.staff_seats} members={clinic.office_staff} periodEnd={clinic.staff_period_end} cancels={clinic.staff_cancels} /></td>
                <td className="p-3 font-mono text-xs text-muted-foreground">{clinic.stripe_customer_id || '—'}</td>
                <td className="whitespace-nowrap p-3 text-muted-foreground">{dateOnly(clinic.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination page={page} pageSize={pageSize} total={data.total} onChange={setPage} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
    </div>
  );
}

function SystemHealth() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const { data, error } = useAdminLoad(() => api.admin.system({ page, pageSize }), `${page}|${pageSize}`);
  if (error) return <PageError message={error} />;
  if (!data) return <PageLoading />;
  return (
    <div className="space-y-6">
      <SectionHeading title="System" description="What the scheduler ran and what Stripe sent, newest first. Whether each failed, why a Stripe event was not applied, and nothing of what either carried." />
      <SimpleTable title="Scheduled jobs" empty="No job has run yet" rows={data.jobs} columns={['job', 'outcome', 'started_at', 'has_error']} />
      <SimpleTable title="Stripe webhooks" empty="Stripe has sent nothing yet" rows={data.stripeWebhooks} columns={['event_type', 'status', 'received_at', 'has_error', 'reason']} />
      <Pagination page={page} pageSize={pageSize} total={Math.max(data.jobsTotal ?? 0, data.stripeWebhooksTotal ?? 0)} onChange={setPage} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
    </div>
  );
}

function Audit() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const { data, error } = useAdminLoad(() => api.admin.audit({ page, pageSize }), `${page}|${pageSize}`);
  if (error) return <PageError message={error} />;
  if (!data) return <PageLoading />;
  return (
    <div className="space-y-5">
      <SectionHeading title="Audit" description="Every change made from this console: what was done, to which account, by whom and why. Kept by the server and not editable here." />
      <div className="relative overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th className="p-3 font-medium">When</th>
              <th className="p-3 font-medium">What</th>
              <th className="p-3 font-medium">Account</th>
              <th className="p-3 font-medium">By</th>
              <th className="p-3 font-medium">Detail</th>
            </tr>
          </thead>
          <tbody>
            {data.events.length === 0 && <tr><td className="p-5 text-muted-foreground" colSpan={5}>Nothing has been changed yet</td></tr>}
            {data.events.map((event) => (
              <tr key={event.id} className="border-b align-top last:border-0">
                <td className="whitespace-nowrap p-3 text-muted-foreground">{dateTime(event.created_at)}</td>
                <td className="p-3 font-medium">
                  {auditEventLabel(event.event_type)}
                  {event.outcome === 'failure' && <Badge variant="destructive" className="ml-2">Failed</Badge>}
                </td>
                <td className="p-3">{event.target_email || '—'}</td>
                <td className="p-3 text-muted-foreground">{event.actor_email || 'The system'}</td>
                <td className="max-w-md p-3 text-muted-foreground">{auditDetailLine(event.detail) || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination page={page} pageSize={pageSize} total={data.total} onChange={setPage} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
    </div>
  );
}

function SettingsPage() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);

  const changePassword = async () => {
    if (newPassword !== confirmPassword) { setMessage({ text: 'The two new passwords are not the same.', failed: true }); return; }
    setBusy(true);
    setMessage(null);
    const result = await api.admin.changePassword(currentPassword, newPassword, code.trim() || undefined);
    setBusy(false);
    if (result.error) { setMessage({ text: result.error.message, failed: true }); return; }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setCode('');
    setMessage({ text: 'Password changed. Every other session of this account was signed out.', failed: false });
  };

  return (
    <div className="space-y-6">
      <SectionHeading title="Settings" description="Change the password of the administrator account you are signed in with." />
      <Card>
        <CardHeader><CardTitle className="text-base">Change password</CardTitle></CardHeader>
        <CardContent className="grid max-w-lg gap-4">
          <Field label="Current password"><PasswordInput value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" toggleLabel="Show or hide password" /></Field>
          <Field label="New password"><PasswordInput value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" toggleLabel="Show or hide password" /></Field>
          <Field label="New password, again"><PasswordInput value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" toggleLabel="Show or hide password" /></Field>
          <Field label="Authenticator or backup code, if two-factor is on"><Input value={code} onChange={(event) => setCode(event.target.value)} autoComplete="one-time-code" maxLength={64} /></Field>
          {message && <p role={message.failed ? 'alert' : 'status'} className={`text-sm ${message.failed ? 'text-destructive' : 'text-muted-foreground'}`}>{message.text}</p>}
          <Button disabled={busy || !currentPassword || !newPassword} onClick={() => void changePassword()}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}Change password
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * One account, and everything the console can do to it.
 *
 * The same dialog from every list, so checking a licence and suspending an
 * account are never two different places to find. It stays open after a
 * change and shows the account as it now is.
 */
function AccountDialog({ userId, onClose, onChanged }: { userId: string | null; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<AdminUserDetailResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [stopping, setStopping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDetail(null);
    setNote('');
    setReason('');
    setStopping(false);
    setFailure(null);
    setDone(null);
    setCopied(false);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    setLoadError(null);
    void api.admin.userDetail(userId).then((result) => {
      if (!active) return;
      if (result.error || !result.data) setLoadError(result.error?.message ?? 'This account could not be loaded.');
      else setDetail(result.data);
    });
    return () => { active = false; };
  }, [userId, version]);

  const account = detail?.user ?? null;
  const finish = (message: string) => {
    setDone(message);
    setNote('');
    setReason('');
    setStopping(false);
    onChanged();
    setVersion((value) => value + 1);
  };

  const decide = async (status: 'verified' | 'rejected' | 'needs_more_information' | 'pending', message: string) => {
    if (!account) return;
    if (note.trim().length < 3) { setFailure('Write a short note first: what you checked, or what is missing.'); return; }
    setBusy(true);
    setFailure(null);
    setDone(null);
    const result = await api.admin.setProfessionalVerification(account.id, status, note.trim());
    setBusy(false);
    if (result.error) { setFailure(result.error.message); return; }
    finish(message);
  };

  const setActive = async (active: boolean) => {
    if (!account || reason.trim().length < 3) return;
    setBusy(true);
    setFailure(null);
    setDone(null);
    const result = await api.admin.setUserStatus(account.id, active, reason.trim());
    setBusy(false);
    if (result.error) { setFailure(result.error.message); return; }
    finish(active ? 'The account can sign in again. Its licence is back in the review queue.' : 'The account is suspended and signed out everywhere.');
  };

  const copyNumber = async (number: string) => {
    try {
      await navigator.clipboard.writeText(number);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const licence = account ? licenceSummary(account) : null;
  const replaced = account ? replacedVerifiedNumber(account) : null;
  const isDoctor = account?.platform_role === 'doctor';
  // A clinic's receptionist: an account like any other, with no licence to check.
  const isOfficeStaff = account?.office_staff === true;
  const status = account?.professional_verification_status ?? 'pending';

  return (
    <Dialog open={userId !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[90vh] w-[min(96vw,52rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:rounded-2xl">
        <DialogHeader className="border-b px-6 py-5 text-left">
          <DialogTitle className="text-xl">{account ? account.name || 'Unnamed account' : 'Account'}</DialogTitle>
          <DialogDescription>{account ? account.email : loadError ? 'Not loaded' : 'Loading…'}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 text-sm">
          {loadError && <p role="alert" className="text-destructive">{loadError}</p>}
          {!loadError && !account && (
            <div className="flex min-h-48 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" aria-label="Loading" /></div>
          )}
          {account && licence && (
            <div className="space-y-6">
              <div className="flex flex-wrap gap-2">
                <Badge variant={account.is_active ? 'outline' : 'destructive'}>{account.is_active ? 'Active' : 'Suspended'}</Badge>
                {isOfficeStaff ? <Badge variant="secondary">Office staff</Badge> : isDoctor ? <VerificationBadge status={status} /> : <Badge variant="secondary">Administrator</Badge>}
              </div>
              {done && <p role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-3">{done}</p>}
              {failure && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-destructive">{failure}</p>}

              {isDoctor && !isOfficeStaff && (
                <section className="space-y-3 rounded-2xl border p-5" aria-labelledby="account-licence">
                  <h3 id="account-licence" className="text-base font-semibold">Licence</h3>
                  {licence.number ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono text-lg">{licence.number}</span>
                      <Button variant="outline" size="sm" onClick={() => void copyNumber(licence.number ?? '')}>
                        {copied ? <Check className="mr-2 h-4 w-4" aria-hidden /> : <Copy className="mr-2 h-4 w-4" aria-hidden />}{copied ? 'Copied' : 'Copy number'}
                      </Button>
                    </div>
                  ) : (
                    <p className="text-muted-foreground">No licence number was given. It is optional when an account is set up, so there is nothing to check yet.</p>
                  )}
                  <DetailGrid
                    pairs={[
                      ['Regulator', licence.college ?? 'Not known'],
                      ['Practises in', licence.region ?? 'Not given'],
                      ['Specialty', account.specialty],
                      ['Checked', account.professional_verified_at ? `${verificationLabel(status)} on ${dateOnly(account.professional_verified_at)}` : verificationLabel(status)],
                      ['Last note', account.professional_verification_notes],
                    ]}
                  />
                  {replaced && (
                    <p className="rounded-lg border border-warning/40 bg-warning/10 p-3">
                      The number was changed after it was verified. The one checked before was <span className="font-mono">{replaced}</span>, so this one needs checking again.
                    </p>
                  )}
                  {account.is_active && (
                    <div className="space-y-3 border-t pt-4">
                      <div className="space-y-2">
                        <Label htmlFor="licence-note">Note</Label>
                        <Textarea id="licence-note" rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} placeholder="What you checked on the register, or what is missing" />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button disabled={busy || !licence.number || status === 'verified'} onClick={() => void decide('verified', 'Recorded as verified.')}>Verify licence</Button>
                        <Button variant="outline" disabled={busy} onClick={() => void decide('needs_more_information', 'Recorded as waiting on the clinician.')}>Ask for more</Button>
                        <Button variant="outline" disabled={busy || status === 'rejected'} onClick={() => void decide('rejected', 'Recorded as rejected.')}>Reject</Button>
                        {status !== 'pending' && <Button variant="ghost" disabled={busy} onClick={() => void decide('pending', 'Returned to the review queue.')}>Back to review</Button>}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        These record your decision and who made it. They do not stop the account, and GPTDoc does not write to the clinician: to stop it, suspend the account below; to ask for something,{' '}
                        <a className="underline" href={`mailto:${account.email}`}><Mail className="mr-1 inline h-3 w-3" aria-hidden />email {account.email}</a>.
                      </p>
                    </div>
                  )}
                </section>
              )}

              <section className="space-y-3 rounded-2xl border p-5" aria-labelledby="account-plan">
                <h3 id="account-plan" className="text-base font-semibold">Plan</h3>
                <AccessCell row={account} />
                <DetailGrid
                  pairs={[
                    ['Stripe says', account.plan_key === 'none' ? 'Never subscribed' : account.subscription_status.replace(/_/g, ' ')],
                    [account.cancel_at_period_end ? 'Cancels on' : 'Period ends', account.current_period_end ? dateOnly(account.current_period_end) : null],
                    ['Stripe customer', account.stripe_customer_id],
                    ['In clinics', account.organizations?.join(', ')],
                  ]}
                />
              </section>

              <section className="space-y-3 rounded-2xl border p-5" aria-labelledby="account-sign-in">
                <h3 id="account-sign-in" className="text-base font-semibold">Sign-in</h3>
                <DetailGrid
                  pairs={[
                    ['Signed up', dateTime(account.created_at)],
                    ['Email address', account.email_confirmed_at ? `Confirmed ${dateOnly(account.email_confirmed_at)}` : 'Not confirmed yet'],
                    ['Last sign-in', account.last_sign_in_at ? dateTime(account.last_sign_in_at) : 'Never'],
                  ]}
                />
                <ul className="space-y-1 text-muted-foreground">
                  {(detail?.recentSignIns ?? []).length === 0 && <li>No sign-in attempt on record</li>}
                  {(detail?.recentSignIns ?? []).map((attempt, index) => (
                    <li key={`${attempt.created_at}-${index}`}>
                      {dateTime(attempt.created_at)} · {attempt.succeeded ? 'signed in' : `refused (${(attempt.failure_reason || 'unknown').replace(/_/g, ' ')})`}
                      {attempt.ip_address ? ` · ${attempt.ip_address}` : ''}
                    </li>
                  ))}
                </ul>
              </section>

              {isDoctor && (
                <section className="space-y-3 rounded-2xl border border-destructive/30 p-5" aria-labelledby="account-stop">
                  <h3 id="account-stop" className="text-base font-semibold">{account.is_active ? 'Suspend this account' : 'Restore this account'}</h3>
                  <p className="text-muted-foreground">
                    {account.is_active
                      ? 'Signs the account out everywhere and refuses everything it asks for, at once, until it is restored. Nothing it wrote is deleted. The reason is emailed to the account’s address.'
                      : 'Lets the account sign in again. Its licence goes back to the review queue.'}
                  </p>
                  {account.is_active && !stopping ? (
                    <Button variant="destructive" onClick={() => { setStopping(true); setFailure(null); }}>Suspend account…</Button>
                  ) : (
                    <div className="space-y-3">
                      <div className="space-y-2">
                        <Label htmlFor="account-reason">{account.is_active ? 'Reason, as the clinician will read it' : 'Reason, for the record'}</Label>
                        <Textarea id="account-reason" rows={3} maxLength={240} value={reason} onChange={(event) => setReason(event.target.value)} />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {account.is_active && <Button variant="outline" disabled={busy} onClick={() => { setStopping(false); setReason(''); }}>Cancel</Button>}
                        <Button variant={account.is_active ? 'destructive' : 'default'} disabled={busy || reason.trim().length < 3} onClick={() => void setActive(!account.is_active)}>
                          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{account.is_active ? 'Suspend account' : 'Restore account'}
                        </Button>
                      </div>
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
        <DialogFooter className="border-t px-6 py-4">
          <Button variant="secondary" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Loads on mount and whenever `reloadKey` changes. What was loaded stays on
 * screen while the next answer is fetched, so a list does not blink to a
 * spinner each time a row in it changes.
 */
function useAdminLoad<T>(loader: () => Promise<Result<T>>, reloadKey = 'once') {
  const loaderRef = useRef(loader);
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  useEffect(() => { loaderRef.current = loader; }, [loader]);
  useEffect(() => {
    let active = true;
    void loaderRef.current().then((result) => {
      if (!active) return;
      setState(result.error ? { data: null, error: result.error.message } : { data: result.data, error: null });
    });
    return () => { active = false; };
  }, [reloadKey]);
  return state;
}

function useDebounced<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

function SortableTh({ label, column, sortBy, sortDir, onSort }: {
  label: string; column: string; sortBy: string; sortDir: 'asc' | 'desc'; onSort: (column: string) => void;
}) {
  const active = sortBy === column;
  return (
    <th className="p-3 font-medium" aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button
        type="button"
        className={`inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-left hover:text-foreground ${active ? 'text-foreground' : ''}`}
        onClick={() => onSort(column)}
        aria-label={`Sort by ${label}`}
      >
        <span>{label}</span>
        {active ? (sortDir === 'asc' ? <ArrowUp className="h-3.5 w-3.5" aria-hidden /> : <ArrowDown className="h-3.5 w-3.5" aria-hidden />) : <ArrowUpDown className="h-3.5 w-3.5 opacity-40" aria-hidden />}
      </button>
    </th>
  );
}

function AccountCell({ name, email, administrator = false, suspended = false }: { name: string | null; email: string; administrator?: boolean; suspended?: boolean }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 font-medium">
        {name || 'Unnamed'}
        {administrator && <Badge variant="secondary">Administrator</Badge>}
        {suspended && <Badge variant="destructive">Suspended</Badge>}
      </div>
      <div className="text-xs text-muted-foreground">{email}</div>
    </div>
  );
}

function LicenceCell({ row }: { row: LicenceColumns & { office_staff?: boolean } }) {
  const licence = licenceSummary(row);
  if (row.office_staff) return <span className="text-muted-foreground">Office staff: none needed</span>;
  if (!licence.number) return <span className="text-muted-foreground">No number given</span>;
  const replaced = replacedVerifiedNumber(row);
  return (
    <div>
      <span className="font-mono">{licence.number}</span>
      <div className="text-xs text-muted-foreground">{[licence.college, licence.region].filter(Boolean).join(' · ') || 'Regulator not known'}</div>
      {replaced && <div className="text-xs font-medium text-foreground">Changed since it was verified</div>}
    </div>
  );
}

const TONE_DOT: Record<AccessSummary['tone'], string> = {
  paying: 'bg-primary',
  trial: 'bg-muted-foreground/50',
  attention: 'bg-warning',
  stopped: 'bg-destructive',
  neutral: 'bg-muted-foreground/30',
};

function AccessCell({ row }: { row: AdminAccountAccess & { plan_key?: string | null; office_staff?: boolean } }) {
  return <SummaryCell summary={accessSummary(row, dateOnly)} />;
}

function SeatsCell({ status, seats, members, periodEnd, cancels }: { status: string | null; seats: number | null; members: number; periodEnd: string | null; cancels: boolean | null }) {
  const summary = clinicSeats(status, seats, members);
  const running = status === 'active' || status === 'past_due';
  return (
    <>
      <SummaryCell summary={summary} />
      {running && periodEnd && <div className="pl-4 text-xs text-muted-foreground">{cancels ? 'Cancels' : 'Renews'} {dateOnly(periodEnd)}</div>}
    </>
  );
}

function SummaryCell({ summary }: { summary: AccessSummary }) {
  return (
    <div>
      <div className="flex items-center gap-2 font-medium">
        <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${TONE_DOT[summary.tone]}`} aria-hidden />
        {summary.label}
      </div>
      {summary.detail && <div className="pl-4 text-xs text-muted-foreground">{summary.detail}</div>}
    </div>
  );
}

function VerificationBadge({ status }: { status: string }) {
  const variant = status === 'verified' ? 'default' : status === 'suspended' || status === 'rejected' ? 'destructive' : 'secondary';
  return <Badge variant={variant}>{verificationLabel(status)}</Badge>;
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex min-h-dvh items-center justify-center bg-background p-6">{children}</div>;
}
function SectionHeading({ title, description }: { title: string; description: string }) {
  return <div><h2 className="text-2xl font-semibold tracking-tight">{title}</h2><p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p></div>;
}
function PageLoading() {
  return <div className="flex min-h-48 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" aria-label="Loading" /></div>;
}
function PageError({ message }: { message: string }) {
  return <Card className="border-destructive/40"><CardContent role="alert" className="p-5 text-sm text-destructive">{message}</CardContent></Card>;
}
function dateOnly(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
function dateTime(value: unknown) {
  return typeof value === 'string' && value ? new Date(value).toLocaleString() : '—';
}
function display(value: unknown) {
  if (value == null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value)) return dateTime(value);
  return String(value);
}
const COLUMN_TITLES: Record<string, string> = { has_error: 'Failed', reason: 'Why', occurred_at: 'When', started_at: 'Started', received_at: 'Received', event_type: 'Event' };
function SimpleTable({ title, rows, columns, empty = 'No records' }: { title?: string; rows: object[]; columns: string[]; empty?: string }) {
  return (
    <Card className="min-w-0 overflow-hidden">
      {title && <CardHeader className="pb-3"><CardTitle className="text-base">{title}</CardTitle></CardHeader>}
      <CardContent className="relative overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-y bg-muted/30 text-left text-xs text-muted-foreground">
              {columns.map((column) => <th key={column} className="p-3 font-medium capitalize">{COLUMN_TITLES[column] ?? column.replace(/_/g, ' ')}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td className="p-5 text-muted-foreground" colSpan={columns.length}>{empty}</td></tr>
            ) : rows.map((row, index) => (
              <tr key={tableKey(row, index)} className="border-b last:border-0">
                {columns.map((column) => (
                  <td key={column} className={column === 'reason' ? 'min-w-56 max-w-md p-3 text-muted-foreground' : 'max-w-64 truncate p-3'} title={column === 'reason' ? undefined : display(tableValue(row, column))}>
                    {column === 'reason' ? stripeReason(tableValue(row, column)) : column === 'status' || column === 'outcome'
                      ? <Badge variant={['success', 'processed'].includes(String(tableValue(row, column))) ? 'default' : 'secondary'} className="capitalize">{display(tableValue(row, column)).replace(/_/g, ' ')}</Badge>
                      : display(tableValue(row, column))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
function Pagination({ page, pageSize, total, onChange, onPageSizeChange }: { page: number; pageSize: number; total: number; onChange: (page: number) => void; onPageSizeChange?: (size: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-muted-foreground">{total} in all · Page {page} of {pages}</p>
        {onPageSizeChange && (
          <div className="flex items-center gap-2">
            <Label className="text-xs text-muted-foreground">Rows</Label>
            <Select value={String(pageSize)} onValueChange={(value) => onPageSizeChange(Number(value))}>
              <SelectTrigger className="h-8 w-[4.5rem]" aria-label="Rows per page"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PAGE_SIZE_OPTIONS.map((size) => <SelectItem key={size} value={String(size)}>{size}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</Button>
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

function DetailGrid({ pairs }: { pairs: Array<[string, unknown]> }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      {pairs.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="break-words font-medium">{display(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
function tableValue(row: object, column: string): unknown { return (row as Record<string, unknown>)[column]; }
function tableKey(row: object, index: number): string | number {
  const id = tableValue(row, 'id') ?? tableValue(row, 'user_id') ?? tableValue(row, 'event_id');
  return typeof id === 'string' || typeof id === 'number' ? id : index;
}
function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: string[][] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>{options.map(([id, text]) => <SelectItem key={id} value={id}>{text}</SelectItem>)}</SelectContent>
    </Select>
  );
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="space-y-2"><Label>{label}</Label>{children}</div>;
}
