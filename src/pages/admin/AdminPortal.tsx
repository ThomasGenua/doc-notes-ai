import { PasswordInput } from '@/components/auth/PasswordInput';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  Activity, ArrowDown, ArrowUp, ArrowUpDown, Building2, CreditCard, Gauge, Link2, Loader2, LogOut,
  Settings, ShieldCheck, UserCog, Users, BadgeCheck, CircleCheck, Layers3, Unplug,
} from 'lucide-react';
import {
  api,
  type AdminDashboardData,
  type AdminUserDetailResponse,
  type AdminUserSummary,
  type Result,
} from '@/lib/api/client';
import { useLanguage } from '@/hooks/useLanguage';
import { useAuth } from '@/hooks/useAuth';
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
import { ThemeToggle } from '@/components/ThemeToggle';
import { Brand } from '@/components/Brand';
import { SignalArt } from '@/components/SignalArt';

export type AdminSection =
  | 'dashboard' | 'users' | 'verifications' | 'organizations' | 'integrations'
  | 'subscriptions' | 'system' | 'audit' | 'settings';

const navigation = [
  ['dashboard', 'Dashboard', Gauge],
  ['users', 'Users', Users],
  ['verifications', 'Verifications', UserCog],
  ['organizations', 'Organizations', Building2],
  ['integrations', 'Integrations (future)', Link2],
  ['subscriptions', 'Subscriptions', CreditCard],
  ['system', 'System health', Activity],
  ['audit', 'Audit', ShieldCheck],
  ['settings', 'Settings', Settings],
] as const;

const PAGE_SIZE_OPTIONS = [5, 10, 20, 50] as const;
const DEFAULT_PAGE_SIZE = 5;

function SortableTh({
  label, column, sortBy, sortDir, onSort, className = 'p-3 font-medium',
}: {
  label: string; column: string; sortBy: string; sortDir: 'asc' | 'desc';
  onSort: (column: string) => void; className?: string;
}) {
  const active = sortBy === column;
  return (
    <th scope="col" className={className} aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button
        type="button"
        className={`inline-flex min-h-10 items-center gap-1 rounded-md px-1 py-0.5 text-left hover:text-foreground ${active ? 'text-foreground' : ''}`}
        onClick={() => onSort(column)}
        aria-label={`Sort by ${label}`}
      >
        <span>{label}</span>
        {active ? (sortDir === 'asc' ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />) : <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />}
      </button>
    </th>
  );
}

function dateOnly(value?: string | null) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}



export default function AdminPortal({ section }: { section: AdminSection }) {
  const { user, loading: authLoading, signOut } = useAuth();
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied'>('checking');
  const [pendingVerificationCount, setPendingVerificationCount] = useState<number | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { setAccess('denied'); return; }
    if (user.platformRole && user.platformRole !== 'superadmin') {
      setAccess('denied');
      return;
    }
    void api.admin.session().then(({ error }) => setAccess(error ? 'denied' : 'allowed'));
  }, [authLoading, user]);

  useEffect(() => {
    if (access !== 'allowed') return;
    void api.admin.dashboard().then(({ data }) => {
      const n = data?.metrics?.pending_verifications;
      if (typeof n === 'number') setPendingVerificationCount(n);
    });
  }, [access, section]);

  if (!authLoading && !user) return <Navigate to="/auth" replace />;
  if (authLoading || access === 'checking') return <Centered><Loader2 className="h-7 w-7 animate-spin text-primary" /></Centered>;
  if (access === 'denied') {
    return (
      <Centered>
        <div className="max-w-md text-center">
          <ShieldCheck className="mx-auto mb-4 h-10 w-10 text-muted-foreground" />
          <h1 className="text-2xl font-semibold">Superadmin access required</h1>
          <p className="mt-2 text-sm text-muted-foreground">This portal is only available to Superadmin accounts. Access is enforced by the API.</p>
          <Button asChild className="mt-5"><Link to="/app">Return to GPTDoc</Link></Button>
        </div>
      </Centered>
    );
  }

  return (
    <div className="workspace-canvas flex min-h-dvh">
      <aside className="brand-rail sticky top-0 hidden h-dvh w-56 shrink-0 overflow-y-auto border-r border-sidebar-border lg:flex lg:flex-col xl:w-64">
        <Link to="/admin/dashboard" className="flex min-h-20 items-center gap-3 border-b border-sidebar-border px-5 py-5">
          <div>
            <Brand onDark />
            <div className="mt-2 text-xs text-sidebar-foreground">Superadmin Portal</div>
          </div>
        </Link>
        <nav className="flex-1 space-y-1 p-3" aria-label="Superadmin">
          {navigation.map(([id, label, Icon]) => {
            const text = id === 'verifications' && pendingVerificationCount != null
              ? `Verifications (${pendingVerificationCount})`
              : label;
            return (
            <Link
              key={id}
              to={`/admin/${id}`}
              aria-current={section === id ? 'page' : undefined}
              className={`flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium ${section === id ? 'bg-sidebar-primary text-sidebar-primary-foreground' : 'text-sidebar-foreground hover:bg-sidebar-accent'}`}
            >
              <span className={`rail-icon ${section === id ? 'rail-icon-active' : ''}`}><Icon className="size-4" aria-hidden="true" /></span>{text}
            </Link>
            );
          })}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex min-h-16 items-center border-b bg-card px-4 md:px-6">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-primary">Platform administration</p>
            <h1 className="text-lg font-semibold capitalize">{section.replace('-', ' ')}</h1>
          </div>
          <div className="ml-auto flex items-center gap-1 sm:gap-3">
            <ThemeToggle />
            <span className="hidden max-w-52 truncate text-sm text-muted-foreground sm:inline">{user?.email}</span>
            <Button variant="outline" size="sm" onClick={() => void signOut()}><LogOut className="mr-2 h-4 w-4" />Sign out</Button>
          </div>
        </header>
        <nav className="flex flex-wrap gap-1 border-b bg-card p-2 lg:hidden" aria-label="Superadmin sections">
          {navigation.map(([id, label]) => {
            const text = id === 'verifications' && pendingVerificationCount != null
              ? `Verifications (${pendingVerificationCount})`
              : label;
            return (
            <Button asChild key={id} variant={section === id ? 'secondary' : 'ghost'} size="sm">
              <Link to={`/admin/${id}`} aria-current={section === id ? 'page' : undefined}>{text}</Link>
            </Button>
            );
          })}
        </nav>
        <main className="mx-auto w-full max-w-[100rem] p-4 md:p-7">
          {section === 'dashboard' && <Dashboard />}
          {section === 'users' && <UserManagement />}
          {section === 'verifications' && <VerificationQueue />}
          {section === 'organizations' && <Organizations />}
          {section === 'integrations' && <Integrations />}
          {section === 'subscriptions' && <Subscriptions />}
          {section === 'system' && <SystemHealth />}
          {section === 'audit' && <Audit />}
          {section === 'settings' && <SettingsPage />}
        </main>
      </div>
    </div>
  );
}

