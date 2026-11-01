import { test, expect, openApp } from './fixtures';

const labels = [
  ['es', 'Iniciar grabación', 'Diccionario personal'],
  ['fr', 'Démarrer l’enregistrement', 'Dictionnaire personnel'],
  ['pt-BR', 'Iniciar gravação', 'Dicionário pessoal'],
  ['zh-Hans', '开始录音', '个人词典'],
  ['ja', '録音を開始', '個人辞書'],
  ['it', 'Avvia registrazione', 'Dizionario personale'],
] as const;
for (const [language, record, dictionary] of labels) {
  test(`clinical scribe interface ${language} preserves transcript and separate note settings`, async ({ alicePage: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // The clinician context is intentionally shared between specs. Reset only
    // presentation preference so the previous locale cannot rename navigation.
    await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
    await openApp(page);
    await page.getByRole('navigation', { name: 'Clinic' }).getByRole('button', { name: 'Consult', exact: true }).click();
    const source = 'Fictional source stays unchanged: negation, 5 mg, 日本語.';
    await page.locator('#transcript').fill(source);
    const before = await page.evaluate(() => localStorage.getItem('scribe_preferences_v1'));
    // At phone width the selector lives in the menu drawer. The first <select>
    // offering pt-BR is the desktop sidebar's copy, hidden at this width.
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('combobox', { name: 'Interface language' }).selectOption(language);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: record, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: dictionary, exact: true })).toBeVisible();
    await expect(page.locator('#transcript')).toHaveValue(source);
    expect(await page.evaluate(() => localStorage.getItem('scribe_preferences_v1'))).toBe(before);
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
}

test('personal dictionary persists explicit edits and undo without learning from the preview', async ({ alicePage: page, bobPage }) => {
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  await bobPage.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const term = 'fictionalterm' + Date.now();
  await openApp(page);
  await page.getByRole('button', { name: 'Consultations', exact: true }).first().click();
  await page.getByRole('button', { name: 'Personal dictionary', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Original term', { exact: true }).fill(term);
  await dialog.getByLabel('Preferred spelling', { exact: true }).fill('fictionalpreferred');
  await dialog.getByRole('button', { name: 'Save preference', exact: true }).click();
  const entry = dialog.locator('div.rounded.border').filter({ hasText: term });
  await expect(entry.getByRole('button', { name: 'Disable preference', exact: true })).toBeEnabled();
  await dialog.getByLabel('Preview with fictional text only', { exact: true }).fill(term);
  await expect(dialog.locator('output')).toHaveText('fictionalpreferred');
  await entry.getByRole('button', { name: 'Disable preference', exact: true }).click();
  await expect(dialog.locator('output')).toHaveText(term);
  await entry.getByRole('button', { name: 'Undo last change', exact: true }).click();
  await expect(dialog.locator('output')).toHaveText('fictionalpreferred');
  await page.reload();
  await page.getByRole('button', { name: 'Consultations', exact: true }).first().click();
  await page.getByRole('button', { name: 'Personal dictionary', exact: true }).click();
  await expect(entry.getByRole('button', { name: 'Disable preference', exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Preview with fictional text only', { exact: true })).toHaveValue('');
  await openApp(bobPage);
  await bobPage.getByRole('button', { name: 'Consultations', exact: true }).first().click();
  await bobPage.getByRole('button', { name: 'Personal dictionary', exact: true }).click();
  await expect(bobPage.getByRole('dialog').getByText(term, { exact: false })).toHaveCount(0);
});
