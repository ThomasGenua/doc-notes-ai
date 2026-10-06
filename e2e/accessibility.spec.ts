import { type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { test, expect, openApp, openTool } from './fixtures';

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
