import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

describe('document workflow under real RLS', { skip: !process.env.DATABASE_ADMIN_URL }, () => {
  let db: typeof import('../db.js');
  let action: typeof import('./service.js').letterAction;
  const physicianId = randomUUID();
  const otherId = randomUUID();
  const patientId = randomUUID();
  const otherPatientId = randomUUID();
  const actor = { userId: physicianId, email: `flow-${physicianId}@test.local` };
  const other = { userId: otherId, email: `flow-${otherId}@test.local` };
  const draftId = randomUUID();
  const mutationId = randomUUID();
  const contactId = randomUUID();
  const documentId = randomUUID();
  const foreignDocumentId = randomUUID();

  before(async () => {
    db = await import('../db.js');
    action = (await import('./service.js')).letterAction;
    await db.withoutActor(async tx => {
      await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now()),($3,$4,now())', [physicianId, actor.email, otherId, other.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name,allergies) VALUES($1,$2,'Synthetic','Draft','{Penicillin}'),($3,$4,'Other','Chart','{}')", [patientId, physicianId, otherPatientId, physicianId]);
      await tx.query(`INSERT INTO public.patient_documents(id,physician_id,patient_id,patient_name,file_name,file_path,file_type,file_size)
        VALUES($1,$2,$3,'Synthetic Draft','lab.pdf',$4,'application/pdf',1200),($5,$2,$6,'Other Chart','other.pdf',$7,'application/pdf',800)`,
      [documentId, physicianId, patientId, `${physicianId}/lab.pdf`, foreignDocumentId, otherPatientId, `${physicianId}/other.pdf`]);
    });
  });

  after(async () => {
    await db.withoutActor(async tx => {
      await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
      await tx.query('DELETE FROM public.chart_letter_attachments WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.chart_letter_drafts WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.referral_events WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.referrals WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.chart_letters WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.referral_contacts WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.patient_documents WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[physicianId, otherId]]);
    });
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  const draftBody = (patch: Record<string, unknown> = {}) => ({
    id: draftId, patientId, expectedVersion: 0, mutationId, kind: 'referral_letter', title: 'Draft', text: 'Exact draft',
    fileName: 'letter.txt', documentLanguage: 'en', recipient: 'Dr. Synthetic', fields: { reason: 'Pain', specialty: 'Cardiology', urgency: 'routine' },
    attachmentIds: [], ...patch,
  });

  it('saves a draft, retries the same mutation, and rejects a second tab', async () => {
    const first = await action(actor, 'draft-save', draftBody());
    assert.equal(first.draft.text, 'Exact draft');
    assert.equal(first.draft.version, 1);
    const retry = await action(actor, 'draft-save', draftBody());
    assert.equal(retry.draft.version, 1);
    await assert.rejects(action(actor, 'draft-save', draftBody({ text: 'Other tab', mutationId: randomUUID() })), { status: 409 });
    const listed = await action(actor, 'draft-list', { patientId, kind: 'referral_letter' });
    assert.equal(listed.items.length, 1);
    assert.ok(!('text' in listed.items[0]));
    await assert.rejects(action(other, 'draft-load', { patientId, id: draftId }), { status: 404 });
  });

  it('refuses another chart’s document and keeps a saved copy immutable when the contact changes', async () => {
    await assert.rejects(action(actor, 'save', {
      id: randomUUID(), patientId, kind: 'referral_letter', title: 'Bad', text: 'Body', fileName: 'bad.txt', recipient: 'X', attachmentIds: [foreignDocumentId],
    }), { status: 400 });
    const contact = await action(actor, 'contact-save', {
      id: contactId, expectedVersion: 0, mutationId: randomUUID(), name: 'Dr. Synthetic', specialty: 'Cardiology', fax: '4165550199', confirmDuplicate: true,
    });
    const letterId = randomUUID();
    const saved = await action(actor, 'save', {
      id: letterId, patientId, kind: 'referral_letter', title: 'Referral', text: 'Exact letter body', fileName: 'referral.txt', recipient: 'Dr. Synthetic',
      contactId, attachmentIds: [documentId], fields: { reason: 'Pain', specialty: 'Cardiology', urgency: 'routine' },
    });
    assert.equal(saved.attachment_manifest[0].fileName, 'lab.pdf');
    await action(actor, 'contact-save', {
      id: contactId, expectedVersion: contact.version, mutationId: randomUUID(), name: 'Dr. Renamed', specialty: 'Cardiology', fax: '4165550199', confirmDuplicate: true,
    });
    const reread = await action(actor, 'get', { patientId, id: letterId });
    assert.equal(reread.text, 'Exact letter body');
    assert.equal(reread.contact_snapshot.name, 'Dr. Synthetic');
    const referral = await action(actor, 'start-referral', { patientId, letterId, idempotencyKey: randomUUID() });
    assert.equal(referral.patient_id, patientId);
    assert.equal(referral.status, 'pending');
    assert.equal(referral.sent_at, null);
    const again = await action(actor, 'start-referral', { patientId, letterId, idempotencyKey: referral.idempotency_key });
    assert.equal(again.id, referral.id);
    const count = await db.withActor(actor, tx => tx.query('SELECT count(*)::int AS n FROM public.referrals WHERE physician_id=$1', [physicianId]));
    assert.equal(count.rows[0].n, 1);
  });

  it('records a returned report separately from reviewing it', async () => {
    const letterId = randomUUID();
    await action(actor, 'save', {
      id: letterId, patientId, kind: 'referral_letter', title: 'Report source', text: 'Letter before the report', fileName: 'report-source.txt', recipient: 'Dr. Synthetic',
      fields: { reason: 'Pain', specialty: 'Cardiology', urgency: 'routine' },
    });
    const referral = await action(actor, 'start-referral', { patientId, letterId, idempotencyKey: randomUUID() });
    const confirmed = await action(actor, 'confirm-recipient', { referralId: referral.id, patientId, idempotencyKey: randomUUID() });
    assert.equal(confirmed.already, false);
    assert.ok(confirmed.referral.recipient_confirmed_at);
    assert.equal(confirmed.referral.sent_at, null);
    assert.equal(confirmed.referral.status, 'pending');
    assert.equal(confirmed.referral.provider_confirmed_at, null);
    const confirmedAgain = await action(actor, 'confirm-recipient', { referralId: referral.id, patientId, idempotencyKey: randomUUID() });
    assert.equal(confirmedAgain.already, true);
    assert.equal(new Date(confirmedAgain.referral.recipient_confirmed_at).toISOString(), new Date(confirmed.referral.recipient_confirmed_at).toISOString());
    const receiptEvents = await db.withActor(actor, tx => tx.query(
      `SELECT kind, manual FROM public.referral_events WHERE referral_id=$1 AND kind='recipient_confirmed'`, [referral.id]));
    assert.equal(receiptEvents.rows.length, 1);
    assert.equal(receiptEvents.rows[0].manual, true);
    await assert.rejects(action(actor, 'review-report', { referralId: referral.id, patientId, idempotencyKey: randomUUID() }), { status: 409 });
    await assert.rejects(action(actor, 'record-report', {
      referralId: referral.id, patientId, idempotencyKey: randomUUID(), receivedOn: '2026-03-02', documentId: foreignDocumentId,
    }), { status: 400 });
    const key = randomUUID();
    const recorded = await action(actor, 'record-report', {
      referralId: referral.id, patientId, idempotencyKey: key, receivedOn: '2026-03-02', summary: 'Synthetic consult note', documentId,
    });
    assert.equal(recorded.already, false);
    assert.ok(recorded.referral.report_received_at);
    assert.equal(recorded.referral.acknowledged_at, null);
    const linked = await action(actor, 'referral-for-letter', { patientId, letterId });
    assert.equal(linked.referral.report_summary, 'Synthetic consult note');
    assert.equal(linked.events.some((event: { kind: string; manual: boolean }) => event.kind === 'report_received' && event.manual), true);
    assert.equal((await action(actor, 'record-report', {
      referralId: referral.id, patientId, idempotencyKey: key, receivedOn: '2026-03-02',
    })).already, true);
    await assert.rejects(action(actor, 'record-report', {
      referralId: referral.id, patientId, idempotencyKey: randomUUID(), receivedOn: '2026-03-03',
    }), { status: 409 });
    const reviewed = await action(actor, 'review-report', { referralId: referral.id, patientId, idempotencyKey: randomUUID() });
    assert.ok(reviewed.referral.acknowledged_at);
    const audit = JSON.stringify(await db.withActor(actor, tx => tx.query(
      `SELECT detail FROM public.referral_events WHERE referral_id=$1`, [referral.id])));
    assert.equal(audit.includes('Synthetic consult note'), false);
    const listed = await action(actor, 'list', { patientId });
    const row = listed.items.find((item: { id: string }) => item.id === letterId);
    assert.equal(row.referral_id, referral.id);
    assert.equal(row.referral_sent_at, null);
    assert.ok(row.referral_report_received_at);
    assert.ok(row.referral_acknowledged_at);
    assert.ok(row.referral_recipient_confirmed_at);
    assert.equal(JSON.stringify(listed).includes('Synthetic consult note'), false);
    assert.equal(JSON.stringify(listed).includes('Letter before the report'), false);
  });

  it('keeps one chart copy when the same completed form is saved again', async () => {
    const fields = { formDraftId: randomUUID() };
    const text = 'Approved clinic sample. Nothing invented.';
    const first = await action(actor, 'save', {
      id: randomUUID(), patientId, kind: 'completed_form', title: 'Clinic sample', text, fileName: 'completed-form.txt', recipient: '', fields,
    });
    const second = await action(actor, 'save', {
      id: randomUUID(), patientId, kind: 'completed_form', title: 'Clinic sample', text, fileName: 'completed-form.txt', recipient: '', fields,
    });
    assert.equal(second.id, first.id);
    const edited = await action(actor, 'save', {
      id: randomUUID(), patientId, kind: 'completed_form', title: 'Clinic sample', text: `${text}\nA later answer.`, fileName: 'completed-form.txt', recipient: '', fields,
    });
    assert.notEqual(edited.id, first.id);
    const count = await db.withActor(actor, tx => tx.query(
      `SELECT count(*)::int AS n FROM public.chart_letters WHERE physician_id=$1 AND kind='completed_form' AND fields->>'formDraftId'=$2`,
      [actor.userId, fields.formDraftId]));
    assert.equal(count.rows[0].n, 2);
  });

  it('lists a work-note draft by its seen-on day and not by the letter text', async () => {
    const id = randomUUID();
    await action(actor, 'draft-save', {
      id, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'work_note',
      title: 'Note for Synthetic', text: 'Private draft wording.', fileName: 'note.txt', documentLanguage: 'en', recipient: '',
      fields: { form: { seenOn: '2026-09-20', details: 'Patient asked to include this.' } },
    });
    const listed = await action(actor, 'draft-list', { patientId, kind: 'work_note' });
    assert.equal(listed.items.length, 1);
    assert.equal(listed.items[0].seen_on, '2026-09-20');
    assert.ok(!('text' in listed.items[0]));
    assert.ok(!('fields' in listed.items[0]));
    assert.ok(!JSON.stringify(listed.items[0]).includes('Private draft'));
    assert.ok(!JSON.stringify(listed.items[0]).includes('Patient asked'));
    await action(actor, 'draft-discard', { id, patientId, expectedVersion: 1, mutationId: randomUUID() });
  });

  it('keeps a work-note draft whose seen-on day is in range and drops one outside it', async () => {
    const inRange = randomUUID();
    const outRange = randomUUID();
    const save = (id: string, seenOn: string, wording: string) => action(actor, 'draft-save', {
      id, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'work_note',
      title: 'Note for Synthetic', text: wording, fileName: 'note.txt', documentLanguage: 'en', recipient: '',
      fields: { form: { seenOn, details: wording } },
    });
    await save(inRange, '2026-09-20', 'Private in-range wording.');
    await save(outRange, '2026-08-01', 'Private out-of-range wording.');
    const listed = await action(actor, 'draft-list', { patientId, from: '2026-09-20', to: '2026-09-20' });
    const ids = listed.items.map((item: { id: string }) => item.id);
    assert.ok(ids.includes(inRange));
    assert.ok(!ids.includes(outRange));
    assert.ok(!ids.includes(draftId));
    assert.ok(!JSON.stringify(listed.items).includes('Private'));
    await action(actor, 'draft-discard', { id: inRange, patientId, expectedVersion: 1, mutationId: randomUUID() });
    await action(actor, 'draft-discard', { id: outRange, patientId, expectedVersion: 1, mutationId: randomUUID() });
  });

  it('filters drafts by type and by title or recipient, not by the letter text', async () => {
    const work = randomUUID();
    await action(actor, 'draft-save', {
      id: work, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'work_note',
      title: 'Note for Synthetic', text: 'Private draft wording.', fileName: 'note.txt', documentLanguage: 'en', recipient: 'School office',
      fields: { form: { seenOn: '2026-09-20', details: 'Private details.' } },
    });
    const byTitle = await action(actor, 'draft-list', { patientId, q: 'Note for Synthetic' });
    assert.deepEqual(byTitle.items.map((item: { id: string }) => item.id), [work]);
    const byRecipient = await action(actor, 'draft-list', { patientId, q: 'Dr. Synthetic' });
    assert.ok(byRecipient.items.some((item: { id: string }) => item.id === draftId));
    assert.ok(!byRecipient.items.some((item: { id: string }) => item.id === work));
    const workOnly = await action(actor, 'draft-list', { patientId, kind: 'work_note' });
    assert.ok(workOnly.items.every((item: { kind: string }) => item.kind === 'work_note'));
    assert.ok(workOnly.items.some((item: { id: string }) => item.id === work));
    assert.equal((await action(actor, 'draft-list', { patientId, kind: 'completed_form' })).items.length, 0);
    assert.equal((await action(actor, 'draft-list', { patientId, q: 'Private draft wording' })).items.length, 0);
    assert.ok(!JSON.stringify(byTitle.items).includes('Private'));
    await action(actor, 'draft-discard', { id: work, patientId, expectedVersion: 1, mutationId: randomUUID() });
  });

  it('lists a work-note absence by the days the clinician entered and not by the reason', async () => {
    const save = (id: string, form: Record<string, unknown>) => action(actor, 'draft-save', {
      id, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'work_note',
      title: 'Note for Synthetic', text: 'Private absence wording.', fileName: 'note.txt', documentLanguage: 'en', recipient: '',
      fields: { form },
    });
    const excused = randomUUID();
    const off = randomUUID();
    const reversed = randomUUID();
    const referral = randomUUID();
    await save(excused, { excuse: true, seenOn: '2026-09-20', excusedFrom: '2026-09-20', excusedTo: '2026-09-22', returnOn: '2026-09-23', details: 'Private absence reason.', restrictions: 'No ladders.' });
    await save(off, { excuse: false, seenOn: '2026-09-20', excusedFrom: '2026-09-20', excusedTo: '2026-09-22', returnOn: '2026-09-23', details: 'Private absence reason.' });
    await save(reversed, { excuse: true, seenOn: '2026-09-20', excusedFrom: '2026-09-22', excusedTo: '2026-09-20', returnOn: '2026-09-21', details: 'Private absence reason.' });
    await action(actor, 'draft-save', {
      id: referral, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'referral_letter',
      title: 'Referral draft', text: 'Private referral wording.', fileName: 'letter.txt', documentLanguage: 'en', recipient: 'Dr. Synthetic',
      fields: { form: { excuse: true, excusedFrom: '2026-09-20', excusedTo: '2026-09-22' }, reason: 'Pain' },
    });
    try {
      const listed = await action(actor, 'draft-list', { patientId });
      const row = listed.items.find((item: { id: string }) => item.id === excused);
      assert.equal(row.excused_from, '2026-09-20');
      assert.equal(row.excused_to, '2026-09-22');
      assert.equal(row.return_on, '2026-09-23');
      const hidden = listed.items.find((item: { id: string }) => item.id === off);
      assert.equal(hidden.excused_from, null);
      assert.equal(hidden.return_on, null);
      const backwards = listed.items.find((item: { id: string }) => item.id === reversed);
      assert.equal(backwards.excused_from, null);
      assert.equal(backwards.return_on, null);
      const other = listed.items.find((item: { id: string }) => item.id === referral);
      assert.equal(other.excused_from, null);
      const body = JSON.stringify(listed.items);
      assert.equal(body.includes('Private absence'), false);
      assert.equal(body.includes('No ladders'), false);
      assert.equal(body.includes('Private referral'), false);
    } finally {
      for (const id of [excused, off, reversed, referral]) {
        await action(actor, 'draft-discard', { id, patientId, expectedVersion: 1, mutationId: randomUUID() });
      }
    }
  });

  it('names the signed note clinic day on a work-note draft and not the note', async () => {
    const noteId = randomUUID();
    const otherNoteId = randomUUID();
    const id = randomUUID();
    const complaint = 'Synthetic source complaint';
    const assessment = 'Synthetic source assessment';
    await db.withoutActor(async tx => {
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, chief_complaint, notes, status, created_at)
         VALUES ($1,$2,$3,'Synthetic Draft',$4,$5,'approved',$6),
                ($7,$2,$8,'Other Chart','Other chart cough','Other chart assessment.','approved',$9)`,
        [noteId, physicianId, patientId, complaint, `Assessment:\n${assessment}`, '2026-10-03T02:30:00.000Z', otherNoteId, otherPatientId, '2020-01-01T15:00:00.000Z'],
      );
    });
    await action(actor, 'draft-save', {
      id, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'work_note',
      title: 'Note for Synthetic', text: 'Private source wording.', fileName: 'note.txt', documentLanguage: 'en', recipient: '',
      sourceNoteId: noteId,
      fields: { form: { seenOn: '2026-10-02', details: 'Private source details.' } },
    });
    const listed = await action(actor, 'draft-list', { patientId, kind: 'work_note' });
    const row = listed.items.find((item: { id: string }) => item.id === id);
    assert.equal(row.source_note_id, noteId);
    assert.equal(new Date(row.source_note_created_at).toISOString(), '2026-10-03T02:30:00.000Z');
    assert.equal(row.seen_on, '2026-10-02');
    const body = JSON.stringify(listed.items);
    assert.equal(body.includes(complaint), false);
    assert.equal(body.includes(assessment), false);
    assert.equal(body.includes('Private source'), false);
    assert.ok(!('text' in row));
    assert.ok(!('fields' in row));

    await db.withoutActor(tx => tx.query('UPDATE public.chart_letter_drafts SET source_note_id=$1 WHERE id=$2', [otherNoteId, id]));
    const foreign = await action(actor, 'draft-list', { patientId, kind: 'work_note' });
    const hidden = foreign.items.find((item: { id: string }) => item.id === id);
    assert.equal(hidden.source_note_id, otherNoteId);
    assert.equal(hidden.source_note_created_at, null);
    assert.equal(JSON.stringify(foreign.items).includes('Other chart'), false);

    await db.withoutActor(async tx => {
      await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
      await tx.query('DELETE FROM public.patient_notes WHERE id=$1', [noteId]);
      await tx.query('UPDATE public.chart_letter_drafts SET source_note_id=$1 WHERE id=$2', [noteId, id]);
    });
    const gone = await action(actor, 'draft-list', { patientId, kind: 'work_note' });
    const missing = gone.items.find((item: { id: string }) => item.id === id);
    assert.equal(missing.source_note_id, noteId);
    assert.equal(missing.source_note_created_at, null);
    assert.equal(JSON.stringify(gone.items).includes(complaint), false);
    await action(actor, 'draft-discard', { id, patientId, expectedVersion: 1, mutationId: randomUUID() });
    await db.withoutActor(async tx => {
      await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
      await tx.query('DELETE FROM public.patient_notes WHERE id=$1', [otherNoteId]);
    });
  });

  it('names the signed note clinic day on a referral and not the note', async () => {
    const noteId = randomUUID();
    const complaint = 'Synthetic referral complaint';
    const plan = 'Synthetic referral plan';
    const draft = randomUUID();
    const letterId = randomUUID();
    await db.withoutActor(tx => tx.query(
      `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, chief_complaint, notes, status, created_at)
       VALUES ($1,$2,$3,'Synthetic Draft',$4,$5,'approved',$6)`,
      [noteId, physicianId, patientId, complaint, `Plan:\n${plan}`, '2026-10-03T02:30:00.000Z'],
    ));
    try {
      await action(actor, 'draft-save', {
        id: draft, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'referral_letter',
        title: 'Linked referral draft', text: 'Private referral draft body', fileName: 'letter.txt',
        documentLanguage: 'en', recipient: 'Dr. Synthetic', sourceNoteId: noteId,
        fields: { reason: complaint, specialty: 'Cardiology', urgency: 'routine' },
      });
      await action(actor, 'save', {
        id: letterId, patientId, kind: 'referral_letter', title: 'Linked referral letter', text: 'Private referral saved body',
        fileName: 'linked.txt', recipient: 'Dr. Synthetic', sourceNoteId: noteId,
        fields: { reason: complaint, specialty: 'Cardiology', urgency: 'routine' },
      });
      const drafts = await action(actor, 'draft-list', { patientId, kind: 'referral_letter' });
      const draftRow = drafts.items.find((item: { id: string }) => item.id === draft);
      assert.equal(draftRow.source_note_id, noteId);
      assert.equal(new Date(draftRow.source_note_created_at).toISOString(), '2026-10-03T02:30:00.000Z');
      assert.equal('text' in draftRow, false);
      const letters = await action(actor, 'list', { patientId, kind: 'referral_letter' });
      const saved = letters.items.find((item: { id: string }) => item.id === letterId);
      assert.equal(saved.source_note_id, noteId);
      assert.equal(new Date(saved.source_note_created_at).toISOString(), '2026-10-03T02:30:00.000Z');
      const body = JSON.stringify({ drafts: drafts.items, letters: letters.items });
      assert.equal(body.includes(complaint), false);
      assert.equal(body.includes(plan), false);
      assert.equal(body.includes('Private referral'), false);
      await assert.rejects(action(actor, 'save', {
        id: randomUUID(), patientId: otherPatientId, kind: 'referral_letter', title: 'Wrong chart', text: 'Body',
        fileName: 'bad.txt', recipient: 'X', sourceNoteId: noteId,
      }), { status: 404 });
    } finally {
      await action(actor, 'draft-discard', { id: draft, patientId, expectedVersion: 1, mutationId: randomUUID() });
      await db.withoutActor(async tx => {
        await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
        await tx.query('DELETE FROM public.patient_notes WHERE id=$1', [noteId]);
      });
    }
  });

  it('keeps a work-note draft when the range meets its absence or return day', async () => {
    const save = (id: string, form: Record<string, unknown>) => action(actor, 'draft-save', {
      id, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'work_note',
      title: 'Note for Synthetic', text: 'Private range wording.', fileName: 'note.txt', documentLanguage: 'en', recipient: '',
      fields: { form },
    });
    const excused = randomUUID();
    const off = randomUUID();
    const reversed = randomUUID();
    const base = { seenOn: '2026-08-01', excusedFrom: '2026-09-20', excusedTo: '2026-09-22', returnOn: '2026-09-23', details: 'Private range reason.', restrictions: 'No ladders.' };
    await save(excused, { ...base, excuse: true });
    await save(off, { ...base, excuse: false });
    await save(reversed, { ...base, excuse: true, excusedFrom: '2026-09-22', excusedTo: '2026-09-20', returnOn: '2026-09-21' });
    const ids = async (from: string, to: string) => (await action(actor, 'draft-list', { patientId, from, to })).items.map((item: { id: string }) => item.id);
    try {
      const middle = await ids('2026-09-21', '2026-09-21');
      assert.ok(middle.includes(excused));
      assert.ok(!middle.includes(off));
      assert.ok(!middle.includes(reversed));
      assert.ok(!middle.includes(draftId));
      const back = await ids('2026-09-23', '2026-09-23');
      assert.ok(back.includes(excused));
      assert.ok(!back.includes(off));
      const gap = await ids('2026-08-15', '2026-08-15');
      assert.ok(!gap.includes(excused));
      assert.ok(!gap.includes(off));
      const listed = await action(actor, 'draft-list', { patientId, from: '2026-09-21', to: '2026-09-21' });
      const body = JSON.stringify(listed.items);
      assert.equal(body.includes('Private range'), false);
      assert.equal(body.includes('No ladders'), false);
    } finally {
      for (const id of [excused, off, reversed]) {
        await action(actor, 'draft-discard', { id, patientId, expectedVersion: 1, mutationId: randomUUID() });
      }
    }
  });

  it('lists today’s open letter drafts without their text', async () => {
    const today = randomUUID();
    const stale = randomUUID();
    await action(actor, 'draft-save', {
      id: today, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'work_note',
      title: 'Note for Synthetic', text: 'Private today wording.', fileName: 'note.txt', documentLanguage: 'en', recipient: 'Northwind Logistics',
      fields: { form: { purpose: 'school', seenOn: '2026-09-20', details: 'Private today reason.' } },
    });
    await action(actor, 'draft-save', {
      id: stale, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'referral_letter',
      title: 'Old referral draft', text: 'Private stale wording.', fileName: 'letter.txt', documentLanguage: 'en', recipient: 'Dr. Synthetic',
      fields: { reason: 'Pain' },
    });
    await db.withoutActor(tx => tx.query(`UPDATE public.chart_letter_drafts SET updated_at = now() - interval '3 days' WHERE id = $1`, [stale]));
    try {
      const listed = await action(actor, 'draft-today', {});
      const row = listed.items.find((item: { id: string }) => item.id === today);
      assert.ok(row);
      assert.equal(row.patient_name, 'Draft, Synthetic');
      assert.equal(row.kind, 'work_note');
      assert.equal(row.recipient, 'Northwind Logistics');
      assert.equal(row.purpose, 'school');
      assert.equal(row.updated_today, true);
      assert.equal(row.from_signed_note, false);
      const older = listed.items.find((item: { id: string }) => item.id === stale);
      assert.ok(older);
      assert.equal(older.updated_today, false);
      assert.equal(older.from_signed_note, false);
      assert.equal(older.recipient, 'Dr. Synthetic');
      assert.equal(listed.more, false);
      const body = JSON.stringify(listed.items);
      assert.equal(body.includes('Private today'), false);
      assert.equal(body.includes('Private stale'), false);
      assert.ok(!('text' in row));
      assert.ok(!('fields' in row));
    } finally {
      await action(actor, 'draft-discard', { id: today, patientId, expectedVersion: 1, mutationId: randomUUID() });
      await action(actor, 'draft-discard', { id: stale, patientId, expectedVersion: 1, mutationId: randomUUID() });
    }
  });

  it('lists documents started from one note and not their text', async () => {
    const noteId = randomUUID();
    const otherNoteId = randomUUID();
    const complaint = 'Synthetic note complaint for the letter list';
    const assessment = 'Synthetic note assessment for the letter list';
    const draftText = 'Private draft body for the letter list';
    const letterText = 'Private saved body for the letter list';
    const reason = 'Private referral reason for the letter list';
    const formText = 'Private form body for the letter list';
    const linkedDraft = randomUUID();
    const blankDraft = randomUUID();
    const otherDraft = randomUUID();
    const letterId = randomUUID();
    const otherLetterId = randomUUID();
    const formId = randomUUID();
    await db.withoutActor(async tx => {
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, chief_complaint, notes, status, created_at)
         VALUES ($1,$2,$3,'Synthetic Draft',$4,$5,'approved',$6),
                ($7,$2,$3,'Synthetic Draft','Other note complaint','Other note assessment.','approved',$6)`,
        [noteId, physicianId, patientId, complaint, `Assessment:\n${assessment}`, '2026-10-03T02:30:00.000Z', otherNoteId],
      );
    });
    try {
      await action(actor, 'draft-save', {
        id: linkedDraft, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'referral_letter',
        title: 'Linked draft', text: draftText, fileName: 'letter.txt', documentLanguage: 'en', recipient: 'Dr. Synthetic',
        sourceNoteId: noteId, fields: { reason, specialty: 'Cardiology', urgency: 'routine' },
      });
      await action(actor, 'draft-save', {
        id: blankDraft, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'work_note',
        title: 'Blank draft', text: '   ', fileName: 'note.txt', documentLanguage: 'en', recipient: '',
        sourceNoteId: noteId,
      });
      await action(actor, 'draft-save', {
        id: otherDraft, patientId, expectedVersion: 0, mutationId: randomUUID(), kind: 'referral_letter',
        title: 'Other note draft', text: 'Private other draft', fileName: 'letter.txt', documentLanguage: 'en', recipient: '',
        sourceNoteId: otherNoteId,
      });
      await action(actor, 'save', {
        id: letterId, patientId, kind: 'referral_letter', title: 'Linked saved letter', text: letterText,
        fileName: 'linked.txt', recipient: 'Dr. Synthetic', sourceNoteId: noteId,
        fields: { reason, specialty: 'Cardiology', urgency: 'routine' },
      });
      const referral = await action(actor, 'start-referral', { patientId, letterId, idempotencyKey: randomUUID() });
      await action(actor, 'save', {
        id: otherLetterId, patientId, kind: 'work_note', title: 'Other note letter', text: 'Private other saved letter',
        fileName: 'other.txt', recipient: 'Northwind', sourceNoteId: otherNoteId,
        fields: { seenOn: '2026-10-02', purpose: 'work', details: 'Private other details' },
      });
      await action(actor, 'save', {
        id: formId, patientId, kind: 'completed_form', title: 'Form from note', text: formText,
        fileName: 'form.txt', recipient: '', sourceNoteId: noteId, fields: { formDraftId: randomUUID(), detail: 'Private form detail' },
      });
      const listed = await action(actor, 'draft-for-note', { patientId, noteId });
      assert.deepEqual(listed.drafts.map((item: { id: string }) => item.id), [linkedDraft]);
      assert.deepEqual(listed.saved.map((item: { id: string }) => item.id), [letterId]);
      assert.equal(listed.moreDrafts, false);
      assert.equal(listed.moreSaved, false);
      assert.equal(listed.drafts[0].recipient, 'Dr. Synthetic');
      assert.equal('text' in listed.drafts[0], false);
      assert.equal('fields' in listed.drafts[0], false);
      assert.equal(listed.saved[0].referral_id, referral.id);
      assert.equal(listed.saved[0].referral_sent_at, null);
      assert.equal('text' in listed.saved[0], false);
      assert.equal('fields' in listed.saved[0], false);
      const body = JSON.stringify(listed);
      for (const hidden of [complaint, assessment, draftText, letterText, reason, formText, 'Private other draft', 'Private other saved letter', 'Private other details', 'Private form detail', 'Other note complaint']) {
        assert.equal(body.includes(hidden), false, hidden);
      }
      const today = await action(actor, 'draft-today', {});
      const linked = today.items.find((item: { id: string }) => item.id === linkedDraft);
      const unlinked = today.items.find((item: { id: string }) => item.id === draftId);
      assert.equal(linked.from_signed_note, true);
      assert.equal(unlinked.from_signed_note, false);
      assert.equal(JSON.stringify(today).includes(draftText), false);
      assert.equal(JSON.stringify(today).includes(complaint), false);
      await assert.rejects(action(other, 'draft-for-note', { patientId, noteId }), { status: 404 });
      await assert.rejects(action(actor, 'draft-for-note', { patientId: otherPatientId, noteId }), { status: 404 });
      await assert.rejects(action(actor, 'draft-for-note', { patientId, noteId: 'not-a-note' }), { status: 400 });
    } finally {
      for (const id of [linkedDraft, blankDraft, otherDraft]) {
        await action(actor, 'draft-discard', { id, patientId, expectedVersion: 1, mutationId: randomUUID() });
      }
      await db.withoutActor(async tx => {
        await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
        await tx.query('DELETE FROM public.patient_notes WHERE id = ANY($1::uuid[])', [[noteId, otherNoteId]]);
      });
    }
  });

  it('discards a draft without deleting the saved letter', async () => {
    await action(actor, 'draft-discard', { id: draftId, patientId, expectedVersion: 1, mutationId: randomUUID() });
    const listed = await action(actor, 'draft-list', { patientId });
    assert.equal(listed.items.length, 0);
    const letters = await action(actor, 'list', { patientId });
    assert.ok(letters.items.some((item: { title: string }) => item.title === 'Referral'));
  });
});
