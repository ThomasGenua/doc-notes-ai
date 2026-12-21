// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminUserDetailResponse, AdminUserSummary, AdminVerificationRow } from '@/lib/api/client';

const { admin, auth } = vi.hoisted(() => ({
  admin: {
    session: vi.fn(),
    dashboard: vi.fn(),
    users: vi.fn(),
    userDetail: vi.fn(),
    verifications: vi.fn(),
    subscriptions: vi.fn(),
    clinics: vi.fn(),
    system: vi.fn(),
    audit: vi.fn(),
    setProfessionalVerification: vi.fn(),
    setUserStatus: vi.fn(),
    changePassword: vi.fn(),
  },
  auth: { user: { id: 'owner-1', email: 'owner@example.test' } as { id: string; email: string } | null, loading: false, signOut: vi.fn() },
}));
vi.mock('@/lib/api/client', () => ({ api: { admin } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/components/auth/IdleSignOut', () => ({ IdleSignOut: () => <p>idle sign-out armed</p> }));
import AdminConsole from './AdminPortal';

const ok = <T,>(data: T) => ({ data, error: null });
const refused = (message: string) => ({ data: null, error: { message } });

const ACCESS = {
  access_level: 'full', access_reason: 'trial', trial_note_limit: 10, trial_notes_used: 3, trial_finish_until: null, payment_due_by: null,
} as const;

function account(over: Partial<AdminUserSummary> = {}): AdminUserSummary {
  return {
    id: 'doctor-1',
    email: 'dr.asante@example.test',
    name: 'Kwame Asante',
    is_active: true,
    platform_role: 'doctor',
    professional_verification_status: 'pending',
    professional_verification_deadline: '2026-11-15T12:00:00.000Z',
    professional_verified_at: null,
    email_confirmed_at: '2026-11-10T12:00:00.000Z',
    specialty: 'Family Medicine',
    country: 'CA',
    province: 'ON',
    licensing_college: null,
    license_number: '104729',
    last_verified_license_number: null,
    created_at: '2026-11-10T12:00:00.000Z',
    last_sign_in_at: null,
    plan_key: 'none',
    subscription_status: 'inactive',
    ...ACCESS,
    ...over,
  };
}
const detail = (over: Partial<AdminUserSummary> = {}): AdminUserDetailResponse => ({ user: { ...account(over), professional_verification_notes: null }, recentSignIns: [] });
const queued = (over: Partial<AdminUserSummary> = {}): AdminVerificationRow => {
  const { professional_verification_status, platform_role: _role, last_sign_in_at: _last, ...rest } = account(over);
  return { ...rest, verification_status: professional_verification_status, professional_verification_notes: null };
};

const METRICS = {
  total_users: 12, active_users: 11, active_subscriptions: 4, signups_last_7_days: 5, never_subscribed: 7,
  past_due_subscriptions: 1, ended_subscriptions: 0, pending_verifications: 3, no_licence_number: 2,
  verified_doctors: 6, rejected_doctors: 0, suspended_doctors: 1,
};

function Where() {
  const location = useLocation();
  return <p>at {location.pathname}{location.search}</p>;
}
const open = (address = '/admin') => render(
  <MemoryRouter initialEntries={[address]}>
    <Routes>
      <Route path="/admin" element={<AdminConsole />} />
      <Route path="/auth" element={<Where />} />
      <Route path="/app" element={<Where />} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { id: 'owner-1', email: 'owner@example.test' };
  auth.loading = false;
  admin.session.mockResolvedValue(ok({ role: 'superadmin', userId: 'owner-1' }));
  admin.dashboard.mockResolvedValue(ok({ metrics: METRICS, recentSystemIssues: [] }));
  admin.users.mockResolvedValue(ok({ users: [account()], total: 1, page: 1, pageSize: 20 }));
  admin.verifications.mockResolvedValue(ok({ verifications: [queued()], total: 1, page: 1, pageSize: 20 }));
  admin.subscriptions.mockResolvedValue(ok({ subscriptions: [], total: 0, page: 1, pageSize: 20 }));
  admin.clinics.mockResolvedValue(ok({ clinics: [], total: 0, page: 1, pageSize: 20 }));
  admin.system.mockResolvedValue(ok({ database: 'reachable', jobs: [], jobsTotal: 0, stripeWebhooks: [], stripeWebhooksTotal: 0 }));
  admin.audit.mockResolvedValue(ok({ events: [], total: 0, page: 1, pageSize: 20 }));
  admin.userDetail.mockResolvedValue(ok(detail()));
  admin.setProfessionalVerification.mockResolvedValue(ok({ id: 'doctor-1', status: 'verified' }));
  admin.setUserStatus.mockResolvedValue(ok({ id: 'doctor-1', active: false }));
});
afterEach(cleanup);

describe('who the console opens for', () => {
  it('sends a signed-out visitor to sign in, with the way back', async () => {
    auth.user = null;
    open();
    expect(await screen.findByText('at /auth?next=admin')).toBeTruthy();
    expect(admin.session).not.toHaveBeenCalled();
  });

  it('shows an account the server refuses nothing but that', async () => {
    admin.session.mockResolvedValue(refused('Superadmin access is required'));
    open('/admin?section=users');
    expect(await screen.findByRole('heading', { name: 'Administrator access required' })).toBeTruthy();
    expect(admin.dashboard).not.toHaveBeenCalled();
    expect(admin.users).not.toHaveBeenCalled();
    expect(screen.queryByText('dr.asante@example.test')).toBeNull();
    expect(screen.queryByText('idle sign-out armed')).toBeNull();
  });

  it('signs an idle administrator out, as the clinician’s app does', async () => {
    open();
    await screen.findAllByRole('navigation', { name: 'Console sections' });
    expect(screen.getByText('idle sign-out armed')).toBeTruthy();
  });
});

describe('what the console offers', () => {
  it.each([
    ['refresh','Listings from 2026-11-30 are usable only through 2027-01-14 (Ontario time).'],
    ['unavailable','The current index cannot be used for listing checks.'],
  ])('warns the release owner when the Ontario index is %s',async(state,notice)=>{
    admin.dashboard.mockResolvedValue(ok({metrics:METRICS,recentSystemIssues:[],formulary:{state,effective:'2026-11-30',lastUsable:'2027-01-14'}}));
    open();const warning=await screen.findByText('Ontario drug formulary: release owner action required.');
    expect(warning.closest('[role=alert]')?.textContent).toContain(notice);
  });
  it('lists the sections that are switched on, and no others', async () => {
    open();
    const nav = (await screen.findAllByRole('navigation', { name: 'Console sections' }))[0];
    // The count of licences waiting arrives with the dashboard.
    await within(nav).findByRole('link', { name: 'Licences (3)' });
    expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Dashboard', 'Accounts', 'Licences (3)', 'Subscriptions', 'Clinics', 'System', 'Audit', 'Settings',
    ]);
    expect(within(nav).getByRole('link', { name: 'Accounts' }).getAttribute('href')).toBe('/admin?section=users');
    expect(within(nav).getByRole('link', { name: 'Dashboard' }).getAttribute('href')).toBe('/admin');
  });

  it('opens the dashboard for a section that does not exist', async () => {
    open('/admin?section=organizations');
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 2 })).toBeTruthy();
    expect(await screen.findByText('Another 2 gave no number')).toBeTruthy();
  });

  it('shows the newest accounts with the licence each gave and what it may do', async () => {
    open();
    // The address is in the row and, for a screen reader, in the name of its Open button.
    const row = (await screen.findAllByText('dr.asante@example.test'))[0].closest('tr') as HTMLElement;
    expect(row.textContent).toContain('104729');
    // Setup never asks for the regulator: it is the province's college.
    expect(row.textContent).toContain('CPSO · Ontario');
    expect(row.textContent).toContain('Free notes: 3 of 10 used');
  });

  it('shows what each clinic pays for, and who it does not cover', async () => {
    admin.clinics.mockResolvedValue(ok({ clinics: [{
      id: 'c1', name: 'Maple Clinic', country: 'CA', created_at: '2026-11-10T12:00:00.000Z', owner_email: 'owner@maple.test', owner_name: 'Ada Owner',
      clinicians: 3, office_staff: 2, clinic_status: 'active', clinic_seats: 3, clinic_period_end: '2026-12-31T12:00:00.000Z', clinic_cancels: false,
      staff_status: 'active', staff_seats: 1, staff_period_end: null, staff_cancels: null, stripe_customer_id: 'cus_maple',
    }], total: 1, page: 1, pageSize: 20 }));
    open('/admin?section=clinics');
    const row = (await screen.findByText('Maple Clinic')).closest('tr') as HTMLElement;
    expect(row.textContent).toContain('owner@maple.test');
    expect(row.textContent).toContain('3 of 3 seats used');
    expect(row.textContent).toContain('Renews');
    expect(row.textContent).toContain('1 seat for 2: 1 not covered');
    expect(row.textContent).toContain('cus_maple');
    // Read here, changed by the owner.
    expect(within(row).queryAllByRole('button')).toEqual([]);
  });

  it('does not ask a clinic’s office staff for a licence', async () => {
    admin.users.mockResolvedValue(ok({ users: [account({ license_number: null, office_staff: true })], total: 1, page: 1, pageSize: 20 }));
    admin.userDetail.mockResolvedValue(ok(detail({ license_number: null, office_staff: true, organizations: ['Maple Clinic'] })));
    open('/admin?section=users');
    fireEvent.click(await screen.findByRole('button', { name: /^Open/ }));
    expect(screen.getByText('Office staff: none needed')).toBeTruthy();
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Maple Clinic')).toBeTruthy();
    expect(within(dialog).queryByRole('heading', { name: 'Licence' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Verify licence' })).toBeNull();
    // They can still be stopped, like any account.
    expect(within(dialog).getByRole('button', { name: 'Suspend account…' })).toBeTruthy();
  });

  it('says why a payment event was not applied, and what to do', async () => {
    admin.system.mockResolvedValue(ok({
      database: 'reachable', jobs: [], jobsTotal: 0, stripeWebhooksTotal: 1,
      stripeWebhooks: [{ event_id: 'evt_1', event_type: 'customer.subscription.updated', status: 'failed', received_at: '2026-12-01T12:00:00.000Z', processed_at: null, has_error: true, reason: 'duplicate_subscription' }],
    }));
    open('/admin?section=system');
    expect(await screen.findByText('Two active subscriptions for one thing: both are charged. Cancel one in Stripe.')).toBeTruthy();
  });

  it('has no way to change a role or make another administrator', async () => {
    open('/admin?section=settings');
    expect(await screen.findByRole('heading', { name: 'Settings', level: 2 })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change password' })).toBeTruthy();
    expect(screen.queryByText(/superadmin/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /create/i })).toBeNull();
  });
});

describe('checking a licence', () => {
  const openAccount = async () => {
    open('/admin?section=verifications');
    fireEvent.click(await screen.findByRole('button', { name: /^Open/ }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('104729');
    return dialog;
  };

  it('asks the queue for what there is to do', async () => {
    open('/admin?section=verifications');
    await screen.findByRole('button', { name: /^Open/ });
    expect(admin.verifications).toHaveBeenCalledWith(expect.objectContaining({ status: 'to_review' }));
  });

  it('will not record a decision without a note', async () => {
    const dialog = await openAccount();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Verify licence' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Write a short note first');
    expect(admin.setProfessionalVerification).not.toHaveBeenCalled();
  });

  it('records the decision with the note, shows the account as it now is, and refreshes the queue', async () => {
    const dialog = await openAccount();
    admin.userDetail.mockResolvedValue(ok({
      user: { ...account({ professional_verification_status: 'verified', professional_verified_at: '2026-11-11T09:00:00.000Z' }), professional_verification_notes: 'On the CPSO register.' },
      recentSignIns: [],
    }));
    const listedBefore = admin.verifications.mock.calls.length;
    fireEvent.change(within(dialog).getByLabelText('Note'), { target: { value: '  On the CPSO register.  ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Verify licence' }));

    await waitFor(() => expect(admin.setProfessionalVerification).toHaveBeenCalledWith('doctor-1', 'verified', 'On the CPSO register.'));
    expect((await within(dialog).findByRole('status')).textContent).toBe('Recorded as verified.');
    expect(await within(dialog).findByText('On the CPSO register.')).toBeTruthy();
    await waitFor(() => expect(admin.verifications.mock.calls.length).toBeGreaterThan(listedBefore));
    // Verified is not offered twice; going back to review is.
    expect((within(dialog).getByRole('button', { name: 'Verify licence' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByRole('button', { name: 'Back to review' })).toBeTruthy();
  });

  it('says what the server refused and keeps the note', async () => {
    const dialog = await openAccount();
    admin.setProfessionalVerification.mockResolvedValue(refused('That request could not be read. Check the values and try again.'));
    fireEvent.change(within(dialog).getByLabelText('Note'), { target: { value: 'Number not on the register.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('could not be read');
    expect((within(dialog).getByLabelText('Note') as HTMLTextAreaElement).value).toBe('Number not on the register.');
  });

  it('cannot verify an account that gave no number, and says why there is nothing to check', async () => {
    admin.userDetail.mockResolvedValue(ok(detail({ license_number: null })));
    open('/admin?section=verifications');
    fireEvent.click(await screen.findByRole('button', { name: /^Open/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/No licence number was given/)).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: 'Verify licence' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole('button', { name: 'Ask for more' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('says so when the number was changed after it was verified', async () => {
    admin.userDetail.mockResolvedValue(ok(detail({ license_number: '555000', last_verified_license_number: '104729' })));
    open('/admin?section=verifications');
    fireEvent.click(await screen.findByRole('button', { name: /^Open/ }));
    const dialog = await screen.findByRole('dialog');
    expect((await within(dialog).findByText(/changed after it was verified/)).textContent).toContain('104729');
  });

  it('tells the reader that a decision neither stops the account nor writes to the clinician', async () => {
    const dialog = await openAccount();
    expect(within(dialog).getByText(/They do not stop the account, and GPTDoc does not write to the clinician/)).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: /email dr\.asante@example\.test/ }).getAttribute('href')).toBe('mailto:dr.asante@example.test');
  });
});

describe('suspending and restoring', () => {
  const openAccount = async () => {
    open('/admin?section=users');
    fireEvent.click(await screen.findByRole('button', { name: /^Open/ }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('104729');
    return dialog;
  };

  it('needs a reason, then suspends and shows the account suspended', async () => {
    const dialog = await openAccount();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend account…' }));
    const suspend = within(dialog).getByRole('button', { name: 'Suspend account' }) as HTMLButtonElement;
    expect(suspend.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Reason, as the clinician will read it'), { target: { value: 'Licence under review.' } });
    expect(suspend.disabled).toBe(false);

    admin.userDetail.mockResolvedValue(ok(detail({ is_active: false, professional_verification_status: 'suspended' })));
    fireEvent.click(suspend);
    await waitFor(() => expect(admin.setUserStatus).toHaveBeenCalledWith('doctor-1', false, 'Licence under review.'));
    expect((await within(dialog).findByRole('status')).textContent).toBe('The account is suspended and signed out everywhere.');
    // Suspended accounts are restored, and their licence is not decided on meanwhile.
    expect(await within(dialog).findByRole('button', { name: 'Restore account' })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Verify licence' })).toBeNull();
  });

  it('restores with a reason for the record', async () => {
    admin.userDetail.mockResolvedValue(ok(detail({ is_active: false, professional_verification_status: 'suspended' })));
    admin.setUserStatus.mockResolvedValue(ok({ id: 'doctor-1', active: true }));
    open('/admin?section=users');
    fireEvent.click(await screen.findByRole('button', { name: /^Open/ }));
    const dialog = await screen.findByRole('dialog');
    const restore = (await within(dialog).findByRole('button', { name: 'Restore account' })) as HTMLButtonElement;
    expect(restore.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Reason, for the record'), { target: { value: 'Review closed.' } });
    fireEvent.click(restore);
    await waitFor(() => expect(admin.setUserStatus).toHaveBeenCalledWith('doctor-1', true, 'Review closed.'));
  });

  it('offers neither for an administrator account', async () => {
    admin.userDetail.mockResolvedValue(ok(detail({ platform_role: 'superadmin', access_reason: 'superadmin' })));
    open('/admin?section=users');
    fireEvent.click(await screen.findByRole('button', { name: /^Open/ }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('heading', { name: 'Plan' });
    expect(within(dialog).queryByRole('button', { name: /Suspend/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Verify licence' })).toBeNull();
  });
});
