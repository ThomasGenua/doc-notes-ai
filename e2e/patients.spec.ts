import { type Page } from '@playwright/test';
import { test, expect, PATIENTS, listName, openApp } from './fixtures';

/**
 * Create a patient, see it in the list, and see the dashboard count move.
 *
 * The count assertion is the reason this spec exists, and it has now caught two
 * separate defects that a green pipeline had shipped:
 *
 *   * patients.photo_url did not exist, so every create and every edit returned
 *     500 and the screen said "Failed to create patient" — which reads like a
 *     transient problem rather than a permanent one.
 *   * `count=exact&head=true` returns the count in a header with an empty body,
 *     so every such response carried the same ETag and the browser served the
 *     first one forever. The tile froze: three patients in the database, three
 *     in the list, tile showing two.
 *
 * Neither is reachable by a unit test. Both are what "drive the app and look at
 * it" means.
 *
 * Each test creates its own patient. Sharing one between tests couples them to
 * an execution order, and the failure that produces — test two looking for a
 * row test one did not get to create — reads like a product bug.
 */

/** Unique per test, so a re-run never matches a previous run's row. */
function uniquePatient(label: string) {
  return { first: 'Rosalind', last: `${label}-${Math.random().toString(36).slice(2, 9)}` };
}

function totalPatients(page: Page) {
  // The card renders the title and the value as sibling <p> elements.
  return page
    .getByText('Total Patients', { exact: true })
    .locator('xpath=following-sibling::p[1]');
}

async function createPatient(page: Page, p: { first: string; last: string }) {
  await page.getByRole('button', { name: 'Add Patient' }).first().click();
  await page.locator('#firstName').fill(p.first);
  await page.locator('#lastName').fill(p.last);
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // The list, not a toast: a toast can appear on an optimistic update, whereas
  // the row appearing means the list re-read it from the server.
  await expect(page.getByText(listName(p)).first()).toBeVisible({ timeout: 15_000 });
}

test.describe.skip('patients', () => { // V1: Patients page removed from product surface
  test('a new patient reaches the list and the dashboard count', async ({ alicePage: page }) => {
    const patient = uniquePatient('Vasquez');
    await openApp(page);

    // The tile renders 0 before the counts land, and the greeting appears
    // first — so reading it straight away races the fetch. Alice always has
    // seeded patients, which makes 0 unambiguously "not loaded yet" rather
    // than a real value.
    await expect(totalPatients(page)).not.toHaveText('0', { timeout: 20_000 });

    const before = Number(await totalPatients(page).innerText());
    // Guards against the tile being broken in the other direction: if it read a
    // wrong-but-nonzero number, an increment-only assertion would still pass
    // and the spec would be worthless.
    expect(before, 'the seeded patients must already be counted').toBeGreaterThanOrEqual(2);

    await page.getByText('Total Patients', { exact: true }).click();
    await createPatient(page, patient);

    // Back to the dashboard the way a clinician would rather than by URL, so
    // the view remounts and the counts are genuinely re-read.
    await page.getByRole('button', { name: 'Today' }).first().click();
    await expect(totalPatients(page)).toHaveText(String(before + 1), { timeout: 15_000 });
  });

  test('survives a reload, so the row is in Postgres and not in memory', async ({ alicePage: page }) => {
    const patient = uniquePatient('Whitfield');
    await openApp(page);
    await page.getByText('Total Patients', { exact: true }).click();
    await createPatient(page, patient);

    await page.reload();
    await expect(page.getByText('Hello, Dr.')).toBeVisible({ timeout: 20_000 });
    await page.getByText('Total Patients', { exact: true }).click();

    await expect(page.getByText(listName(patient)).first()).toBeVisible({ timeout: 15_000 });
  });
});

test.describe.skip('patient isolation', () => { // V1: Patients page removed
  test('does not show one clinician another clinician\'s patients', async ({ bobPage: page }) => {
    // The assertion the whole authorization layer exists for, made through a
    // browser rather than against the API. Bob has a patient of his own, so an
    // empty list would be a genuine result rather than a page that never
    // loaded — without that this test passes when the list is simply broken.
    await openApp(page);
    await page.getByText('Total Patients', { exact: true }).click();

    await expect(page.getByText(listName(PATIENTS.bob[0])).first()).toBeVisible({ timeout: 15_000 });

    for (const p of PATIENTS.alice) {
      await expect(
        page.getByText(listName(p)),
        `${listName(p)} is not Bob's patient`,
      ).toHaveCount(0);
    }
  });
});
