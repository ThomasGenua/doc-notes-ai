import { test, expect, openApp, API_URL, apiSession, listName } from './fixtures';

/**
 * A video visit keeps the link the clinician pasted from their video platform.
 * Today's list opens it, Start visit has the scribe listen to the call, and the
 * note asks what a virtual visit's note records, writing only what the
 * clinician confirms. A phone visit has no link, starts on the microphone, and
 * says how a desk phone is heard. A link that is not https is refused.
 */
test('a video visit is joined, scribed from the call and documented as one; a phone visit says how it is heard', async ({ alicePage: page }) => {
  test.setTimeout(150_000);
  await page.addInitScript(() => localStorage.setItem('gptdoc-lang', 'en'));
  const stamp = Date.now();
  const video = { first: 'Vida', last: `VIDEO-${stamp}` };
  const phone = { first: 'Fona', last: `PHONE-${stamp}` };
  const link = `https://meet.example.test/j/${stamp}?pwd=abc`;
  const complaint = `Virtual visit ${stamp}`;

  await openApp(page);
  const http = page.context().request;
  const refreshed = await http.post(`${API_URL}/auth/refresh`);
  expect(refreshed.ok()).toBeTruthy();
  const session = (await refreshed.json()) as { accessToken: string; user: { id: string } };
  const headers = { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' };

  async function chartFor(patient: { first: string; last: string }) {
    const saved = await http.post(`${API_URL}/data/patients`, {
      headers,
      data: { physician_id: session.user.id, first_name: patient.first, last_name: patient.last },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    const rows = await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${patient.last}&first_name=eq.${patient.first}`, { headers });
    expect(rows.ok()).toBeTruthy();
    const [chart] = (await rows.json()) as Array<{ id: string }>;
    return chart!.id;
  }

  const book = (patientId: string, name: string, at: string, type: string, callLink: string | null) =>
    http.post(`${API_URL}/data/appointments`, {
      headers,
      data: {
        physician_id: session.user.id,
        patient_id: patientId,
        patient_name: name,
        scheduled_at: at,
        status: 'scheduled',
        appointment_type: type,
        duration_minutes: 15,
        call_link: callLink,
      },
    });

  const videoId = await chartFor(video);
  const phoneId = await chartFor(phone);
  const clinicDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', timeZoneName: 'shortOffset' }).formatToParts(new Date()).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT-4';
  const offsetHours = Number(zone.match(/GMT([+-]\d+)/)?.[1] ?? -4);
  const offset = `${offsetHours <= 0 ? '-' : '+'}${String(Math.abs(offsetHours)).padStart(2, '0')}:00`;
  const at = (totalMinutes: number) => {
    const hour = Math.floor(totalMinutes / 60);
    const minute = totalMinutes % 60;
    return `${clinicDay}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000${offset}`;
  };
  // Other specs book this clinician's day too, and the clinic refuses
  // overlapping visits: start in the first gap that holds both of these.
  const day = await http.get(
    `${API_URL}/data/appointments?select=scheduled_at,duration_minutes,status&scheduled_at=gte.${encodeURIComponent(at(0))}&scheduled_at=lt.${encodeURIComponent(at(24 * 60 - 1))}`,
    { headers },
  );
  expect(day.ok(), await day.text()).toBeTruthy();
  const dayStart = new Date(at(0)).getTime();
  const busy = ((await day.json()) as Array<{ scheduled_at: string; duration_minutes: number | null; status: string }>)
    .filter((visit) => !['cancelled', 'no-show'].includes(visit.status))
    .map((visit) => {
      const start = (new Date(visit.scheduled_at).getTime() - dayStart) / 60_000;
      return [start, start + (visit.duration_minutes ?? 15)] as const;
    });
  let startMinute = 8 * 60 + (stamp % 180);
  while (busy.some(([start, end]) => start < startMinute + 35 && end > startMinute)) startMinute += 5;
  expect(startMinute + 35, 'a free half hour today').toBeLessThan(24 * 60);

  // The slot is free, so this refusal is the link's: "Join call" opens it.
  const refused = await book(videoId, `${video.first} ${video.last}`, at(startMinute), 'telehealth', 'javascript:alert(1)');
  expect(refused.ok(), 'a link that is not https is refused').toBe(false);
  const booked = await book(videoId, `${video.first} ${video.last}`, at(startMinute), 'telehealth', link);
  expect(booked.ok(), await booked.text()).toBeTruthy();
  const [videoVisit] = (await booked.json()) as Array<{ id: string }>;
  const phoned = await book(phoneId, `${phone.first} ${phone.last}`, at(startMinute + 20), 'phone', null);
  expect(phoned.ok(), await phoned.text()).toBeTruthy();

  // Read again, so the charts booked above are in the note's patient list.
  await openApp(page);
  const list = page.getByRole('list', { name: "Today's visits" });
  const videoRow = list.getByRole('listitem').filter({ hasText: video.last });
  const phoneRow = list.getByRole('listitem').filter({ hasText: phone.last });
  await expect(videoRow).toContainText('Video visit', { timeout: 15_000 });
  const join = videoRow.getByRole('link', { name: `Join call with ${video.first} ${video.last}` });
  await expect(join).toHaveAttribute('href', link);
  await expect(join).toHaveAttribute('target', '_blank');
  await expect(join).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(phoneRow).toContainText('Phone visit');
  await expect(phoneRow.getByRole('link', { name: /Join call/ })).toHaveCount(0);

  // The booking dialog shows the link the visit holds.
  await videoRow.getByRole('button', { name: 'Reschedule' }).click();
  await expect(page.getByRole('dialog').getByLabel('Call link')).toHaveValue(link);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // A phone visit starts on the microphone and says how a desk phone is heard.
  const scribe = page.getByRole('heading', { name: 'Voice-to-Note Generator', level: 1 });
  const source = page.getByRole('combobox', { name: 'Recording source' });
  await phoneRow.getByRole('button', { name: 'Start visit' }).click();
  await expect(scribe).toBeVisible({ timeout: 15_000 });
  await expect(source).toHaveValue('microphone');
  await expect(page.getByText(/put the call on speaker and use the microphone/)).toBeVisible();

  // A video visit's scribe listens to the call, and asks for everyone's consent to that.
  await page.getByRole('button', { name: 'Dashboard', exact: true }).first().click();
  await videoRow.getByRole('button', { name: 'Start visit' }).click();
  await expect(scribe).toBeVisible({ timeout: 15_000 });
  await expect(source).toHaveValue('telehealth');
  await expect(page.getByRole('checkbox', { name: /all call participants/ })).toBeVisible();

  // The note for the visit under way asks what happened on the call.
  await page.getByRole('button', { name: 'Clinical Notes' }).first().click();
  await page.getByRole('button', { name: 'New Note' }).first().click();
  await page.locator('#note-patient').click();
  await page.getByRole('option', { name: listName(video) }).click();
  const card = page.getByRole('region', { name: 'Virtual visit' });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByRole('button', { name: 'Add to the note' }).click();
  await expect(card.getByRole('alert')).toContainText('Enter where the patient is');
  await card.getByLabel('Where the patient is').fill('home, Ottawa, Ontario');
  await card.getByRole('checkbox', { name: 'The patient consented to a virtual visit.' }).click();
  await card.getByRole('checkbox', { name: 'I confirmed the patient’s identity.' }).click();
  await card.getByRole('button', { name: 'Add to the note' }).click();
  const paragraph = [
    'Virtual visit (video).',
    'Patient location: home, Ottawa, Ontario.',
    'Consent to a virtual visit obtained. Patient identity confirmed.',
  ].join('\n');
  await expect(page.locator('#notes')).toHaveValue(paragraph);
  await page.locator('#notes').fill(`${paragraph}\n\nPlan:\nRest and fluids.`);
  await page.locator('#chiefComplaint').fill(complaint);
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText(complaint).first()).toBeVisible({ timeout: 15_000 });

  // Stored as the clinician confirmed it, against the video visit.
  const api = await apiSession(page);
  const [saved] = await api.rows<{ notes: string; appointment_id: string | null }>(
    `patient_notes?select=notes,appointment_id&chief_complaint=eq.${encodeURIComponent(complaint)}`,
  );
  expect(saved!.appointment_id).toBe(videoVisit!.id);
  expect(saved!.notes).toBe(`${paragraph}\n\nPlan:\nRest and fluids.`);
});
