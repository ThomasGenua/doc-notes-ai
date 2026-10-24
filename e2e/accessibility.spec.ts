import { type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { test, expect, openApp, openTool, PATIENTS, listName } from './fixtures';

/**
 * Every pilot screen and public page, checked against WCAG 2.1 A and AA with
 * axe, in the build a clinic receives.
 *
 * Ontario's accessibility standard (AODA) points at the same WCAG level. The
 * first run found the brand teal giving white button text 3.0:1 on every
 * screen (AA needs 4.5:1), the status colours under 3:1 ("Approved",
 * "Checked In", "In Room"), red allergy chips at 4.1:1, a warning line at 2:1,
 * five Settings and Security controls with no name, and the day's schedule and
 * the login history unreachable by keyboard. None remain; this keeps it so.
 *
 * axe finds what can be found automatically — perhaps a third of WCAG. It does
 * not replace a screen-reader pass or keyboard-only use by a person.
 */

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

async function violations(page: Page) {
  // Let entrance animations finish: an element mid-fade is measured at its
  // partial opacity and reported as low contrast.
  await page.waitForTimeout(800);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return violations.map((v) => ({
    rule: v.id,
    impact: v.impact,
    help: v.help,
    where: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
    why: v.nodes[0]?.failureSummary?.split('\n').slice(0, 3).join(' '),
    html: v.nodes[0]?.html.slice(0, 200),
  }));
}

async function screens(page: Page, visit: Array<[string, () => Promise<void>]>) {
  const found: Record<string, unknown[]> = {};
  for (const [name, go] of visit) {
    await go();
    const v = await violations(page);
    if (v.length) found[name] = v;
  }
  return found;
}

const nav = (page: Page, label: string) => () =>
  page.getByRole('button', { name: label, exact: true }).first().click();

test.describe('accessibility (WCAG 2.1 AA, axe)', () => {
  test('the public pages', async ({ page }) => {
    test.setTimeout(90_000);
    const visit = (path: string) => async () => {
      await page.goto(path);
      await page.waitForLoadState('load');
    };
    expect(
      await screens(page, [
        ['landing', visit('/')],
        ['sign in', visit('/auth')],
        ['sign up', visit('/auth?mode=signup')],
        ['privacy', visit('/privacy')],
        ['terms', visit('/terms')],
        ['find care', visit('/find-care')],
        ['practice encounter', visit('/practice')],
      ]),
    ).toEqual({});
  });

  test('every pilot screen, signed in', async ({ alicePage: page }) => {
    test.setTimeout(120_000);
    await openApp(page);
    expect(
      await screens(page, [
        ['dashboard', async () => {}],
        ['daily schedule', nav(page, 'Daily Schedule')],
        ['booking dialog', async () => {
          await page.getByRole('button', { name: 'New Appointment' }).first().click();
          await expect(page.getByRole('dialog')).toBeVisible();
        }],
        ['patients', async () => {
          await page.keyboard.press('Escape');
          await nav(page, 'Patients')();
        }],
        ['scribe', nav(page, 'Voice Notes')],
        ['notes', nav(page, 'Patient Notes')],
        ['vitals', nav(page, 'Vitals')],
        ['end of day', nav(page, 'End of Day')],
        ['referral letters', () => openTool(page, 'Referral Letters')],
        ['work and school notes', () => openTool(page, 'Work & School Notes')],
        ['settings', nav(page, 'Settings')],
        ['security', nav(page, 'Security')],
      ]),
    ).toEqual({});
  });

  test('the chart and its clinic workflows, a note before and after signing, and the results worklist', async ({ alicePage: page }) => {
    test.setTimeout(150_000);
    await openApp(page);
    const tab = (name: string) => () => page.getByRole('tab', { name, exact: true }).click();
    const workflow = (name: string) => async () => {
      const button = page.getByRole('navigation', { name: 'Clinical workflow' }).getByRole('button', { name, exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByText('Loading workflow…', { exact: true })).toHaveCount(0);
    };
    const complaint = `Accessibility check ${Math.random().toString(36).slice(2, 9)}`;
    expect(
      await screens(page, [
        ['patient chart', async () => {
          await nav(page, 'Patients')();
          await page.getByText(listName(PATIENTS.alice[0]), { exact: true }).first().click();
          await expect(page.getByRole('tab', { name: 'Clinical workflows', exact: true })).toBeVisible();
        }],
        ['saved letters', tab('Saved letters')],
        ['pre-visit intake', tab('Clinical workflows')],
        ['original PDF forms and the shared form library', workflow('Original PDF forms')],
        ['medication comparison', workflow('Medication comparison')],
        ['ask this chart', workflow('Ask this chart')],
        ['results follow-up', workflow('Results follow-up')],
        ['an unsigned note', async () => {
          await nav(page, 'Patient Notes')();
          await page.getByRole('button', { name: 'New Note' }).first().click();
          await page.locator('#note-patient').click();
          await page.getByRole('option', { name: listName(PATIENTS.alice[0]) }).click();
          await page.locator('#chiefComplaint').fill(complaint);
          await page.locator('#notes').fill('Synthetic accessibility note. Continue current management.');
          await page.getByRole('button', { name: 'Save Note' }).click();
          await page.getByText(complaint).first().click();
          await expect(page.getByRole('button', { name: 'Sign and lock', exact: true })).toBeVisible();
        }],
        ['a signed note', async () => {
          await page.getByRole('button', { name: 'Sign and lock', exact: true }).click();
          const dialog = page.getByRole('dialog');
          await dialog.getByRole('checkbox').check();
          await dialog.getByRole('button', { name: 'Sign and lock', exact: true }).click();
          await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
        }],
        ['end of day, results worklist open', async () => {
          await nav(page, 'End of Day')();
          await page.getByText('Results follow-up worklist', { exact: true }).click();
          await expect(page.getByText('Loading workflow…', { exact: true })).toHaveCount(0);
        }],
      ]),
    ).toEqual({});
  });

  test('the clinic day on a phone, and in the dark theme', async ({ alicePage: page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page);
    const tab = (label: string) => () =>
      page.getByRole('navigation', { name: 'Clinic' }).getByRole('button', { name: label, exact: true }).click();
    const phone = await screens(page, [
      ['dashboard', async () => {}],
      ['schedule', tab('Schedule')],
      ['scribe', tab('Voice Notes')],
      ['patients', tab('Patients')],
      ['notes', tab('Notes')],
    ]);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => window.localStorage.setItem('gptdoc-theme-v2', 'dark'));
    await page.reload();
    await expect(page.getByText('Welcome back')).toBeVisible({ timeout: 20_000 });
    const dark = await screens(page, [
      ['dashboard', async () => {}],
      ['daily schedule', nav(page, 'Daily Schedule')],
      ['patients', nav(page, 'Patients')],
      ['notes', nav(page, 'Patient Notes')],
      ['security', nav(page, 'Security')],
    ]);
    await page.evaluate(() => window.localStorage.setItem('gptdoc-theme-v2', 'light'));
    expect({ phone, dark }).toEqual({ phone: {}, dark: {} });
  });
});
