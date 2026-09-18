import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  Activity, Building2, CreditCard, Gauge, Link2, Loader2, LogOut,
  ShieldCheck, UserCog, Users,
} from 'lucide-react';
import { api, type AdminDashboardData, type AdminUserSummary, type Result } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import logoUrl from '@/assets/gptdoc-logo.png';

export type AdminSection = 'dashboard' | 'users' | 'verifications' | 'organizations' | 'integrations' | 'subscriptions' | 'system' | 'audit';

const navigation = [
  ['dashboard', 'Dashboard', Gauge], ['users', 'Users', Users], ['verifications', 'Verifications', UserCog],
  ['organizations', 'Organizations', Building2],
  ['integrations', 'Integrations (future)', Link2], ['subscriptions', 'Subscriptions', CreditCard],
  ['system', 'System health', Activity], ['audit', 'Audit', ShieldCheck],
] as const;

export default function AdminPortal({ section }: { section: AdminSection }) {
  const { user, loading: authLoading, signOut } = useAuth();
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied'>('checking');

  useEffect(() => {
    if (authLoading) return;
    if (!user) { setAccess('denied'); return; }
    void api.admin.session().then(({ error }) => setAccess(error ? 'denied' : 'allowed'));
  }, [authLoading, user]);

  if (!authLoading && !user) return <Navigate to="/auth" replace />;
  if (authLoading || access === 'checking') return <Centered><Loader2 className="h-7 w-7 animate-spin text-primary" /></Centered>;
  if (access === 'denied') {
    return <Centered><div className="max-w-md text-center"><ShieldCheck className="mx-auto mb-4 h-10 w-10 text-muted-foreground" /><h1 className="text-2xl font-semibold">Superadmin access required</h1><p className="mt-2 text-sm text-muted-foreground">This portal is separate from the doctor workspace and access is enforced by the API.</p><Button asChild className="mt-5"><Link to="/app">Return to GPTDoc</Link></Button></div></Centered>;
  }

  return (
    <div className="flex min-h-dvh bg-muted/20">
      <aside className="hidden w-64 shrink-0 border-r bg-card lg:flex lg:flex-col">
        <Link to="/admin/dashboard" className="flex items-center gap-3 border-b px-5 py-5">
          <div><img src={logoUrl} alt="GPTDoc" className="h-8 w-auto max-w-[145px] object-contain" /><div className="mt-1 text-xs text-muted-foreground">Superadmin Portal</div></div>
        </Link>
        <nav className="flex-1 space-y-1 p-3" aria-label="Superadmin">
          {navigation.map(([id, label, Icon]) => <Link key={id} to={`/admin/${id}`} className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${section === id ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}><Icon className="h-4 w-4" />{label}</Link>)}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex min-h-16 items-center border-b bg-card px-4 md:px-6">
          <div><p className="text-xs font-medium uppercase tracking-wide text-primary">Platform administration</p><h1 className="text-lg font-semibold capitalize">{section.replace('-', ' ')}</h1></div>
          <div className="ml-auto flex items-center gap-3"><span className="hidden text-sm text-muted-foreground sm:inline">{user?.email}</span><Button variant="outline" size="sm" onClick={() => void signOut()}><LogOut className="mr-2 h-4 w-4" />Sign out</Button></div>
        </header>
        <nav className="flex gap-1 overflow-x-auto border-b bg-card p-2 lg:hidden" aria-label="Superadmin sections">
          {navigation.map(([id, label]) => <Button asChild key={id} variant={section === id ? 'secondary' : 'ghost'} size="sm"><Link to={`/admin/${id}`}>{label}</Link></Button>)}
        </nav>
        <main className="p-4 md:p-6">
          {section === 'dashboard' && <Dashboard />}
          {section === 'users' && <UserManagement />}
          {section === 'verifications' && <VerificationQueue />}
          {section === 'organizations' && <Organizations />}
          {section === 'integrations' && <Integrations />}
          {section === 'subscriptions' && <Subscriptions />}
          {section === 'system' && <SystemHealth />}
          {section === 'audit' && <Audit />}
        </main>
      </div>
    </div>
  );
}

