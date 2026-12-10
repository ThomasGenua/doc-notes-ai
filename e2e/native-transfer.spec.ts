import { expect, test } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// A synthetic 1 s, 440 Hz mono tone encoded as the recorder's AAC/M4A format.
const audio = readFileSync(resolve('e2e/data/synthetic-tone.m4a'));
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

test('native handoff verifies the selected chart and reconciles a decoded recording before releasing the phone receipt', async ({
  page,
  baseURL,
}) => {
  const owner = randomUUID(),
    recording = randomUUID(),
    uploadId = randomUUID(),
    key = 'synthetic/segment-1.wav';
  const patient = { id: randomUUID(), name: 'Test Fixture', dob: '1981-03-02', identity: 'e'.repeat(64) };
  const steps: string[] = [];
  let uploaded: Buffer | null = null;
  let reservedHash = '',
    reservedSize = 0,
    attempts = 0;

  await page.addInitScript(
    ({ recording, encoded }) => {
      const parts = [encoded.slice(0, 256), encoded.slice(256)];
      const state = window as Window & {
        verified?: string;
        bridgeOwner?: string;
        bridgePatient?: string;
        ReactNativeWebView?: { postMessage(value: string): void };
      };
      state.ReactNativeWebView = {
        postMessage(value) {
          const msg = JSON.parse(value);
          if (msg.type === 'verified') {
            state.verified = msg.id;
            return;
          }
          if (msg.type === 'begin') {
            state.bridgeOwner = msg.owner;
            state.bridgePatient = msg.patientId;
          }
          const index = msg.type === 'begin' ? 0 : msg.index;
          setTimeout(
            () =>
              window.dispatchEvent(
                new CustomEvent('gptdoc-transfer', {
                  detail: {
                    type: 'chunk',
                    id: recording,
                    nonce: msg.nonce,
                    index,
                    total: parts.length,
                    data: parts[index],
                  },
                }),
              ),
            0,
          );
        },
      };
    },
    { recording, encoded: audio.toString('base64') },
  );
  await page.route('**/auth/refresh', (r) =>
    r.fulfill({
      json: { accessToken: 'synthetic-session', user: { id: owner, email: 'recorder@example.invalid' } },
    }),
  );
  await page.route('**/clinical/connected/native-import/locate', async (r) => {
    expect(r.request().postDataJSON()).toEqual({ family: 'Fixture', dob: patient.dob });
    await r.fulfill({ json: { items: [patient] } });
  });
  await page.route('**/clinical/connected/native-import/begin', async (r) => {
    expect(r.request().postDataJSON()).toEqual({
      recordingId: recording,
      patientId: patient.id,
      identity: patient.identity,
      sourceHash: sha256(audio),
      segments: 1,
      consented: true,
    });
    steps.push('bind');
    await r.fulfill({ json: { verified: false } });
  });
  await page.route('**/scribe/recordings/reserve', async (r) => {
    const body = r.request().postDataJSON();
    expect(body).toMatchObject({ recordingId: recording, priorKeys: [], durationSeconds: 1 });
    expect(body.byteSize).toBeGreaterThan(30000);
    if (reservedHash) expect(body.sha256).toBe(reservedHash);
    reservedHash = body.sha256;
    reservedSize = body.byteSize;
    steps.push('reserve');
    await r.fulfill({
      json: uploaded
        ? { uploadId, key, keys: [key], verified: true }
        : {
            uploadId,
            key,
            keys: [],
            verified: false,
            url: new URL('/__fixture-audio', baseURL).href,
            headers: { 'Content-Type': 'audio/wav' },
          },
    });
  });
  await page.route('**/__fixture-audio', async (r) => {
    expect(r.request().method()).toBe('PUT');
    uploaded = r.request().postDataBuffer();
    expect(uploaded?.subarray(0, 4).toString()).toBe('RIFF');
    expect(uploaded?.subarray(8, 12).toString()).toBe('WAVE');
    expect(uploaded?.length).toBe(reservedSize);
    expect(sha256(uploaded!)).toBe(reservedHash);
    steps.push('upload');
    await r.fulfill({ status: 200, body: '' });
  });
  await page.route('**/scribe/recordings/complete', async (r) => {
    expect(r.request().postDataJSON()).toEqual({ recordingId: recording, uploadId });
    steps.push('complete');
    await r.fulfill({ json: { uploadId, key, keys: [key], verified: true } });
  });
  await page.route('**/scribe/recordings/reconcile', async (r) => {
    expect(r.request().postDataJSON()).toEqual({
      recordingId: recording,
      patientId: patient.id,
      expectedKeys: [key],
    });
    steps.push('reconcile');
    await r.fulfill({ json: { verified: ++attempts > 1, keys: [key] } });
  });
  await page.goto('/mobile-transfer');
  const transfer = page.getByRole('button', { name: 'Transfer this recording' });
  await expect(transfer).toBeDisabled();
  await page.getByLabel('Patient family name').fill('Fixture');
  await page.getByLabel('Date of birth').fill(patient.dob);
  await page.getByRole('button', { name: 'Find my patient' }).click();
  await page.getByRole('radio', { name: /Test Fixture/ }).check();
  await expect(transfer).toBeDisabled();
  await page.getByRole('checkbox', { name: /I verified/ }).check();
  await transfer.click();
  await expect(page.getByRole('status').filter({ hasText: 'waiting for verification' })).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, 'verified'))).toBeUndefined();
  await transfer.click();
  await expect(page.getByText(/Transfer verified/)).toBeVisible();
  expect(
    await page.evaluate(() =>
      ['bridgeOwner', 'bridgePatient', 'verified'].map((k) => Reflect.get(window, k)),
    ),
  ).toEqual([owner, patient.id, recording]);
  expect(steps).toEqual([
    'bind',
    'reserve',
    'upload',
    'complete',
    'reconcile',
    'bind',
    'reserve',
    'reconcile',
  ]);
});