function Dashboard() {
  const { language } = useLanguage();
  const { data, loading, error } = useAdminLoad(() => api.admin.dashboard());
  if (loading) return <PageLoading />;
  if (error) return <PageError message={error} />;
  const metrics: Partial<AdminDashboardData['metrics']> & Record<string, number | undefined> = data?.metrics ?? {};
  const cards: Array<[string, number | undefined, typeof Users, string]> = [
    ['Total users', metrics.total_users, Users, 'tone-mint'],
    ['Active users', metrics.active_users, Activity, 'tone-mint'],
    [language === 'fr' ? 'Abonnements payants actifs' : 'Active paid subscriptions', metrics.active_subscriptions, CreditCard, 'tone-violet'],
    [language === 'fr' ? 'Essais en cours' : 'Subscriptions in trial', metrics.trialing_subscriptions, CreditCard, 'tone-mint'],
    ['Pending verifications', metrics.pending_verifications, UserCog, 'tone-sun'],
    ['Verified doctors', metrics.verified_doctors, BadgeCheck, 'tone-mint'],
    [language === 'fr' ? 'Médecins avec abonnement payant' : 'Paying doctors', metrics.pro_users, Layers3, 'tone-violet'],
    [language === 'fr' ? 'Personnel avec abonnement payant' : 'Paying admin staff', metrics.admin_staff_subscriptions, CreditCard, 'tone-sun'],
    ['Connected OSCAR installations', metrics.connected_oscar_installations, Link2, 'tone-sun'],
    ['Connection issues', metrics.failed_oscar_connections, Unplug, 'tone-coral'],
  ];
  return (
    <div className="space-y-6">
      <SectionHeading title="Platform dashboard" description="Live operational metadata from the database. No clinical records are exposed here." />
      <div className="grid grid-cols-2 gap-3 lg:gap-4 xl:grid-cols-4">
        {cards.map(([label, value, Icon, tone]) => (
          <Card key={label} className={`admin-metric bg-tone text-tone-foreground ${tone}`}>
            <CardContent className="flex h-full flex-col items-start p-4 sm:p-5">
              <span className="icon-chip icon-chip-solid mb-4 size-9"><Icon className="size-[18px]" aria-hidden="true" /></span>
              <p className="flex-1 text-sm font-medium">{label}</p>
              <p className="mt-1 font-display text-4xl font-semibold tabular-nums tracking-tight">{value ?? '—'}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="space-y-6">
        <PaginatedSimpleTable
          title="Recent integration activity"
          rows={data?.recentIntegrationActivity ?? []}
          columns={['event_type', 'organization_name', 'integration_name', 'outcome', 'created_at']}
          pageSize={10}
        />
        <PaginatedSimpleTable
          title="Recent system issues"
          rows={data?.recentSystemIssues ?? []}
          columns={['source', 'category', 'occurred_at']}
          pageSize={10}
        />
      </div>
    </div>
  );
}

function UserManagement() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [role, setRole] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [sortBy, setSortBy] = useState('registered');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [nonce, setNonce] = useState(0);
  const [detail, setDetail] = useState<AdminUserDetailResponse | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [suspendReason, setSuspendReason] = useState('');
  const [showSuspendForm, setShowSuspendForm] = useState(false);
  const [busy, setBusy] = useState(false);

  const onSortUsers = (column: string) => {
    setPage(1);
    if (sortBy === column) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortBy(column); setSortDir(column === 'name' || column === 'email' ? 'asc' : 'desc'); }
  };

  const loader = useCallback(
    () => api.admin.users({
      search,
      status: status === 'all' ? '' : status,
      role: role === 'all' ? '' : role,
      page,
      pageSize,
      sortBy,
      sortDir,
    }),
    [search, status, role, page, pageSize, sortBy, sortDir],
  );
  const { data, loading, error } = useAdminLoad(loader, `${search}|${status}|${role}|${page}|${pageSize}|${sortBy}|${sortDir}|${nonce}`);
  const refresh = () => setNonce((value) => value + 1);

  const openDetail = async (row: AdminUserSummary) => {
    setDetailOpen(true);
    setDetail(null);
    setDetailLoading(true);
    setShowSuspendForm(false);
    setSuspendReason('');
    const result = await api.admin.userDetail(row.id);
    setDetailLoading(false);
    if (result.error || !result.data) {
      window.alert(result.error?.message ?? 'Could not load user');
      setDetailOpen(false);
      return;
    }
    setDetail(result.data);
  };

  const setUserRole = async (row: AdminUserSummary, nextRole: AdminUserSummary['platform_role']) => {
    if (!window.confirm(`Change ${row.email} to ${nextRole}?`)) return;
    const { error: actionError } = await api.admin.setUserRole(row.id, nextRole);
    if (actionError) window.alert(actionError.message); else refresh();
  };

  const confirmSuspend = async () => {
    if (!detail || suspendReason.trim().length < 3) return;
    setBusy(true);
    const { error: actionError } = await api.admin.setUserStatus(detail.user.id, false, suspendReason.trim());
    setBusy(false);
    if (actionError) {
      window.alert(actionError.message);
      return;
    }
    setShowSuspendForm(false);
    setSuspendReason('');
    setDetailOpen(false);
    refresh();
  };

  const reactivate = async () => {
    if (!detail) return;
    const reason = window.prompt(`Reactivate ${detail.user.email}. Enter a reason:`, 'Reactivated by administrator')?.trim();
    if (!reason) return;
    setBusy(true);
    const { error: actionError } = await api.admin.setUserStatus(detail.user.id, true, reason);
    setBusy(false);
    if (actionError) window.alert(actionError.message);
    else {
      setDetailOpen(false);
      refresh();
    }
  };

  const total = data?.total ?? 0;

  return (
    <div className="space-y-5">
      <SectionHeading
        title="User management"
        description="Name and email in the table. Open View for full details, suspend, or reactivate. Verification is handled on the Verifications page."
      />
      <div className="admin-filters grid gap-3 md:grid-cols-3">
        <Input
          aria-label="Search users"
          placeholder="Search name or email"
          value={search}
          onChange={(event) => { setPage(1); setSearch(event.target.value); }}
        />
        <FilterSelect value={status} onChange={(value) => { setPage(1); setStatus(value); }} options={[['all', 'All statuses'], ['active', 'Active'], ['suspended', 'Suspended']]} />
        <FilterSelect value={role} onChange={(value) => { setPage(1); setRole(value); }} options={[['all', 'All account types'], ['doctor', 'Doctor'], ['admin_staff', 'Admin staff'], ['superadmin', 'Superadmin']]} />
      </div>
      {loading ? <PageLoading /> : error ? <PageError message={error} /> : (
        <>
          <div className="min-w-0 overflow-x-auto rounded-2xl border bg-card shadow-card">
            <table className="admin-table" role="table">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <SortableTh label="User" column="name" sortBy={sortBy} sortDir={sortDir} onSort={onSortUsers} />
                  <SortableTh label="Status" column="status" sortBy={sortBy} sortDir={sortDir} onSort={onSortUsers} />
                  <SortableTh label="Account type" column="role" sortBy={sortBy} sortDir={sortDir} onSort={onSortUsers} />
                  <SortableTh label="Plan" column="plan" sortBy={sortBy} sortDir={sortDir} onSort={onSortUsers} />
                  <SortableTh label="Registered" column="registered" sortBy={sortBy} sortDir={sortDir} onSort={onSortUsers} />
                  <th scope="col" className="p-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(data?.users ?? []).map((row) => (
                  <tr key={row.id} className="border-b last:border-0">
                    <td data-label="User" className="p-3">
                      <div className="font-medium">{row.name || 'Unnamed'}</div>
                      <div className="text-xs text-muted-foreground">{row.email}</div>
                    </td>
                    <td data-label="Status" className="p-3"><Status value={row.is_active ? 'active' : 'suspended'} /></td>
                    <td data-label="Account type" className="p-3">
                      <Select value={row.platform_role} onValueChange={(value) => void setUserRole(row, value as AdminUserSummary['platform_role'])}>
                        <SelectTrigger className="w-36" aria-label="Account type"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="doctor">Doctor</SelectItem>
                          <SelectItem value="admin_staff">Admin staff</SelectItem>
                          <SelectItem value="superadmin">Superadmin</SelectItem>
                        </SelectContent>
                      </Select>
                    </td>
                    <td data-label="Plan" className="p-3">{row.plan_key}</td>
                    <td data-label="Registered" className="whitespace-nowrap p-3 text-muted-foreground">{dateOnly(row.created_at)}</td>
                    <td data-label="Actions" className="p-3">
                      <Button variant="outline" size="sm" onClick={() => void openDetail(row)}>View</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={pageSize} total={total} onChange={setPage} onPageSizeChange={(n) => { setPage(1); setPageSize(n); }} />
        </>
      )}

      <Dialog open={detailOpen} onOpenChange={(open) => { setDetailOpen(open); if (!open) { setShowSuspendForm(false); setDetail(null); } }}>
        <DialogContent className="flex max-h-[90vh] w-[min(96vw,52rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:rounded-2xl">
          <DialogHeader className="border-b bg-mint-wash/55 py-5 pl-5 pr-12 text-left">
            <DialogTitle className="text-xl">User profile</DialogTitle>
            <DialogDescription>Full account details for platform administration.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {detailLoading && (
              <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm">Loading user…</p>
              </div>
            )}
            {!detailLoading && detail && (
              <div className="space-y-6">
                <div className="rounded-2xl border border-violet-ink/20 bg-violet-wash/45 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="break-words text-xl font-semibold">{detail.user.name || 'Unnamed'}</h3>
                      <p className="text-sm text-muted-foreground">{detail.user.email}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Status value={detail.user.is_active ? 'active' : 'suspended'} />
                      <Status value={detail.user.professional_verification_status} />
                      <Badge variant="outline" className="capitalize">{detail.user.platform_role.replace('_', ' ')}</Badge>
                    </div>
                  </div>
                </div>
                <DetailGrid
                  pairs={[
                    ...(detail.user.platform_role === 'admin_staff' ? [
                      ['Job title', detail.user.user_metadata?.job_title],
                      ['Clinic or organisation', detail.user.user_metadata?.organization_name],
                    ] : [
                      ['Licence / doctor number', detail.user.license_number],
                      ['Regulator', detail.user.licensing_college],
                      ['Specialty', detail.user.specialty],
                    ]) as Array<[string, unknown]>,
                    ['Country', detail.user.country],
                    ['Region', detail.user.province],
                    ['Plan', `${detail.user.plan_key} (${detail.user.subscription_status})`],
                    ['Organizations', (detail.user.organizations || []).join(', ') || '—'],
                    ['Created', dateTime(detail.user.created_at)],
                    ['Last sign in', dateTime(detail.user.last_sign_in_at)],
                    ['Admin notes', detail.user.professional_verification_notes],
                  ]}
                />
                <div>
                  <h4 className="mb-2 text-sm font-semibold">Most recent sign-in attempts</h4>
                  <ul className="space-y-1 rounded-xl border p-4 text-sm text-muted-foreground">
                    {(detail.recentSignIns ?? []).length === 0 && <li>No recorded attempts</li>}
                    {(detail.recentSignIns ?? []).map((attempt, index) => (
                      <li key={`${attempt.created_at}-${index}`}>
                        {dateTime(attempt.created_at)} — {attempt.succeeded ? 'success' : `failed (${attempt.failure_reason || 'unknown'})`}
                        {attempt.ip_address ? ` · ${attempt.ip_address}` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
                {(detail.uploads?.length ?? 0) > 0 && (
                  <div>
                    <h4 className="mb-2 text-sm font-semibold">Uploads</h4>
                    <ul className="space-y-1 rounded-xl border p-4 text-sm">
                      {detail.uploads.map((upload) => (
                        <li key={upload.id}>{upload.file_name || upload.storage_path} · {dateTime(upload.created_at)}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {showSuspendForm && (
                  <div className="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4">
                    <Label htmlFor="suspend-reason">Suspension reason (emailed to the account holder)</Label>
                    <Textarea id="suspend-reason" value={suspendReason} onChange={(e) => setSuspendReason(e.target.value)} rows={4} placeholder="Explain why access is suspended…" />
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" onClick={() => setShowSuspendForm(false)}>Cancel</Button>
                      <Button variant="destructive" disabled={busy || suspendReason.trim().length < 3} onClick={() => void confirmSuspend()}>
                        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Suspend and email
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          <DialogFooter className="gap-2 border-t px-6 py-4 sm:justify-between">
            <div className="flex flex-wrap gap-2">
              {detail && !detailLoading && detail.user.platform_role !== 'superadmin' && detail.user.is_active && !showSuspendForm && (
                <Button variant="destructive" onClick={() => setShowSuspendForm(true)}>Suspend account</Button>
              )}
              {detail && !detailLoading && !detail.user.is_active && (
                <Button variant="outline" disabled={busy} onClick={() => void reactivate()}>
                  {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Reactivate
                </Button>
              )}
            </div>
            <Button variant="secondary" onClick={() => setDetailOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function VerificationQueue() {
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [sortBy, setSortBy] = useState('registered');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [nonce, setNonce] = useState(0);
  const [detail, setDetail] = useState<AdminUserDetailResponse | null>(null);
  const [open, setOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [reason, setReason] = useState('Reviewed by administrator');
  const [busy, setBusy] = useState(false);

  const onSortVerifications = (column: string) => {
    setPage(1);
    if (sortBy === column) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortBy(column); setSortDir(column === 'name' || column === 'licence' ? 'asc' : 'desc'); }
  };

  const loader = useCallback(
    () => api.admin.verifications({ status, page, pageSize, sortBy, sortDir }),
    [status, page, pageSize, sortBy, sortDir],
  );
  const { data, loading, error } = useAdminLoad(loader, `${status}|${page}|${pageSize}|${sortBy}|${sortDir}|${nonce}`);

  const openDetail = async (id: string) => {
    setOpen(true);
    setDetail(null);
    setDetailLoading(true);
    const result = await api.admin.userDetail(id);
    setDetailLoading(false);
    if (result.error || !result.data) {
      window.alert(result.error?.message ?? 'Could not load application');
      setOpen(false);
      return;
    }
    setDetail(result.data);
  };

  const decide = async (id: string, next: 'verified' | 'rejected' | 'needs_more_information') => {
    if (reason.trim().length < 3) {
      window.alert('Enter a short review note');
      return;
    }
    setBusy(true);
    const result = await api.admin.setProfessionalVerification(id, next, reason.trim());
    setBusy(false);
    if (result.error) {
      window.alert(result.error.message);
      return;
    }
    setOpen(false);
    setNonce((value) => value + 1);
  };

  return (
    <div className="space-y-4">
      <SectionHeading title="Verifications" description="Review doctor registration details. Rejected doctors can sign in again and resubmit updated information." />
      <div className="admin-filters flex flex-wrap items-end gap-3">
        <div>
          <Label>Status filter</Label>
          <Select value={status} onValueChange={(value) => { setPage(1); setStatus(value); }}>
            <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="needs_more_information">Needs more information</SelectItem>
              <SelectItem value="verified">Verified</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
              <SelectItem value="suspended">Suspended</SelectItem>
              <SelectItem value="all">All</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-[min(100%,15rem)] flex-1">
          <Label>Default review note</Label>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </div>
      {loading ? <PageLoading /> : error ? <PageError message={error} /> : (
        <>
          <div className="min-w-0 overflow-x-auto rounded-2xl border bg-card shadow-card">
            <table className="admin-table" role="table">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <SortableTh label="Doctor" column="name" sortBy={sortBy} sortDir={sortDir} onSort={onSortVerifications} />
                  <SortableTh label="Licence" column="licence" sortBy={sortBy} sortDir={sortDir} onSort={onSortVerifications} />
                  <SortableTh label="Status" column="status" sortBy={sortBy} sortDir={sortDir} onSort={onSortVerifications} />
                  <SortableTh label="Subscription" column="subscription" sortBy={sortBy} sortDir={sortDir} onSort={onSortVerifications} />
                  <SortableTh label="Registered" column="registered" sortBy={sortBy} sortDir={sortDir} onSort={onSortVerifications} />
                  <th scope="col" className="p-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(data?.verifications ?? []).map((row) => (
                  <tr key={row.id} className="border-b last:border-0">
                    <td data-label="Doctor" className="p-3">
                      <div className="font-medium">{row.name || 'Unnamed'}</div>
                      <div className="text-xs text-muted-foreground">{row.email}</div>
                    </td>
                    <td data-label="Licence" className="p-3">{row.license_number || '—'}</td>
                    <td data-label="Status" className="p-3"><Status value={row.verification_status} /></td>
                    <td data-label="Subscription" className="p-3">{row.subscription_status} ({row.plan_key || 'none'})</td>
                    <td data-label="Registered" className="whitespace-nowrap p-3 text-muted-foreground">{dateOnly(row.created_at)}</td>
                    <td data-label="Actions" className="p-3"><Button size="sm" variant="outline" onClick={() => void openDetail(row.id)}>View</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={pageSize} total={data?.total ?? 0} onChange={setPage} onPageSizeChange={(n) => { setPage(1); setPageSize(n); }} />
        </>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[90vh] w-[min(96vw,52rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:rounded-2xl">
          <DialogHeader className="border-b bg-mint-wash/55 py-5 pl-5 pr-12 text-left">
            <DialogTitle className="text-xl">Verification application</DialogTitle>
            <DialogDescription>All information the doctor submitted for review.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {detailLoading && (
              <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm">Loading application…</p>
              </div>
            )}
            {!detailLoading && detail && (
              <div className="space-y-6 text-sm">
                <div className="rounded-2xl border border-violet-ink/20 bg-violet-wash/45 p-4">
                  <h3 className="break-words text-xl font-semibold">{detail.user.name || 'Unnamed'}</h3>
                  <p className="text-muted-foreground">{detail.user.email}</p>
                </div>
                <DetailGrid
                  pairs={[
                    ['Licence / doctor number', detail.user.license_number],
                    ['Regulator', detail.user.licensing_college],
                    ['Specialty', detail.user.specialty],
                    ['Country', detail.user.country],
                    ['Region', detail.user.province],
                    ['Status', detail.user.professional_verification_status],
                    ['Subscription', `${detail.user.plan_key} (${detail.user.subscription_status})`],
                    ['Notes', detail.user.professional_verification_notes],
                  ]}
                />
                <div>
                  <h4 className="mb-2 font-semibold">Uploads</h4>
                  {(detail.uploads?.length ?? 0) === 0 ? (
                    <p className="text-muted-foreground">No uploads on file for this account.</p>
                  ) : (
                    <ul className="space-y-1 rounded-xl border p-4">
                      {detail.uploads.map((upload) => (
                        <li key={upload.id}>{upload.file_name || upload.storage_path} · {dateTime(upload.created_at)}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="space-y-2">
                  <Label>Review note</Label>
                  <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
                </div>
              </div>
            )}
          </div>
          <DialogFooter className="flex-wrap gap-2 border-t px-6 py-4">
            <Button disabled={busy || detailLoading || !detail} onClick={() => detail && void decide(detail.user.id, 'verified')}>Verify doctor</Button>
            <Button variant="outline" disabled={busy || detailLoading || !detail} onClick={() => detail && void decide(detail.user.id, 'needs_more_information')}>Request more info</Button>
            <Button variant="destructive" disabled={busy || detailLoading || !detail} onClick={() => detail && void decide(detail.user.id, 'rejected')}>Reject</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Organizations() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [nonce, setNonce] = useState(0);
  const [name, setName] = useState('');
  const [country, setCountry] = useState('CA');
  const [subdivision, setSubdivision] = useState('');
  const [saving, setSaving] = useState(false);
  const { data, loading, error } = useAdminLoad(
    () => api.admin.organizations({ page, pageSize }),
    `${page}|${pageSize}|${nonce}`,
  );

  const create = async () => {
    if (name.trim().length < 2) return;
    setSaving(true);
    const result = await api.admin.createOrganization({ name: name.trim(), country, subdivision: subdivision || undefined });
    setSaving(false);
    if (result.error) { window.alert(result.error.message); return; }
    setName('');
    setSubdivision('');
    setNonce((value) => value + 1);
  };

  return (
    <div className="space-y-5">
      <SectionHeading title="Organizations" description="Practice / tenant organizations. Create new ones here; the list starts empty after a clear." />
      <Card>
        <CardHeader><CardTitle className="text-base">New organization</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-4">
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Clinic name" /></Field>
          <Field label="Country"><Input value={country} onChange={(e) => setCountry(e.target.value)} /></Field>
          <Field label="Region"><Input value={subdivision} onChange={(e) => setSubdivision(e.target.value)} placeholder="ON" /></Field>
          <div className="flex items-end"><Button disabled={saving || name.trim().length < 2} onClick={() => void create()}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Create</Button></div>
        </CardContent>
      </Card>
      {loading ? <PageLoading /> : error ? <PageError message={error} /> : (
        <>
          <SimpleTable rows={data?.organizations ?? []} columns={['name', 'country', 'subdivision', 'member_count', 'integration_count', 'connected_integrations', 'created_at']} />
          <Pagination page={page} pageSize={pageSize} total={data?.total ?? 0} onChange={setPage} onPageSizeChange={(n) => { setPage(1); setPageSize(n); }} />
        </>
      )}
    </div>
  );
}

function Integrations() {
  const [reload, setReload] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [page, setPage] = useState(1);
  const { data, loading, error } = useAdminLoad(() => api.admin.integrations(), String(reload));
  const organizations = useAdminLoad(() => api.admin.organizations({ page: 1, pageSize: 100 }));
  const [form, setForm] = useState({ practiceId: '', displayName: 'OSCAR Pro', baseUrl: '', timeZone: 'UTC', mode: 'live' as 'live' | 'test', adapterProfile: 'oscar_rest_v1' as const, clientKey: '', clientSecret: '', apiVersion: '' });
  const [saving, setSaving] = useState(false);
  const create = async () => {
    setSaving(true);
    const { error: createError } = await api.admin.createIntegration({ ...form, clientKey: form.clientKey || undefined, clientSecret: form.clientSecret || undefined, apiVersion: form.apiVersion || undefined });
    setSaving(false);
    if (createError) { window.alert(createError.message); return; }
    setForm({ ...form, baseUrl: '', clientKey: '', clientSecret: '' });
    setReload((value) => value + 1);
  };
  return (
    <div className="space-y-6">
      <SectionHeading title="OSCAR integrations" description="Left as-is for now. Organization-level deployment configuration." />
      <Card>
        <CardHeader><CardTitle className="text-base">Add OSCAR installation</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <Field label="Organization">
            <Select value={form.practiceId} onValueChange={(value) => setForm({ ...form, practiceId: value })}>
              <SelectTrigger><SelectValue placeholder="Choose organization" /></SelectTrigger>
              <SelectContent>{(organizations.data?.organizations ?? []).map((row) => <SelectItem key={row.id} value={row.id}>{row.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Display name"><Input value={form.displayName} onChange={(event) => setForm({ ...form, displayName: event.target.value })} /></Field>
          <Field label="Base URL"><Input type="url" placeholder="https://emr.example.ca/oscar" value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} /></Field>
          <Field label="IANA time zone"><Input placeholder="America/Toronto" value={form.timeZone} onChange={(event) => setForm({ ...form, timeZone: event.target.value })} /></Field>
          <Field label="Mode">
            <Select value={form.mode} onValueChange={(value) => setForm({ ...form, mode: value as 'live' | 'test' })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="live">Live OSCAR</SelectItem><SelectItem value="test">Mock/Test OSCAR</SelectItem></SelectContent>
            </Select>
          </Field>
          {form.mode === 'live' && (
            <>
              <Field label="Connector profile">
                <Select value={form.adapterProfile}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="oscar_rest_v1">OSCAR REST v1 (OAuth 1.0a)</SelectItem></SelectContent></Select>
              </Field>
              <Field label="Registered client key"><Input autoComplete="off" value={form.clientKey} onChange={(event) => setForm({ ...form, clientKey: event.target.value })} /></Field>
              <Field label="Registered client secret"><PasswordInput autoComplete="new-password" value={form.clientSecret} onChange={(event) => setForm({ ...form, clientSecret: event.target.value })}  toggleLabel="Show or hide password"/></Field>
            </>
          )}
          <Field label="OSCAR version (optional)"><Input value={form.apiVersion} onChange={(event) => setForm({ ...form, apiVersion: event.target.value })} /></Field>
          <div className="flex items-end">
            <Button disabled={saving || !form.practiceId || !form.baseUrl || !form.timeZone} onClick={() => void create()}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save installation
            </Button>
          </div>
        </CardContent>
      </Card>
      {loading ? <PageLoading /> : error ? <PageError message={error} /> : (
        <PaginatedSimpleTable
          rows={data?.integrations ?? []}
          columns={['organization_name', 'display_name', 'base_url', 'mode', 'status', 'connected_provider_count', 'last_connection_test_status', 'last_success_at']}
          pageSize={pageSize}
          onPageSizeChange={(n) => { setPage(1); setPageSize(n); }}
        />
      )}
    </div>
  );
}

function Subscriptions() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const { data, loading, error } = useAdminLoad(() => api.admin.subscriptions({ page, pageSize }), `${page}|${pageSize}`);
  if (loading) return <PageLoading />;
  if (error) return <PageError message={error} />;
  return (
    <div className="space-y-5">
      <SectionHeading title="Subscriptions" description="Stripe projection and plan membership." />
      <SimpleTable rows={data?.subscriptions ?? []} columns={['name', 'email', 'plan_key', 'status', 'current_period_end', 'stripe_customer_id']} />
      <Pagination page={page} pageSize={pageSize} total={data?.total ?? 0} onChange={setPage} onPageSizeChange={(n) => { setPage(1); setPageSize(n); }} />
    </div>
  );
}

function SystemHealth() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const { data, loading, error } = useAdminLoad(() => api.admin.system({ page, pageSize }), `${page}|${pageSize}`);
  if (loading) return <PageLoading />;
  if (error) return <PageError message={error} />;
  return (
    <div className="space-y-6">
      <SectionHeading title="System health" description="Operational failures only; secrets and clinical payloads are excluded. Tables are stacked vertically." />
      <SimpleTable title="Scheduled jobs" rows={data?.jobs ?? []} columns={['job', 'outcome', 'started_at', 'has_error']} />
      <Pagination page={page} pageSize={pageSize} total={data?.jobsTotal ?? 0} onChange={setPage} onPageSizeChange={(n) => { setPage(1); setPageSize(n); }} />
      <SimpleTable title="Stripe webhooks" rows={data?.stripeWebhooks ?? []} columns={['event_type', 'status', 'received_at', 'has_error']} />
      <SimpleTable title="OSCAR issues" rows={data?.oscarFailures ?? []} columns={['organization_name', 'mode', 'status', 'last_failure_category', 'last_failure_at']} />
    </div>
  );
}

function Audit() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const { data, loading, error } = useAdminLoad(() => api.admin.audit({ page, pageSize }), `${page}|${pageSize}`);
  if (loading) return <PageLoading />;
  if (error) return <PageError message={error} />;
  return (
    <div className="space-y-5">
      <SectionHeading title="Platform audit" description="Administrative and integration metadata." />
      <SimpleTable rows={data?.events ?? []} columns={['created_at', 'event_type', 'actor_email', 'organization_name', 'target_type', 'outcome']} />
      <Pagination page={page} pageSize={pageSize} total={data?.total ?? 0} onChange={setPage} onPageSizeChange={(n) => { setPage(1); setPageSize(n); }} />
    </div>
  );
}

function SettingsPage() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [adminForm, setAdminForm] = useState({ email: '', password: '', fullName: '' });
  const [busy, setBusy] = useState<'password' | 'admin' | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const changePassword = async () => {
    if (newPassword !== confirmPassword) { setMessage('New passwords do not match'); return; }
    setBusy('password');
    setMessage(null);
    const result = await api.admin.changePassword(currentPassword, newPassword);
    setBusy(null);
    if (result.error) { setMessage(result.error.message); return; }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setMessage('Password updated. Other sessions were signed out.');
  };

  const createAdmin = async () => {
    setBusy('admin');
    setMessage(null);
    const result = await api.admin.createAdmin(adminForm);
    setBusy(null);
    if (result.error) { setMessage(result.error.message); return; }
    setAdminForm({ email: '', password: '', fullName: '' });
    setMessage(`Superadmin created: ${result.data?.email}`);
  };

  return (
    <div className="space-y-6">
      <SectionHeading title="Settings" description="Change your Superadmin password or create another Superadmin with the same registration exemptions." />
      {message && <Card><CardContent className="p-4 text-sm">{message}</CardContent></Card>}
      <Card>
        <CardHeader><CardTitle className="text-base">Change password</CardTitle></CardHeader>
        <CardContent className="grid max-w-lg gap-4">
          <Field label="Current password"><PasswordInput value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password"  toggleLabel="Show or hide password"/></Field>
          <Field label="New password"><PasswordInput value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password"  toggleLabel="Show or hide password"/></Field>
          <Field label="Confirm new password"><PasswordInput value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password"  toggleLabel="Show or hide password"/></Field>
          <Button disabled={busy === 'password' || !currentPassword || !newPassword} onClick={() => void changePassword()}>
            {busy === 'password' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Update password
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">Add Superadmin</CardTitle></CardHeader>
        <CardContent className="grid max-w-lg gap-4">
          <Field label="Full name"><Input value={adminForm.fullName} onChange={(e) => setAdminForm({ ...adminForm, fullName: e.target.value })} /></Field>
          <Field label="Email"><Input type="email" value={adminForm.email} onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })} /></Field>
          <Field label="Temporary password"><PasswordInput value={adminForm.password} onChange={(e) => setAdminForm({ ...adminForm, password: e.target.value })} autoComplete="new-password"  toggleLabel="Show or hide password"/></Field>
          <p className="text-xs text-muted-foreground">New Superadmins are email-confirmed, verified, and exempt from doctor registration and subscription gates.</p>
          <Button disabled={busy === 'admin' || !adminForm.email || !adminForm.password || !adminForm.fullName} onClick={() => void createAdmin()}>
            {busy === 'admin' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Create Superadmin
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function useAdminLoad<T>(loader: () => Promise<Result<T>>, reloadKey = 'once') {
  const loaderRef = useRef(loader);
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string | null }>({ data: null, loading: true, error: null });
  useEffect(() => { loaderRef.current = loader; }, [loader]);
  useEffect(() => {
    let active = true;
    setState((value) => ({ ...value, loading: true, error: null }));
    void loaderRef.current().then((result) => {
      if (active) setState({ data: result.data, loading: false, error: result.error?.message ?? null });
    });
    return () => { active = false; };
  }, [reloadKey]);
  return state;
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex min-h-dvh items-center justify-center bg-background p-6">{children}</div>;
}
function SectionHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="today-banner">
      <SignalArt className="today-art" />
      <h2 className="relative text-2xl font-semibold leading-tight sm:text-3xl">{title}</h2>
      <p className="relative mt-2 max-w-prose text-sm leading-relaxed text-mint-ink">{description}</p>
    </div>
  );
}
function PageLoading() {
  return <div className="flex min-h-48 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
}
function PageError({ message }: { message: string }) {
  return <Card className="border-destructive/40"><CardContent className="p-5 text-sm text-destructive">{message}</CardContent></Card>;
}
function Status({ value }: { value: string }) {
  const good = ['active', 'connected', 'success', 'processed', 'verified'].includes(value);
  return <Badge variant={good ? 'default' : 'secondary'} className="gap-1 capitalize">{good && <CircleCheck className="size-3.5" aria-hidden="true" />}{String(value || '').replace(/_/g, ' ')}</Badge>;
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
function SimpleTable({ title, rows, columns }: { title?: string; rows: object[]; columns: string[] }) {
  return (
    <Card className="min-w-0 overflow-hidden">
      {title && <CardHeader className="py-4"><CardTitle className="text-base">{title}</CardTitle></CardHeader>}
      <CardContent className="overflow-x-auto p-0">
        <table className="admin-table" role="table">
          <thead>
            <tr className="border-y bg-muted/30 text-left text-xs text-muted-foreground">
              {columns.map((column) => <th key={column} scope="col" className="p-3 font-medium">{column.replace(/_/g, ' ')}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td className="p-5 text-muted-foreground" colSpan={columns.length}>No records</td></tr>
            ) : rows.map((row, index) => (
              <tr key={tableKey(row, index)} className="border-b last:border-0">
                {columns.map((column) => (
                  <td key={column} data-label={column.replace(/_/g, ' ')} className="max-w-64 truncate p-3" title={display(tableValue(row, column))}>
                    {column === 'status' || column === 'outcome' ? <Status value={display(tableValue(row, column))} /> : display(tableValue(row, column))}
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
function PaginatedSimpleTable({ title, rows, columns, pageSize, onPageSizeChange }: { title?: string; rows: object[]; columns: string[]; pageSize: number; onPageSizeChange?: (size: number) => void }) {
  const [page, setPage] = useState(1);
  const slice = rows.slice((page - 1) * pageSize, page * pageSize);
  return (
    <div className="space-y-3">
      <SimpleTable title={title} rows={slice} columns={columns} />
      <Pagination page={page} pageSize={pageSize} total={rows.length} onChange={setPage} onPageSizeChange={onPageSizeChange ? (n) => { setPage(1); onPageSizeChange(n); } : undefined} />
    </div>
  );
}
function Pagination({ page, pageSize, total, onChange, onPageSizeChange }: { page: number; pageSize: number; total: number; onChange: (page: number) => void; onPageSizeChange?: (size: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-muted-foreground">{total} record{total === 1 ? '' : 's'} · Page {page} of {pages}</p>
        {onPageSizeChange && (
          <div className="flex items-center gap-2">
            <Label className="text-xs text-muted-foreground">Rows</Label>
            <Select value={String(pageSize)} onValueChange={(value) => onPageSizeChange(Number(value))}>
              <SelectTrigger className="h-8 w-[4.5rem]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PAGE_SIZE_OPTIONS.map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}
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
    <dl className="grid gap-2 sm:grid-cols-2">
      {pairs.map(([label, value]) => (
        <div key={label} className="min-w-0 rounded-xl border bg-muted/25 px-3 py-2.5">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 break-words font-medium">{display(value)}</dd>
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
function FilterSelect({ value, onChange, options }: { value: string; onChange: (value: string) => void; options: string[][] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger><SelectValue /></SelectTrigger>
      <SelectContent>{options.map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent>
    </Select>
  );
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="space-y-2"><Label>{label}</Label>{children}</div>;
}
