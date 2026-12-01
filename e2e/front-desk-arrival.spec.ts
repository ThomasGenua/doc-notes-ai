import path from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import { test, expect, E2E_PASSWORD, FRONT_DESK_ACCOUNTS, signInAs } from './fixtures';

/**
 * An office staff member's way in, in the build a clinic receives, against the
 * real server: the practice owner invites them with the role Staff, they open
 * the link signed out, sign up as office staff and verify their address, and
 * signing in brings them to the front desk, never to the clinician's setup,
 * plan step or dashboard. There they accept the invitation.
 *
 * Before this, the link was lost at sign-in, and the receptionist was walked
 * through "Make the scribe yours" (specialty, licence), offered a clinician's
 * plan and shown a dashboard asking for their first patient.
 */
const { clinician, practice } = FRONT_DESK_ACCOUNTS;
const CAPTURE_DIR = path.resolve('e2e/.mail-capture');

async function verificationLink(to: string): Promise<string> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    for (const file of await readdir(CAPTURE_DIR).catch(() => [] as string[])) {
      if (!file.endsWith('.json')) continue;
      const mail = JSON.parse(await readFile(path.join(CAPTURE_DIR, file), 'utf8')) as { to: string; text: string };
      const link = mail.to === to ? mail.text.match(/\/auth\?mode=verify&token=[^\s]+/) : null;
      if (link) return link[0];
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`No verification mail for ${to}`);
}

test('office staff arrive at the front desk from their clinic’s invitation', async ({ browser }) => {
  test.setTimeout(150_000);
  const email = `desk.arrival.${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const staffContext = await browser.newContext();
  const desk = await staffContext.newPage();
  try {
    // The owner invites them as Staff. The link opens the front desk.
    await signInAs(owner, clinician);
    await owner.getByText('Clinic invitations', { exact: true }).click();
    const invitations = owner.getByText('Clinic invitations', { exact: true }).locator('..');
    await invitations.getByRole('button', { name: 'Load invitations', exact: true }).click();
    await invitations.getByRole('combobox', { name: 'Practice', exact: true }).selectOption({ label: practice });
    await invitations.getByRole('textbox', { name: 'Email Address', exact: true }).fill(email);
    await invitations.getByRole('combobox', { name: 'Role', exact: true }).selectOption('staff');
    await invitations.getByRole('checkbox').check();
    await invitations.getByRole('button', { name: 'Create invitation', exact: true }).click();
    const link = await invitations.getByRole('textbox', { name: 'Invitation link', exact: true }).inputValue();
    expect(link).toMatch(/\/front-desk#practice-invitation=[\da-f-]{36}$/);

    // Opened signed out: office staff sign-up, with the address it was sent to,
    // and nothing about a clinician's free notes or plans.
    await desk.goto(link);
    await expect(desk).toHaveURL(/\/auth\?next=front-desk/);
    await expect(desk.getByRole('heading', { level: 1 })).toHaveText('GPTDoc — Office staff sign-in');
    await desk.getByRole('button', { name: 'Sign Up', exact: true }).click();
    await expect(desk.getByRole('heading', { level: 1 })).toHaveText('GPTDoc — Office staff sign-up');
    await expect(desk.getByText('Use the email address your clinic’s invitation was sent to.')).toBeVisible();
    await expect(desk.getByRole('complementary', { name: 'Access and verification' })).toHaveCount(0);
    await desk.locator('#fullName').fill('Arrival Receptionist');
    await desk.locator('#email').fill(email);
    await desk.locator('#password').fill(E2E_PASSWORD);
    await desk.locator('#terms').click();
    await desk.getByRole('button', { name: 'Create Account' }).click();
    await expect(desk.getByRole('heading', { name: 'Verify Your Email' })).toBeVisible({ timeout: 20_000 });

    // Verified, then signed in: the front desk, with the invitation, not the setup.
    await desk.goto(await verificationLink(email));
    await expect(desk.getByText('You can now sign in.').first()).toBeVisible({ timeout: 15_000 });
    await desk.locator('#email').fill(email);
    await desk.locator('#password').fill(E2E_PASSWORD);
    await desk.getByRole('button', { name: 'Sign In', exact: true }).click();
    const card = desk.getByLabel(`Invitation to ${practice}`);
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(desk).toHaveURL(/\/front-desk/);
    await expect(desk.getByRole('heading', { name: 'Make the scribe yours' })).toHaveCount(0);
    await expect(card.getByText(`Join ${practice} as office staff`, { exact: true })).toBeVisible();
    await expect(card.getByText(`${clinician.email} invited you to the clinic’s front desk.`, { exact: false })).toBeVisible();
    await expect(card.getByText(/You never see notes or anything clinical/)).toBeVisible();
    await expect(desk.getByRole('link', { name: 'Back to GPTDoc' })).toHaveCount(0);
    await card.getByRole('button', { name: 'Accept invitation', exact: true }).click();

    // Office staff now. The clinic pays for one seat, held by the staff member who joined first.
    await expect(desk.getByText('Your clinic has more office staff than seats. Ask the practice owner to add one.')).toBeVisible({ timeout: 15_000 });
    await expect(card).toHaveCount(0);
    await expect(desk.getByText(practice, { exact: true })).toBeVisible();

    // Opening GPTDoc itself comes back to the front desk.
    await desk.goto('/app');
    await expect(desk).toHaveURL(/\/front-desk$/, { timeout: 15_000 });
    await expect(desk.getByText('Your clinic has more office staff than seats. Ask the practice owner to add one.')).toBeVisible({ timeout: 15_000 });

    // When they leave, the owner takes them off the front desk from the Office
    // staff card; their next request is refused. Restored, they are back, at
    // the end of the line for a seat.
    await owner.goto('/app?billing=plans');
    const staffList = owner.getByRole('region', { name: `Office staff of ${practice}` });
    await expect(staffList.getByText('Arrival Receptionist', { exact: true })).toBeVisible({ timeout: 20_000 });
    await staffList.getByRole('button', { name: 'Remove Arrival Receptionist' }).click();
    await owner.getByRole('button', { name: 'Yes, remove' }).click();
    const former = owner.getByRole('region', { name: `Former office staff of ${practice}` });
    await expect(former.getByText('Arrival Receptionist', { exact: true })).toBeVisible();
    await desk.goto('/app');
    await expect(desk).toHaveURL(/\/front-desk$/, { timeout: 15_000 });
    await expect(desk.getByText('The front desk is for a clinic’s office staff. This account is not office staff in a practice.')).toBeVisible({ timeout: 15_000 });

    await former.getByRole('button', { name: 'Restore Arrival Receptionist' }).click();
    await owner.getByRole('button', { name: 'Yes, restore' }).click();
    await expect(staffList.getByText('Arrival Receptionist', { exact: true })).toBeVisible();
    await desk.reload();
    await expect(desk.getByText('Your clinic has more office staff than seats. Ask the practice owner to add one.')).toBeVisible({ timeout: 15_000 });
  } finally {
    await ownerContext.close();
    await staffContext.close();
  }
});
