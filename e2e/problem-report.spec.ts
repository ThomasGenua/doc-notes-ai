import { test, expect, openApp, apiSession } from './fixtures';

/**
 * "Report a problem" from the scribe: the report lands as a PHI-free metric
 * event, with the kind the clinician picked and the screen, and nothing typed.
 * The operator reads it with `npm run pilot:report`.
 */
test('a problem reported from the scribe is stored as a kind and a screen, with no text', async ({ alicePage: page }) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await openApp(page);
  const since = new Date(Date.now() - 60_000).toISOString();
  await page.getByRole('button', { name: 'Consultations' }).first().click();
  await expect(page.getByRole('button', { name: /Generate .* Note/ })).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Report a problem' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/No patient details, and there is no text box for them/)).toBeVisible();
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  await dialog.getByLabel('It worked, but too slowly to use between patients').click();
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByText('Problem reported').first()).toBeVisible({ timeout: 15_000 });
  await expect(dialog).toBeHidden();

  const api = await apiSession(page);
  const rows = await api.rows<{ problem_kind: string; problem_screen: string }>(
    `pilot_metric_events?select=problem_kind,problem_screen&event=eq.problem_reported&created_at=gte.${encodeURIComponent(since)}`,
  );
  expect(rows).toContainEqual({ problem_kind: 'too_slow', problem_screen: 'scribe' });
});
