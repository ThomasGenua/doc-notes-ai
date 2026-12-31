import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { test, expect, signInAs, FRONT_DESK_ACCOUNTS, API_URL } from './fixtures';

const { Client } = createRequire(new URL('../server/package.json', import.meta.url))(
  'pg',
) as typeof import('../server/node_modules/pg');

test('clinician compares rates and restores a reviewed copy of a prior fee book', async ({ page }) => {
  test.setTimeout(90000);
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname))
    throw Error('Use a local synthetic database only.');
  await signInAs(page, FRONT_DESK_ACCOUNTS.clinician);
  const session = (await (await page.request.post(API_URL + '/auth/refresh')).json()) as {
    user: { id: string };
  };
  const db = new Client({ connectionString: url });
  const sources = ['Synthetic first ' + randomUUID(), 'Synthetic second ' + randomUUID()];
  const board = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: 'Visit billing and reconciliation' }) })
    .last();
  const section = board
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: 'My OHIP fee book' }) })
    .last();
  const summary = section.locator('summary').first();
  const button = (name: string) => section.getByRole('button', { name, exact: true });
  const input = section.locator('input[type=file]');
  const upload = async (version: number, price: number) => {
    const json = [
      {
        from: '2025-01-01',
        through: '2029-12-31',
        source: sources[version],
        codes: [
          {
            code: 'A007A',
            description: 'Synthetic fee',
            unitCents: price,
            review: { phrases: [version ? 'Second synthetic assessment' : 'First synthetic assessment'] },
          },
        ],
      },
    ];
    await input.setInputFiles({
      name: 'synthetic.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(json)),
    });
    await expect(section.getByText(/SHA-256/)).toBeVisible();
  };
  const compareRules = async () => {
    await section.getByText('Test fee suggestions', { exact: true }).click();
    await button('Run examples').click();
    const cells = section.getByRole('row', { name: /Documented service/ }).getByRole('cell');
    await expect(cells).toHaveText(['No match', 'A007A']);
    await section.getByRole('combobox', { name: /Review phrase/ }).selectOption('1');
    await expect(cells).toHaveText(['A007A', 'No match']);
  };
  const approve = async () => {
    await button('Approve and replace fee book').click();
    await expect(section).not.toHaveAttribute('open', '');
    await summary.click();
  };
  await db.connect();
  try {
    await page.getByRole('button', { name: 'End of Day', exact: true }).first().click();
    await board.locator('summary').first().click();
    await board.getByRole('button', { name: 'Review visits', exact: true }).click();
    await summary.click();
    await upload(0, 1200);
    await approve();
    await expect(section.getByText(sources[0], { exact: true })).toBeVisible();
    await upload(1, 1325);
    await section.getByLabel('Find a fee change').fill('a007');
    await expect(section.getByText('$12.00 → $13.25', { exact: true })).toBeVisible();
    await compareRules();
    await approve();
    await button('Fee book history').click();
    await button('Preview restoration').first().click();
    await expect(section.getByText('$13.25 → $12.00', { exact: true })).toBeVisible();
    await compareRules();
    await approve();
    await expect(section.getByText(sources[0], { exact: true })).toBeVisible();
    const saved = await db.query(
      "SELECT schedule->0->>'source' AS source FROM private.ohip_books WHERE physician_id=$1 AND schedule->0->>'source'=ANY($2::text[]) ORDER BY id",
      [session.user.id, sources],
    );
    expect(saved.rows.map((r) => r.source)).toEqual([sources[0], sources[1], sources[0]]);
  } finally {
    await db.query(
      "DELETE FROM private.ohip_books WHERE physician_id=$1 AND schedule->0->>'source'=ANY($2::text[])",
      [session.user.id, sources],
    );
    await db.end();
  }
});