function Dashboard() {
  const { data, loading, error } = useAdminLoad(() => api.admin.dashboard());
  if (loading) return <PageLoading />;
  if (error) return <PageError message={error} />;
  const metrics: Partial<AdminDashboardData['metrics']> = data?.metrics ?? {};
  const cards = [
    ['Total users', metrics.total_users], ['Active users', metrics.active_users],
    ['Active subscriptions', metrics.active_subscriptions], ['Pending verifications', (metrics as Record<string, number | undefined>).pending_verifications],
    ['Pro users', metrics.pro_users], ['Connected OSCAR installations', metrics.connected_oscar_installations],
    ['Connected providers', metrics.successful_oscar_connections], ['Connection issues', metrics.failed_oscar_connections],
  ];
  return <div className="space-y-6"><SectionHeading title="Platform dashboard" description="Live operational metadata. No clinical records are exposed here." /><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{cards.map(([label, value]) => <Card key={label}><CardContent className="p-5"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 text-3xl font-semibold">{value ?? '—'}</p></CardContent></Card>)}</div><div className="grid gap-6 xl:grid-cols-2"><SimpleTable title="Recent integration activity" rows={data?.recentIntegrationActivity ?? []} columns={['event_type', 'organization_name', 'outcome', 'created_at']} /><SimpleTable title="Recent system issues" rows={data?.recentSystemIssues ?? []} columns={['source', 'category', 'occurred_at']} /></div></div>;
}

function UserManagement() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [role, setRole] = useState('all');
  const [nonce, setNonce] = useState(0);
  const loader = useCallback(() => api.admin.users({ search, status: status === 'all' ? '' : status, role: role === 'all' ? '' : role }), [search, status, role]);
  const { data, loading, error } = useAdminLoad(loader, `${search}|${status}|${role}|${nonce}`);
  const refresh = () => setNonce((value) => value + 1);
  const setActive = async (row: AdminUserSummary) => {
    const reason = window.prompt(`${row.is_active ? 'Suspend' : 'Reactivate'} ${row.email}. Enter a reason:`)?.trim();
    if (!reason) return;
    const { error: actionError } = await api.admin.setUserStatus(row.id, !row.is_active, reason);
    if (actionError) window.alert(actionError.message); else refresh();
  };
  const setUserRole = async (row: AdminUserSummary, nextRole: 'doctor' | 'superadmin') => {
    if (!window.confirm(`Change ${row.email} to ${nextRole}?`)) return;
    const { error: actionError } = await api.admin.setUserRole(row.id, nextRole);
    if (actionError) window.alert(actionError.message); else refresh();
  };
  const setVerification = async (row: AdminUserSummary, nextStatus: 'verified' | 'rejected') => {
    const verb = nextStatus === 'verified' ? 'Verify' : 'Reject';
    const reason = window.prompt(`${verb} ${row.email}. Enter the review note:`)?.trim();
    if (!reason) return;
    const { error: actionError } = await api.admin.setProfessionalVerification(row.id, nextStatus, reason);
    if (actionError) window.alert(actionError.message); else refresh();
  };
  return (
    <div className="space-y-5">
      <SectionHeading
        title="User management"
        description="Verify doctor registrations, suspend access, and manage platform roles without deleting clinical data."
      />
      <div className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-3">
        <Input aria-label="Search users" placeholder="Search name or email" value={search} onChange={(event) => setSearch(event.target.value)} />
        <FilterSelect value={status} onChange={setStatus} options={[['all', 'All statuses'], ['active', 'Active'], ['suspended', 'Suspended']]} />
        <FilterSelect value={role} onChange={setRole} options={[['all', 'All roles'], ['doctor', 'Doctor'], ['superadmin', 'Superadmin']]} />
      </div>
      {loading ? <PageLoading /> : error ? <PageError message={error} /> : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-muted-foreground">{['User', 'Status', 'Verification', 'Role', 'Plan', 'Organizations', 'Last sign in', 'Actions'].map((value) => <th key={value} className="p-3 font-medium">{value}</th>)}</tr></thead>
            <tbody>{(data?.users ?? []).map((row) => (
              <tr key={row.id} className="border-b last:border-0">
                <td className="p-3">
                  <div className="font-medium">{row.name || 'Unnamed doctor'}</div>
                  <div className="text-xs text-muted-foreground">{row.email}</div>
                  {row.platform_role === 'doctor' && <div className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                    <div>{[row.specialty, row.country, row.province].filter(Boolean).join(' · ') || 'Professional profile incomplete'}</div>
                    <div>{row.licensing_college || 'Regulator not supplied'}</div>
                    <div>Licence: {row.license_number || 'Not supplied'}</div>
                  </div>}
                </td>
                <td className="p-3"><Status value={row.is_active ? 'active' : 'suspended'} /></td>
                <td className="p-3">
                  <div className="space-y-2">
                    <Status value={row.professional_verification_status} />
                    {row.professional_verification_status === 'pending' && <div className="text-xs text-muted-foreground">Deadline: {dateTime(row.professional_verification_deadline)}</div>}
                    {row.platform_role === 'doctor' && <div className="flex gap-1">
                      {row.professional_verification_status !== 'verified' && <Button size="sm" variant="outline" onClick={() => void setVerification(row, 'verified')}>Verify</Button>}
                      {row.professional_verification_status !== 'rejected' && <Button size="sm" variant="ghost" onClick={() => void setVerification(row, 'rejected')}>Reject</Button>}
                    </div>}
                  </div>
                </td>
                <td className="p-3"><Select value={row.platform_role} onValueChange={(value) => void setUserRole(row, value as 'doctor' | 'superadmin')}><SelectTrigger className="w-36"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="doctor">Doctor</SelectItem><SelectItem value="superadmin">Superadmin</SelectItem></SelectContent></Select></td>
                <td className="p-3">{row.plan_key}</td>
                <td className="max-w-56 p-3">{row.organizations.join(', ') || '—'}</td>
                <td className="p-3">{dateTime(row.last_sign_in_at)}</td>
                <td className="p-3"><Button variant="outline" size="sm" onClick={() => void setActive(row)}>{row.is_active ? 'Suspend' : 'Reactivate'}</Button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Organizations() {
  const { data, loading, error } = useAdminLoad(() => api.admin.organizations());
  if (loading) return <PageLoading />; if (error) return <PageError message={error} />;
  return <div className="space-y-5"><SectionHeading title="Organizations" description="The existing GPTDoc practice model is the organization and tenant boundary." /><SimpleTable rows={data?.organizations ?? []} columns={['name','country','subdivision','member_count','integration_count','connected_integrations','created_at']} /></div>;
}

function Integrations() {
  const [reload, setReload] = useState(0);
  const { data, loading, error } = useAdminLoad(() => api.admin.integrations(), String(reload));
  const organizations = useAdminLoad(() => api.admin.organizations());
  const [form, setForm] = useState({ practiceId: '', displayName: 'OSCAR Pro', baseUrl: '', timeZone: 'UTC', mode: 'live' as 'live' | 'test', adapterProfile: 'oscar_rest_v1' as const, clientKey: '', clientSecret: '', apiVersion: '' });
  const [saving, setSaving] = useState(false);
  const create = async () => {
    setSaving(true);
    const { error: createError } = await api.admin.createIntegration({ ...form, clientKey: form.clientKey || undefined, clientSecret: form.clientSecret || undefined, apiVersion: form.apiVersion || undefined });
    setSaving(false);
    if (createError) { window.alert(createError.message); return; }
    setForm({ ...form, baseUrl: '', clientKey: '', clientSecret: '' }); setReload((value) => value + 1);
  };
  return <div className="space-y-6"><SectionHeading title="OSCAR integrations" description="Organization-level deployment configuration. Client secrets are accepted once and never returned." /><Card><CardHeader><CardTitle className="text-base">Add OSCAR installation</CardTitle></CardHeader><CardContent className="grid gap-4 md:grid-cols-2"><Field label="Organization"><Select value={form.practiceId} onValueChange={(value) => setForm({ ...form, practiceId: value })}><SelectTrigger><SelectValue placeholder="Choose organization" /></SelectTrigger><SelectContent>{(organizations.data?.organizations ?? []).map((row) => <SelectItem key={row.id} value={row.id}>{row.name}</SelectItem>)}</SelectContent></Select></Field><Field label="Display name"><Input value={form.displayName} onChange={(event) => setForm({ ...form, displayName: event.target.value })} /></Field><Field label="Base URL"><Input type="url" placeholder="https://emr.example.ca/oscar" value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} /></Field><Field label="IANA time zone"><Input placeholder="America/Toronto" value={form.timeZone} onChange={(event) => setForm({ ...form, timeZone: event.target.value })} /></Field><Field label="Mode"><Select value={form.mode} onValueChange={(value) => setForm({ ...form, mode: value as 'live' | 'test' })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="live">Live OSCAR</SelectItem><SelectItem value="test">Mock/Test OSCAR</SelectItem></SelectContent></Select></Field>{form.mode === 'live' && <Field label="Connector profile"><Select value={form.adapterProfile}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="oscar_rest_v1">OSCAR REST v1 (OAuth 1.0a)</SelectItem></SelectContent></Select></Field>}{form.mode === 'live' && <><Field label="Registered client key"><Input autoComplete="off" value={form.clientKey} onChange={(event) => setForm({ ...form, clientKey: event.target.value })} /></Field><Field label="Registered client secret"><Input type="password" autoComplete="new-password" value={form.clientSecret} onChange={(event) => setForm({ ...form, clientSecret: event.target.value })} /></Field></>}<Field label="OSCAR version (optional)"><Input value={form.apiVersion} onChange={(event) => setForm({ ...form, apiVersion: event.target.value })} /></Field><div className="flex items-end"><Button disabled={saving || !form.practiceId || !form.baseUrl || !form.timeZone} onClick={() => void create()}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save installation</Button></div></CardContent></Card>{loading ? <PageLoading /> : error ? <PageError message={error} /> : <SimpleTable rows={data?.integrations ?? []} columns={['organization_name','display_name','base_url','time_zone','mode','adapter_profile','status','connected_provider_count','requires_reauth','successful_note_writes','failed_note_writes','last_connection_test_status','last_success_at','last_failure_category']} />}</div>;
}

function Subscriptions() { const { data, loading, error } = useAdminLoad(() => api.admin.subscriptions()); if (loading) return <PageLoading />; if (error) return <PageError message={error} />; return <div className="space-y-5"><SectionHeading title="Subscriptions" description="Read-only Stripe projection and Free-plan membership." /><SimpleTable rows={data?.subscriptions ?? []} columns={['name','email','plan_key','status','current_period_end','stripe_customer_id']} /></div>; }
function SystemHealth() { const { data, loading, error } = useAdminLoad(() => api.admin.system()); if (loading) return <PageLoading />; if (error) return <PageError message={error} />; return <div className="space-y-6"><SectionHeading title="System health" description="Operational failures only; infrastructure secrets and clinical payloads are excluded." /><div className="grid gap-6 xl:grid-cols-3"><SimpleTable title="Scheduled jobs" rows={data?.jobs ?? []} columns={['job','outcome','started_at','has_error']} /><SimpleTable title="Stripe webhooks" rows={data?.stripeWebhooks ?? []} columns={['event_type','status','received_at','has_error']} /><SimpleTable title="OSCAR issues" rows={data?.oscarFailures ?? []} columns={['organization_name','mode','status','last_failure_category','last_failure_at']} /></div></div>; }
function Audit() { const { data, loading, error } = useAdminLoad(() => api.admin.audit()); if (loading) return <PageLoading />; if (error) return <PageError message={error} />; return <div className="space-y-5"><SectionHeading title="Platform audit" description="Administrative and integration metadata. No passwords, OAuth secrets, patient identifiers, transcripts, or note text." /><SimpleTable rows={data?.events ?? []} columns={['created_at','event_type','actor_email','organization_name','target_type','outcome','detail']} /></div>; }

function useAdminLoad<T>(loader: () => Promise<Result<T>>, reloadKey = 'once') {
  const loaderRef = useRef(loader);
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string | null }>({ data: null, loading: true, error: null });
  useEffect(() => { loaderRef.current = loader; }, [loader]);
  useEffect(() => { let active = true; setState((value) => ({ ...value, loading: true, error: null })); void loaderRef.current().then((result) => { if (active) setState({ data: result.data, loading: false, error: result.error?.message ?? null }); }); return () => { active = false; }; }, [reloadKey]);
  return state;
}

function Centered({ children }: { children: ReactNode }) { return <div className="flex min-h-dvh items-center justify-center bg-background p-6">{children}</div>; }
function SectionHeading({ title, description }: { title: string; description: string }) { return <div><h2 className="text-2xl font-semibold tracking-tight">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{description}</p></div>; }

function VerificationQueue() {
  const [status, setStatus] = useState('pending');
  const [rows, setRows] = useState<AdminUserSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reason, setReason] = useState('Reviewed by administrator');

  const load = useCallback(async () => {
    setLoading(true);
    const result = await api.admin.users({});
    setLoading(false);
    if (result.error || !result.data) {
      setError(result.error?.message ?? 'Could not load verification queue');
      return;
    }
    setError(null);
    const filtered = result.data.users.filter((u) => u.platform_role === 'doctor').filter((u) => status === 'all' || u.professional_verification_status === status);
    setRows(filtered);
  }, [status]);

  useEffect(() => { void load(); }, [load]);

  const decide = async (id: string, next: 'verified' | 'rejected' | 'needs_more_information' | 'suspended') => {
    setBusyId(id);
    const result = await api.admin.setProfessionalVerification(id, next, reason);
    setBusyId(null);
    if (result.error) {
      setError(result.error.message ?? 'Could not update verification');
      return;
    }
    await load();
  };

  if (loading) return <PageLoading />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label>Status filter</Label>
          <Select value={status} onValueChange={setStatus}>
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
        <div className="min-w-[240px] flex-1">
          <Label>Admin note</Label>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <Button variant="outline" onClick={() => void load()}>Refresh</Button>
      </div>
      {error && <PageError message={error} />}
      <div className="space-y-3">
        {rows.length === 0 && <Card><CardContent className="p-6 text-sm text-muted-foreground">No applications in this filter.</CardContent></Card>}
        {rows.map((row) => (
          <Card key={row.id}>
            <CardContent className="space-y-3 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-semibold">{row.name || row.email}</h3>
                  <p className="text-sm text-muted-foreground">{row.email}</p>
                </div>
                <Badge variant="secondary" className="capitalize">{String(row.professional_verification_status || '').replaceAll('_', ' ')}</Badge>
              </div>
              <div className="grid gap-1 text-sm md:grid-cols-2">
                <div>Country: {row.country || '—'}</div>
                <div>Region: {row.province || '—'}</div>
                <div>Regulator: {row.licensing_college || '—'}</div>
                <div>Licence: {row.license_number || '—'}</div>
                <div>Specialty: {row.specialty || '—'}</div>
                <div>Subscription: {row.subscription_status || 'inactive'} ({row.plan_key || 'none'})</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busyId === row.id} onClick={() => void decide(row.id, 'verified')}>Verify</Button>
                <Button size="sm" variant="outline" disabled={busyId === row.id} onClick={() => void decide(row.id, 'needs_more_information')}>Request more info</Button>
                <Button size="sm" variant="destructive" disabled={busyId === row.id} onClick={() => void decide(row.id, 'rejected')}>Reject</Button>
                <Button size="sm" variant="destructive" disabled={busyId === row.id} onClick={() => void decide(row.id, 'suspended')}>Suspend</Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function PageLoading() { return <div className="flex min-h-48 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>; }
function PageError({ message }: { message: string }) { return <Card className="border-destructive/40"><CardContent className="p-5 text-sm text-destructive">{message}</CardContent></Card>; }
function Status({ value }: { value: string }) { const good = ['active','connected','success','processed','verified'].includes(value); return <Badge variant={good ? 'default' : 'secondary'}>{value}</Badge>; }
function dateTime(value: unknown) { return typeof value === 'string' && value ? new Date(value).toLocaleString() : '—'; }
function display(value: unknown) { if (value == null || value === '') return '—'; if (typeof value === 'boolean') return value ? 'Yes' : 'No'; if (typeof value === 'object') return JSON.stringify(value); if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value)) return dateTime(value); return String(value); }
function SimpleTable({ title, rows, columns }: { title?: string; rows: object[]; columns: string[] }) { return <Card className="min-w-0 overflow-hidden"><CardHeader className="pb-3">{title && <CardTitle className="text-base">{title}</CardTitle>}</CardHeader><CardContent className="overflow-x-auto p-0"><table className="w-full text-sm"><thead><tr className="border-y bg-muted/30 text-left text-xs text-muted-foreground">{columns.map((column) => <th key={column} className="p-3 font-medium">{column.replace(/_/g, ' ')}</th>)}</tr></thead><tbody>{rows.length === 0 ? <tr><td className="p-5 text-muted-foreground" colSpan={columns.length}>No records</td></tr> : rows.map((row, index) => <tr key={tableKey(row, index)} className="border-b last:border-0">{columns.map((column) => <td key={column} className="max-w-64 truncate p-3" title={display(tableValue(row, column))}>{column === 'status' || column === 'outcome' ? <Status value={display(tableValue(row, column))} /> : display(tableValue(row, column))}</td>)}</tr>)}</tbody></table></CardContent></Card>; }
function tableValue(row: object, column: string): unknown { return (row as Record<string, unknown>)[column]; }
function tableKey(row: object, index: number): string | number { const id = tableValue(row, 'id'); return typeof id === 'string' || typeof id === 'number' ? id : index; }
function FilterSelect({ value, onChange, options }: { value: string; onChange: (value: string) => void; options: string[][] }) { return <Select value={value} onValueChange={onChange}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{options.map(([id,label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent></Select>; }
function Field({ label, children }: { label: string; children: ReactNode }) { return <div className="space-y-2"><Label>{label}</Label>{children}</div>; }
