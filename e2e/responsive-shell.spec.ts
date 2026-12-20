import { caseMarker, expect, nav, noteRow, openApp, PHYSICIANS, test, writeNote } from './fixtures';

test('tablet keeps primary navigation and header actions usable', async ({ bobPage: page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/app?view=consultations&source=fixture#workspace');
  await expect(nav(page, 'Consultations')).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(/\?view=voice-notes&source=fixture#workspace$/);
  for (const label of ['Today', 'Schedule', 'Consultations', 'Notes', 'AI Assistant']) {
    await expect(nav(page, label)).toBeVisible();
  }
  const header = page.locator('header');
  await expect(header.getByRole('button', { name: 'Start Consultation' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'New Note' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Open menu' })).toBeHidden();

  await page.evaluate(() => history.replaceState(history.state, '', '?view=old-bookmark&source=fixture#workspace'));
  await nav(page, 'Notes').click();
  await page.goBack();
  await expect(page).toHaveURL(/\?view=dashboard&source=fixture#workspace$/);
  await expect(nav(page, 'Today')).toHaveAttribute('aria-current', 'page');
  await page.goForward();
  await expect(nav(page, 'Notes')).toHaveAttribute('aria-current', 'page');
});

test('desktop exposes the profile menu and paid subscription', async ({ bobPage: page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page);
  await expect(nav(page, 'Settings', 'Account')).toBeVisible();
  await page.getByRole('button', { name: `Open profile menu for ${PHYSICIANS.bob.fullName}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
  await page.keyboard.press('Escape');
  await nav(page, 'Subscription', 'Account').click();
  await expect(page.getByRole('heading', { name: 'Subscription', exact: true })).toBeVisible();
  await expect(page.getByText('$79', { exact: true })).toBeVisible();
  await expect(page.getByText('$790', { exact: true })).toBeVisible();
});

test('the desktop rail gives the note editor more room and keeps navigation usable', async ({ bobPage: page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openApp(page);
  const reference = caseMarker();
  const draft = 'Follow-up for cough.\n\nSymptoms are improving since the last visit.';
  await writeNote(page, reference, draft);
  await page.reload();
  await noteRow(page, reference).click();
  const dismiss = page.getByRole('alert').filter({ hasText: 'Two-factor authentication' }).getByRole('button', { name: 'Dismiss' });
  if (await dismiss.isVisible()) await dismiss.click();
  const editor = page.getByRole('textbox', { name: 'Notes', exact: true });
  await expect(editor).toHaveValue(draft);
  const expandedEditorWidth = await editor.evaluate(el => el.clientWidth);
  const sidebar = page.locator('#desktop-side-menu');
  const collapse = sidebar.getByRole('button', { name: 'Collapse side menu', expanded: true });
  const expand = sidebar.getByRole('button', { name: 'Expand side menu', expanded: false });
  await expect(sidebar).toHaveCSS('width', '256px');
  await expect(sidebar).toHaveCSS('transition-property', 'width');
  await expect(nav(page, 'Notes')).toHaveAttribute('aria-current', 'page');
  await page.mouse.move(700, 70);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath('sidebar-expanded-1440.png'), animations: 'disabled' });

  await collapse.click();
  await expect(sidebar).toHaveCSS('width', '72px');
  await expect(page.getByRole('main')).toHaveCSS('width', '1368px');
  await expect(expand).toBeFocused();
  await expect(nav(page, 'Notes')).toHaveAttribute('aria-current', 'page');
  await expect(editor).toHaveValue(draft);
  expect(await editor.evaluate(el => el.clientWidth)).toBeGreaterThan(expandedEditorWidth);
  await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled();
  await page.mouse.move(700, 70);
  await page.screenshot({ path: testInfo.outputPath('sidebar-collapsed-1440.png'), animations: 'disabled' });

  const schedule = nav(page, 'Schedule');
  await schedule.hover();
  await expect(page.getByRole('tooltip', { name: 'Schedule' })).toBeVisible();
  await schedule.click();
  await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible();
  await expect(schedule).toHaveAttribute('aria-current', 'page');
  await expect(nav(page, 'Subscription', 'Account')).toBeInViewport();
  await expect(nav(page, 'Settings', 'Account')).toBeInViewport();
  await expand.click();
  await expect(sidebar).toHaveCSS('width', '256px');
  await expect(collapse).toBeFocused();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(sidebar).toHaveCSS('transition-property', 'none');
  await collapse.click();
  await nav(page, 'More').click();
  await expect(collapse).toBeVisible();
  await expect(nav(page, 'More')).toBeFocused();
  await expect(nav(page, 'Clinical Calculators')).toBeVisible();
});
