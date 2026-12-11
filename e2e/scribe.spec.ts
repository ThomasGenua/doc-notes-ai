import type { Page } from '@playwright/test';
import { encodeWav } from '../src/lib/audio';
import { test, expect, caseMarker, expectCleanNoteOnOpen, finalizeNote, nav, noteRow, openApp, startConsultation, writeNote } from './fixtures';

async function consentToConsultation(page: Page, ref: string) {
  await openApp(page);
  await startConsultation(page, ref);
  await page.getByRole('checkbox', { name: /express verbal consent/i }).check();
  await expect(page.getByRole('button', { name: 'Start Recording' })).toBeEnabled();
}

async function generate(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Transcript', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Approve speaker draft' }).click();
  await expect(page.getByRole('textbox', { name: 'Generated clinical note' })).toBeVisible({ timeout: 30_000 });
}

async function saveConsultation(page: Page) {
  await page.getByRole('button', { name: 'Save consultation', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible({ timeout: 20_000 });
}

async function record(page: Page) {
  await page.getByRole('button', { name: 'Start Recording' }).click();
  const stop = page.getByRole('button', { name: 'Stop Recording' });
  await expect(stop).toBeVisible({ timeout: 20_000 });
  // Allow the fake microphone to produce actual PCM frames.
  await page.waitForTimeout(1_500);
  await stop.click();
  await expect(page.getByRole('textbox', { name: 'Transcript', exact: true })).toHaveValue(/stub transcription/i, { timeout: 45_000 });
}

test.describe('V1 scribe and review', () => {
  test.describe.configure({ timeout: 120_000 });

  test('a draft survives History, can be reviewed, finalized, and exported', async ({ alicePage: page }) => {
    const ref = caseMarker();
    const transcript = `Synthetic follow-up conversation for ${ref}.`;
    await consentToConsultation(page, ref);
    await generate(page, transcript);
    const draft = page.getByRole('textbox', { name: 'Generated clinical note' });
    await expect(draft).toHaveValue(new RegExp(`Working impression for ${ref}`));
    for (const heading of ['Subjective', 'Objective', 'Assessment', 'Plan']) {
      await expect(draft).toHaveValue(new RegExp(`^${heading}:$`, 'm'));
    }
    await page.getByRole('tab', { name: 'History' }).click();
    await page.getByRole('tab', { name: 'Consultation', exact: true }).click();
    await expect(draft).toHaveValue(new RegExp(ref));
    await saveConsultation(page);
    await page.reload();
    await page.getByRole('tab', { name: 'History' }).click();
    await expectCleanNoteOnOpen(page, () => page.getByRole('tabpanel', { name: 'History' }).getByRole('button').filter({ hasText: ref }).click());
    await expect(page.getByRole('textbox', { name: 'Source transcript', exact: true })).toHaveValue(transcript);
    await finalizeNote(page, ref);
    await openApp(page);
    await nav(page, 'Notes').click();
    await noteRow(page, ref).click();
    await expect(page.getByRole('heading', { name: 'Finalized Note' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Source transcript', exact: true })).toHaveValue('');
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('dialog').getByRole('button').filter({ hasText: /Clinical Note Summary/ }).click();
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/i);
  });

  test('editing a checked draft clears the old grounding result', async ({ alicePage: page }) => {
    const ref = caseMarker();
    await consentToConsultation(page, ref);
    await generate(page, `Synthetic conversation for grounding review, ${ref}.`);
    await saveConsultation(page);
    await nav(page, 'Notes').click();
    await noteRow(page, ref).click();
    await page.getByRole('button', { name: 'Check note', exact: true }).click();
    const result = page.getByText(/No issues were flagged by this check/i);
    await expect(result).toBeVisible({ timeout: 30_000 });
    const note = page.getByRole('textbox', { name: 'Notes', exact: true });
    await note.fill((await note.inputValue()) + '\nSynthetic revision.');
    await expect(result).toBeHidden();
    await expect(page.getByRole('button', { name: 'Check note', exact: true })).toBeVisible();
  });

  test('rejects unstructured SOAP output and keeps the source available for retry', async ({ alicePage: page }) => {
    const ref = caseMarker();
    await consentToConsultation(page, ref);
    const transcript = page.getByRole('textbox', { name: 'Transcript', exact: true });
    await transcript.fill(`NO-HEADINGS. Synthetic example for ${ref}.`);
    const result = page.waitForResponse(res => new URL(res.url()).pathname.endsWith('/ai/voice-to-note') && res.request().method() === 'POST');
    await page.getByRole('button', { name: 'Approve speaker draft' }).click();
    expect((await result).status()).toBe(502);
    await expect(page.getByText('Generation Failed', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Generated clinical note' })).toHaveCount(0);
    await expect(transcript).toHaveValue(new RegExp(ref));
  });

  test('recorded visits retain the working transcript and discard audio after transcription', async ({ alicePage: page }) => {
    const ref = caseMarker();
    await consentToConsultation(page, ref);
    await record(page);
    await page.getByRole('button', { name: 'Approve speaker draft' }).click();
    await saveConsultation(page);
    await openApp(page);
    await nav(page, 'Notes').click();
    await noteRow(page, ref).click();
    await expect(page.getByRole('textbox', { name: 'Source transcript', exact: true })).toHaveValue(/stub transcription/i);
    await expect(page.locator('audio')).toHaveCount(0);
  });

  test('plays the stored recording on a legacy note after reloading it', async ({ alicePage: page }) => {
    const ref = caseMarker();
    // Use an authenticated request from this fixture to address its own API.
    const request = page.waitForRequest(req => req.method() === 'GET' && new URL(req.url()).pathname.endsWith('/data/patient_notes'));
    await openApp(page);
    const source = await request;
    const apiBase = source.url().split('/data/patient_notes')[0];
    const authorization = await source.headerValue('authorization');
    if (!authorization) throw new Error('Expected the signed-in clinician’s API session');
    const headers = { Authorization: authorization };
    const body = 'Synthetic legacy playback fixture: ' + ref;
    await writeNote(page, ref, body);
    const saved = await page.request.get(apiBase + '/data/patient_notes', {
      headers, params: { select: 'id', chief_complaint: 'eq.' + body },
    });
    expect(saved.ok()).toBe(true);
    const rows = await saved.json() as Array<{ id: string }>;
    expect(rows).toHaveLength(1);
    const params = { id: 'eq.' + rows[0].id };
    const signed = await page.request.post(apiBase + '/storage/upload-url', {
      headers, data: { fileName: ref + '.wav', contentType: 'audio/wav' },
    });
    expect(signed.status()).toBe(200);
    const object = await signed.json() as { key: string; url: string; headers: Record<string, string> };
    try {
      const audio = encodeWav([new Int16Array(16_000)], 16_000);
      const upload = await page.request.put(object.url, { headers: object.headers, data: Buffer.from(await audio.arrayBuffer()) });
      expect(upload.ok()).toBe(true);
      const link = await page.request.patch(apiBase + '/data/patient_notes', {
        headers: { ...headers, Prefer: 'return=representation' }, params,
        data: { audio_path: object.key, audio_duration_seconds: 1 },
      });
      expect(link.ok()).toBe(true);
      expect((await link.json()).length).toBe(1);
      await openApp(page);
      await nav(page, 'Notes').click();
      await noteRow(page, ref).click();
      const player = page.locator('audio[controls]');
      await expect(player).toBeVisible();
      await player.evaluate(async (el: HTMLAudioElement) => { el.muted = true; await el.play(); });
      await expect.poll(() => player.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0);
    } finally {
      const unlink = await page.request.patch(apiBase + '/data/patient_notes', {
        headers, params, data: { audio_path: null, audio_duration_seconds: null },
      });
      const removed = await page.request.delete(apiBase + '/storage/object', { headers, params: { key: object.key } });
      expect(unlink.ok()).toBe(true);
      expect(removed.ok()).toBe(true);
    }
  });

  test('transcribes microphone input and waits for speaker approval', async ({ alicePage: page }) => {
    await consentToConsultation(page, caseMarker());
    await expect(page.getByRole('textbox', { name: 'Transcript', exact: true })).toHaveValue('');
    await record(page);
    await expect(page.getByRole('button', { name: 'Approve speaker draft' })).toBeEnabled();
    await expect(page.getByRole('textbox', { name: 'Generated clinical note' })).toHaveCount(0);
  });
});
