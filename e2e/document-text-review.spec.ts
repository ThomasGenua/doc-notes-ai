import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { test, expect, PATIENTS, listName, openApp, API_URL } from './fixtures';

// PDF tooling is a server dependency; do not add a second frontend installation.
const { PDFDocument, StandardFonts } = createRequire(new URL('../server/package.json', import.meta.url))('pdf-lib') as typeof import('../server/node_modules/pdf-lib');

/** Local Docker qualification can connect by loopback while preserving the signed Host header. */
function storageTransport(value: string, headers: Record<string, string> = {}) {
  if (!process.env.E2E_STORAGE_CONNECT_ORIGIN) return { url: value, headers };
  const signed = new URL(value);
  const transport = new URL(process.env.E2E_STORAGE_CONNECT_ORIGIN);
  const originalHost = signed.host;
  signed.protocol = transport.protocol;
  signed.host = transport.host;
  return { url: signed.href, headers: { ...headers, Host: originalHost } };
}

test('reviewed document pages retain raw provenance, resume corrections and remain chart scoped', async ({ alicePage: page, bobPage }) => {
  test.setTimeout(180000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const http = page.context().request;
  const refreshed = await http.post(`${API_URL}/auth/refresh`);
  expect(refreshed.ok()).toBeTruthy();
  const session = await refreshed.json() as { accessToken: string; user: { id: string } };
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  const patient = PATIENTS.alice[0];
  const otherPatient = PATIENTS.alice[1];
  const patientIdFor = async (name: { first: string; last: string }) => {
    const found = await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${name.last}&first_name=eq.${name.first}`, { headers });
    expect(found.ok()).toBeTruthy();
    const rows = await found.json() as Array<{ id: string }>;
    expect(rows).toHaveLength(1);
    return rows[0]!.id;
  };
  const patientId = await patientIdFor(patient);
  const otherPatientId = await patientIdFor(otherPatient);

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const originals = [
    'SYNTHETIC DOCUMENT - NOT A PATIENT\nRaw dose 50 mg daily.\nNo fever.',
    'SYNTHETIC DOCUMENT - NOT A PATIENT\nNo chest pain.\nReported date: 2026-10-02.',
  ];
  originals.forEach(text => {
    const sheet = pdf.addPage([612, 792]);
    text.split('\n').forEach((line, i) => sheet.drawText(line, { x: 48, y: 720 - i * 36, size: 18, font }));
  });
  const bytes = Buffer.from(await pdf.save());
  const fileName = `Synthetic-document-review-${randomUUID()}.pdf`;
  const upload = await http.post(`${API_URL}/storage/upload-url`, {
    headers, data: { fileName, contentType: 'application/pdf', contentLength: bytes.length, patientId },
  });
  expect(upload.ok()).toBeTruthy();
  const signed = await upload.json() as { url: string; key: string; headers: Record<string, string> };
  let documentId: string | undefined;
  const readReview = async () => {
    const response = await http.post(`${API_URL}/clinical/document-text/get`, { headers, data: { patientId, documentId } });
    expect(response.ok()).toBeTruthy();
    return await response.json() as { sourceChanged: boolean; review: {
      id: string; version: number; state: string; sourceHash: string | null; pages: Array<{ page: number; method: string; text: string; reviewedText?: string; reviewed?: boolean; included?: boolean }>;
    } | null };
  };
  try {
    const putTransport = storageTransport(signed.url, signed.headers);
    const put = await http.put(putTransport.url, { headers: putTransport.headers, data: bytes });
    expect(put.ok(), 'the signed upload must reach real object storage').toBeTruthy();
    const filed = await http.post(`${API_URL}/data/patient_documents`, {
      headers: { ...headers, Prefer: 'return=representation' },
      data: {
        physician_id: session.user.id, patient_id: patientId,
        patient_name: `${patient.first} ${patient.last}`, file_name: fileName,
        file_type: 'application/pdf', file_size: bytes.length, file_path: signed.key,
        description: 'Synthetic browser qualification; description is not clinical source text.',
      },
    });
    expect(filed.ok()).toBeTruthy();
    const rows = await filed.json() as Array<{ id: string }>;
    expect(rows).toHaveLength(1);
    documentId = rows[0]!.id;

    const openChart = async () => {
      await openApp(page);
      await page.getByRole('button', { name: 'Patients', exact: true }).first().click();
      await page.getByText(listName(patient), { exact: true }).first().click();
      await page.getByRole('tab', { name: 'Timeline', exact: true }).click();
      // Anchor to the closest entry containing this exact filename and its review action.
      const document = page.getByText(fileName, { exact: true }).locator('xpath=ancestor::div[.//button[normalize-space()="Review document text"]][1]');
      await document.getByRole('button', { name: 'Review document text', exact: true }).click();
      await expect(page.getByRole('dialog', { name: 'Document text review' })).toBeVisible();
    };
    await openChart();
    const dialog = page.getByRole('dialog', { name: 'Document text review' });
    await dialog.getByRole('button', { name: 'Extract text for review', exact: true }).click();
    const pageOne = dialog.getByRole('textbox', { name: 'Reviewed text for page 1', exact: true });
    const pageTwo = dialog.getByRole('textbox', { name: 'Reviewed text for page 2', exact: true });
    await expect(pageOne).toHaveValue(/Raw dose 50 mg daily\./, { timeout: 60000 });
    await expect(pageTwo).toHaveValue(/No chest pain\./);
    await expect(dialog.getByRole('button', { name: 'Approve reviewed text', exact: true })).toBeDisabled();
    const extracted = await readReview();
    expect(extracted.review?.sourceHash).toBe(createHash('sha256').update(bytes).digest('hex'));

    const browserOriginal = page.waitForResponse(response =>
      response.url().endsWith('/clinical/document-text/preview') && response.request().method() === 'POST',
    { timeout: 60000 });
    await dialog.getByRole('button', { name: 'Compare with original page', exact: true }).nth(1).click();
    await expect(dialog.getByText('Original page 2', { exact: true })).toBeVisible();
    const preview = dialog.locator('img[data-page]');
    await expect(preview).toBeVisible();
    await expect(preview).toHaveAttribute('alt', 'Original document page 2');
    await expect(preview).toHaveAttribute('data-page', '2');
    await expect(preview).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => preview.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
    const browserDownload = await browserOriginal;
    expect(browserDownload.ok(), 'the authenticated preview must render the actual retained original').toBeTruthy();
    expect(browserDownload.headers()['content-type']).toContain('image/png');
    expect(browserDownload.headers()['cache-control']).toBe('no-store');
    expect(browserDownload.headers()['x-content-type-options']).toBe('nosniff');
    // Inspect the exact decoded browser Blob; Chromium/CDP may omit fetch body
    // capture even though the application received and displayed the PNG.
    const pageImage = Buffer.from(await preview.evaluate(async (element: HTMLImageElement) => {
      const response = await fetch(element.src);
      return Array.from(new Uint8Array(await response.arrayBuffer()));
    }));
    expect(pageImage.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(pageImage.length).toBeGreaterThan(1000);
    expect(pageImage.readUInt32BE(16)).toBeLessThanOrEqual(1800);
    expect(pageImage.readUInt32BE(20)).toBeLessThanOrEqual(1800);
    expect(browserDownload.request().postDataJSON()).toEqual({ patientId, documentId, reviewId: extracted.review!.id, version: extracted.review!.version, page: 2 });

    await dialog.getByRole('button', { name: 'Compare with original page', exact: true }).nth(0).click();
    await expect(dialog.getByText('Original page 1', { exact: true })).toBeVisible();
    await expect(preview).toHaveAttribute('data-page', '1');
    await expect.poll(() => preview.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);

    const corrected = 'SYNTHETIC CLINICIAN CORRECTION\nCorrect dose 5 mg daily.\nNo fever.';
    await pageOne.fill(corrected);
    const acknowledgements = dialog.getByRole('checkbox', { name: 'I compared this page with the original, including doses, dates and negation.', exact: true });
    await acknowledgements.nth(0).check();
    await expect(dialog.getByRole('button', { name: 'Approve reviewed text', exact: true })).toBeDisabled();
    const savedDraft = page.waitForResponse(response => response.url().endsWith('/clinical/document-text/save') && response.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'Save corrections', exact: true }).click();
    expect((await savedDraft).ok()).toBeTruthy();
    await expect(dialog.getByRole('button', { name: 'Save corrections', exact: true })).toBeDisabled();
    const draft = await readReview();
    expect(draft.review?.state).toBe('draft');
    expect(draft.review?.pages[0]?.reviewedText).toBe(corrected);
    expect(draft.review?.pages[0]?.text).toContain('Raw dose 50 mg daily.');
    expect(draft.review?.pages.map(part => part.method)).toEqual(['embedded', 'embedded']);
    expect(draft.review?.pages[1]?.reviewed).toBe(false);
    await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();

    await page.reload();
    await openChart();
    await expect(pageOne).toHaveValue(corrected);
    await expect(acknowledgements.nth(0)).toBeChecked();
    await expect(acknowledgements.nth(1)).not.toBeChecked();
    await dialog.getByRole('button', { name: 'Compare with original page', exact: true }).nth(1).click();
    await expect(preview).toHaveAttribute('data-page', '2');
    await expect.poll(() => preview.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
    await acknowledgements.nth(1).check();
    await expect(dialog.getByRole('button', { name: 'Approve reviewed text', exact: true })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Approve reviewed text', exact: true }).click();
    await expect(dialog.getByText('Approved extracted text is available for explicitly selected form sources. This is not a signed note or a chart update.', { exact: true })).toBeVisible();
    const approved = await readReview();
    expect(approved.sourceChanged).toBe(false);
    expect(approved.review?.state).toBe('approved');
    expect(approved.review?.pages).toHaveLength(2);
    expect(approved.review?.pages[0]?.text).toBe(draft.review?.pages[0]?.text);
    expect(approved.review?.pages[0]?.reviewedText).toBe(corrected);
    expect(approved.review?.pages[1]?.text).toContain('No chest pain.');
    expect(approved.review?.pages.every(part => part.reviewed && part.included)).toBe(true);
    await expect(pageOne).toBeDisabled();
    // Approval changes the version and clears old preview blobs. Reopen using
    // the approved review identity, both for the regression and visual QA.
    const approvedPreview = page.waitForResponse(response =>
      response.url().endsWith('/clinical/document-text/preview') && response.request().method() === 'POST',
    { timeout: 60000 });
    await dialog.getByRole('button', { name: 'Compare with original page', exact: true }).nth(1).click();
    await expect(preview).toHaveAttribute('data-page', '2');
    await expect.poll(() => preview.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
    const approvedImage = await approvedPreview;
    expect(approvedImage.ok()).toBeTruthy();
    expect(approvedImage.request().postDataJSON()).toEqual({ patientId, documentId, reviewId: approved.review!.id, version: approved.review!.version, page: 2 });

    const wrongChart = await http.post(`${API_URL}/clinical/document-text/get`, { headers, data: { patientId: otherPatientId, documentId } });
    expect(wrongChart.status()).toBe(404);
    const wrongChartWrite = await http.post(`${API_URL}/clinical/document-text/approve`, {
      headers, data: { patientId: otherPatientId, documentId, reviewId: approved.review!.id, version: approved.review!.version, pages: [] },
    });
    expect(wrongChartWrite.status()).toBe(404);
    const bobRefresh = await bobPage.context().request.post(`${API_URL}/auth/refresh`);
    expect(bobRefresh.ok()).toBeTruthy();
    const bob = await bobRefresh.json() as { accessToken: string };
    const foreign = await bobPage.context().request.post(`${API_URL}/clinical/document-text/get`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` }, data: { patientId, documentId },
    });
    expect(foreign.status()).toBe(404);
    const foreignWrite = await bobPage.context().request.post(`${API_URL}/clinical/document-text/approve`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` }, data: { patientId, documentId, reviewId: approved.review!.id, version: approved.review!.version, pages: [] },
    });
    expect(foreignWrite.status()).toBe(404);
    const foreignPreview = await bobPage.context().request.post(`${API_URL}/clinical/document-text/preview`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      data: { patientId, documentId, reviewId: approved.review!.id, version: approved.review!.version, page: 2 },
    });
    expect(foreignPreview.status()).toBe(404);
    const wrongChartPreview = await http.post(`${API_URL}/clinical/document-text/preview`, {
      headers, data: { patientId: otherPatientId, documentId, reviewId: approved.review!.id, version: approved.review!.version, page: 2 },
    });
    expect(wrongChartPreview.status()).toBe(404);
    expect((await readReview()).review?.pages[0]?.reviewedText).toBe(corrected);
    if (process.env.E2E_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/document-text-review.png`, fullPage: true });
  } finally {
    if (documentId) await http.delete(`${API_URL}/data/patient_documents?id=eq.${documentId}`, { headers });
    await http.delete(`${API_URL}/storage/object?key=${encodeURIComponent(signed.key)}`, { headers });
  }
});
