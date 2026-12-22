import { test, expect, E2E_PASSWORD, FRONT_DESK_ACCOUNTS, signInAs } from './fixtures';

/**
 * The front desk, in the build a clinic receives, against the real server: an
 * office staff member with a paid seat books visits into a clinician's own
 * schedule, registers a patient, and confirms a visit; the clinician sees the
 * visits in their Daily Schedule; and the clinician closing their schedule
 * takes it away from the desk at once.
 *
 * The seed puts the clinic back before every run: one patient, no visits, the
 * clinician's schedule open to the front desk, one paid staff seat.
 */
const { clinician, staff, patient, practice } = FRONT_DESK_ACCOUNTS;

test.describe('the front desk', () => {
  test('staff book into a clinician’s day, and the clinician decides who may', async ({ browser }) => {
    test.setTimeout(150_000);
    const deskContext = await browser.newContext();
    const desk = await deskContext.newPage();
    const clinicContext = await browser.newContext();
    const clinic = await clinicContext.newPage();
    try {
      // Opened signed out: sign-in comes back to the front desk.
      await desk.goto('/front-desk');
      await expect(desk).toHaveURL(/\/auth\?next=front-desk/);
      await desk.locator('#email').fill(staff.email);
      await desk.locator('#password').fill(E2E_PASSWORD);
      await desk.getByRole('button', { name: 'Sign In', exact: true }).click();
      await expect(desk.getByRole('heading', { name: 'Front desk', level: 1 })).toBeVisible({ timeout: 20_000 });
      await expect(desk.getByText(practice, { exact: true })).toBeVisible();
      await expect(desk.getByText(clinician.fullName, { exact: true }).first()).toBeVisible();
      await expect(desk.getByText('No visits')).toBeVisible();

      // A patient already on the clinician's list, late today so the slot is free.
      await desk.getByRole('button', { name: 'Book visit' }).click();
      let dialog = desk.getByRole('dialog');
      await dialog.getByLabel('Name, date of birth or health card number').fill(patient.last.toLowerCase());
      await dialog.getByRole('button', { name: 'Search' }).click();
      await expect(dialog.getByText(`${patient.last}, ${patient.first}`)).toBeVisible();
      await dialog.getByRole('button', { name: 'Select' }).click();
      await dialog.getByLabel('Time').fill('21:00');
      await dialog.getByRole('button', { name: 'Book visit' }).last().click();
      await expect(dialog).toBeHidden();
      const first = desk.getByRole('group', { name: new RegExp(`${patient.first} ${patient.last}$`) });
      await expect(first).toBeVisible();
      await expect(first).toContainText('Scheduled');

      // A new patient, registered at the desk with only who they are and how to reach them.
      await desk.getByRole('button', { name: 'Book visit' }).click();
      dialog = desk.getByRole('dialog');
      await dialog.getByRole('tab', { name: 'New patient' }).click();
      await dialog.getByLabel('First Name').fill('Dana');
      await dialog.getByLabel('Last Name').fill('Newcomer');
      await dialog.getByLabel('Phone').fill('416-555-0100');
      await dialog.getByRole('button', { name: 'Register patient' }).click();
      await expect(dialog.getByText('Newcomer, Dana')).toBeVisible();
      await dialog.getByLabel('Time').fill('21:30');
      await dialog.getByRole('button', { name: 'Book visit' }).last().click();
      await expect(dialog).toBeHidden();
      await expect(desk.getByRole('group', { name: /Dana Newcomer$/ })).toBeVisible();

      // A slot already taken is refused, and the dialog says why.
      await desk.getByRole('button', { name: 'Book visit' }).click();
      dialog = desk.getByRole('dialog');
      await dialog.getByLabel('Name, date of birth or health card number').fill('dana');
      await dialog.getByRole('button', { name: 'Search' }).click();
      await dialog.getByRole('button', { name: 'Select' }).click();
      await dialog.getByLabel('Time').fill('21:30');
      await dialog.getByRole('button', { name: 'Book visit' }).last().click();
      await expect(dialog.getByRole('alert')).toHaveText('That time overlaps another visit for this clinician.');
      await dialog.getByRole('button', { name: 'Cancel' }).click();

      await first.getByRole('button', { name: 'Confirm' }).click();
      await expect(first).toContainText('Confirmed');

      // The clinician's own Daily Schedule has them.
      await signInAs(clinic, clinician);
      await clinic.getByRole('button', { name: 'Daily Schedule' }).first().click();
      await expect(clinic.getByRole('heading', { name: 'Daily Schedule' })).toBeVisible({ timeout: 15_000 });
      await expect(clinic.getByText(`${patient.first} ${patient.last}`).first()).toBeVisible();
      await expect(clinic.getByText('Dana Newcomer').first()).toBeVisible();

      // Leave a result open while the clinician withdraws access. Editing the
      // query must also clear the original row before another search is sent.
      await desk.getByRole('button', { name: 'Book visit' }).click();
      const search = dialog.getByLabel('Name, date of birth or health card number');
      await search.fill('dana');
      await dialog.getByRole('button', { name: 'Search' }).click();
      await expect(dialog.getByText('Newcomer, Dana')).toBeVisible();
      await search.fill(patient.last);
      await expect(dialog.getByRole('button', { name: 'Select' })).toHaveCount(0);
      await dialog.getByRole('button', { name: 'Search' }).click();
      await expect(dialog.getByText(`${patient.last}, ${patient.first}`)).toBeVisible();

      // The clinician closes their schedule; the desk loses it on its next look.
      await clinic.getByRole('button', { name: 'Subscription', exact: true }).first().click();
      const open = clinic.getByRole('switch', { name: `Let the office staff of ${practice} run my schedule` });
      await expect(open).toBeChecked({ timeout: 15_000 });
      await open.click();
      await expect(open).not.toBeChecked();

      await desk.bringToFront();
      await desk.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(dialog).toHaveCount(0);
      await expect(desk.getByText('No clinician has opened their schedule', { exact: false })).toBeVisible();
      await expect(desk.getByText('Dana Newcomer')).toHaveCount(0);
      await desk.reload();
      await expect(desk.getByText('No clinician has opened their schedule to the front desk yet.', { exact: false })).toBeVisible({ timeout: 20_000 });
      await expect(desk.getByText('Dana Newcomer')).toHaveCount(0);

      // On a phone the page fits the screen.
      await desk.setViewportSize({ width: 390, height: 844 });
      expect(await desk.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    } finally {
      await deskContext.close();
      await clinicContext.close();
    }
  });
});
