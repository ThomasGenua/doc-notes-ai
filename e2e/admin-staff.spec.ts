import { capturedLink } from './captured-mail';
import { ACCOUNTS, E2E_PASSWORD, beginWrittenNote, caseMarker, expect, nav, noteRow, test } from './fixtures';

test('admin staff convert a typed note and keep it as an unsigned draft', async ({ carolPage: page }) => {
  const access = page.waitForRequest(req => new URL(req.url()).pathname.endsWith('/auth/access-context'));
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'Hello, ' + ACCOUNTS.carol.fullName })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Consultation', exact: true })).toHaveCount(0);
  await expect(nav(page, 'Consultations')).toHaveCount(0);
  await expect(nav(page, 'AI Assistant')).toHaveCount(0);

  const reference = caseMarker();
  const source = 'Synthetic appointment follow-up ' + reference;
  await beginWrittenNote(page, reference);
  await page.getByLabel('Your note').fill(source);
  await expect(page.getByRole('button', { name: /dictate|finalize|approve and save|AI Treatment Suggestions/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Generate note' }).click();
  await expect(page.getByRole('heading', { name: 'Review generated note' })).toBeFocused();
  await expect(page.getByLabel('SOAP note')).toHaveValue(new RegExp('Working impression for ' + reference));
  await expect(page.getByRole('button', { name: /approve and save|reject|OHIP/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(noteRow(page, reference)).toContainText('Draft');
  await page.reload();
  await noteRow(page, reference).click();
  await expect(page.getByLabel('Notes', { exact: true })).toHaveValue(new RegExp(reference));

  const session = await access;
  const authorization = await session.headerValue('authorization');
  if (!authorization) throw new Error('Expected an authenticated workspace request');
  const api = session.url().replace(/\/auth\/access-context$/, '');
  const headers = { authorization, 'Content-Type': 'application/json' };
  const records = await fetch(api + '/data/patient_notes?select=id&chief_complaint=eq.' + encodeURIComponent(source), { headers });
  expect(records.status).toBe(200);
  const [{ id }] = await records.json() as Array<{ id: string }>;
  for (const [path, method, body] of [
    ['/transcribe-audio', 'POST', {}],
    ['/data/patient_notes?id=eq.' + id, 'PATCH', { status: 'approved' }],
    ['/rpc/cosign_note', 'POST', { p_note_id: id }],
  ] as const) {
    const response = await fetch(api + path, { method, headers, body: JSON.stringify(body) });
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('account_capability_required');
  }
  await page.goto('/app?view=voice-notes');
  await expect(page.getByText(/Your role does not include this screen/i)).toBeVisible();
  await expect(page.getByRole('button', { name: /Start Recording/ })).toHaveCount(0);
});

test('trialing admin staff can open their plan and see their conversion price', async ({ carolPage: page }) => {
  await page.goto('/app?view=subscription');
  await expect(page.getByText(/Free trial — ends .+, then CAD \$56\/month/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Start .*free trial/ })).toHaveCount(0);
});

test('admin staff signup verifies email and offers the two staff prices', async ({ page }) => {
  test.setTimeout(90_000);
  const email = 'staff.' + caseMarker().toLowerCase() + '@example.test';
  await page.goto('/auth?mode=signup&type=admin_staff');
  await expect(page.getByRole('radio', { name: 'Admin staff' })).toBeChecked();
  await expect(page.getByLabel(/licence|regulator|specialty|practice setting/i)).toHaveCount(0);
  await page.getByLabel('Full legal name').fill('Synthetic Office Staff');
  await page.getByLabel('Job title (optional)').fill('Office coordinator');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
  await page.getByLabel('Confirm password', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('checkbox', { name: /I agree to/i }).check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Verify Your Email' })).toBeVisible();
  await page.goto(await capturedLink(email, 'verify'));
  await expect(page.getByText('Email verified', { exact: true })).toBeVisible();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Subscription', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start 7-day free trial' })).toHaveCount(2);
  await expect(page.getByText(/Card required\. One trial per account/)).toBeVisible();
  await expect(page.getByText('CAD $56', { exact: true })).toBeVisible();
  await expect(page.getByText('CAD $560', { exact: true })).toBeVisible();
  await expect(page.getByText('CAD $79', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/profile verification pending/i)).toHaveCount(0);
});

test('both pricing groups fit mobile, tablet and desktop in English and French', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  for (const language of ['en', 'fr'] as const) {
    await page.evaluate(lang => localStorage.setItem('gptdoc-lang', lang), language);
    await page.reload();
    const fr = language === 'fr';
    for (const width of [320, 375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [name, type] of [[fr ? 'Médecins' : 'Doctors', 'doctor'], [fr ? 'Personnel administratif' : 'Admin staff', 'admin_staff']] as const) {
        const card = page.getByRole('group', { name });
        const cta = card.getByRole('link', { name: fr ? /Commencer l’essai gratuit de 7 jours/ : /Start 7-day free trial/ });
        await expect(cta).toHaveAttribute('href', '/auth?mode=signup&type=' + type);
        const fits = await card.evaluate(el => {
          const bounds = el.getBoundingClientRect();
          return bounds.left >= 0 && bounds.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1;
        });
        expect(fits).toBe(true);
      }
    }
  }
});
