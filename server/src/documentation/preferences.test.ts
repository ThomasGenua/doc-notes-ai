import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

describe('approved presentation preferences under real RLS', { skip: !process.env.DATABASE_ADMIN_URL }, () => {
  let db: typeof import('../db.js');
  let action: typeof import('./preferences.js').documentationAction;
  let prompt: typeof import('./preferences.js').documentationPreferencePrompt;
  const physician = randomUUID(), outsider = randomUUID(), patient = randomUUID();
  const notes = [randomUUID(), randomUUID(), randomUUID()];
  const actor = { userId: physician, email: 'doc-prefs-' + physician + '@example.test' };
  const other = { userId: outsider, email: 'doc-prefs-' + outsider + '@example.test' };
  before(async () => {
    db = await import('../db.js');
    ({ documentationAction: action, documentationPreferencePrompt: prompt } = await import('./preferences.js'));
    await db.withoutActor(async tx => {
      await tx.query('INSERT INTO public.users(id,email) VALUES ($1,$2),($3,$4)', [physician, actor.email, outsider, other.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES ($1,$2,'Synthetic','Preference')", [patient, physician]);
      for (let i = 0; i < notes.length; i++) await tx.query(
        `INSERT INTO public.patient_notes(id,physician_id,patient_id,patient_name,chief_complaint,notes,note_language,sections)
         VALUES ($1,$2,$3,'Synthetic Preference','Synthetic','Private chart text',$4,$5)`,
        [notes[i], physician, patient, i === 2 ? 'fr' : 'en', JSON.stringify([{ heading: i === 2 ? 'Different heading' : 'Plan' }])],
      );
    });
  });
  after(async () => {
    await db.withoutActor(async tx => {
      await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
      await tx.query('DELETE FROM public.physician_documentation_observations WHERE physician_id=$1', [physician]);
      await tx.query('DELETE FROM public.physician_documentation_preferences WHERE physician_id=$1', [physician]);
      await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1', [physician]);
      await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [physician]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[physician, outsider]]);
    });
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  it('deduplicates one encounter and requires two distinct notes before approval', async () => {
    for (let i = 0; i < 3; i++) {
      const result = await action(actor, 'observe', { noteId: notes[0], ruleIds: ['bullets'] });
      assert.equal(result.observations[0]?.count, 1);
    }
    await assert.rejects(action(actor, 'save', { noteId: notes[0], ruleId: 'bullets', enabled: true, expectedVersion: 0, mutationId: randomUUID() }), { status: 400 });
    const result = await action(actor, 'observe', { noteId: notes[1], ruleIds: ['bullets'] });
    assert.equal(result.observations[0]?.count, 2);
  });
  it('applies only approved enabled preferences in the same structure and language', async () => {
    const body = { noteId: notes[0], ruleId: 'bullets', enabled: true, expectedVersion: 0, mutationId: randomUUID() };
    const saved = await action(actor, 'save', body);
    assert.equal(saved.preferences[0]?.version, 1);
    assert.deepEqual(await action(actor, 'save', body), saved, 'ambiguous retry must not create another version');
    assert.match(await prompt(actor, { sections: [{ heading: 'Plan' }], noteLanguage: 'en' }), /bullet points/);
    assert.equal(await prompt(actor, { sections: [{ heading: 'Plan' }], noteLanguage: 'fr' }), '');
    assert.equal(await prompt(actor, { sections: [{ heading: 'Assessment' }], noteLanguage: 'en' }), '');
    assert.equal(await prompt(other, { sections: [{ heading: 'Plan' }], noteLanguage: 'en' }), '');
    await assert.rejects(action(actor, 'save', { ...body, expectedVersion: 0, mutationId: randomUUID(), enabled: false }), { status: 409 });
    const disabled = await action(actor, 'save', { ...body, preferenceId: saved.preferences[0]?.id, expectedVersion: 1, mutationId: randomUUID(), enabled: false });
    assert.equal(await prompt(actor, { sections: [{ heading: 'Plan' }], noteLanguage: 'en' }), '');
    const undone = await action(actor, 'undo', { noteId: notes[0], ruleId: 'bullets', preferenceId: disabled.preferences[0]?.id, expectedVersion: disabled.preferences[0]?.version, mutationId: randomUUID() });
    assert.equal(undone.preferences[0]?.enabled, true);
    const deletion = { noteId: notes[0], ruleId: 'bullets', preferenceId: undone.preferences[0]?.id, expectedVersion: undone.preferences[0]?.version, mutationId: randomUUID() };
    assert.deepEqual((await action(actor, 'delete', deletion)).preferences, []);
    assert.deepEqual((await action(actor, 'delete', deletion)).preferences, []);
    assert.deepEqual((await action(actor, 'list', { noteId: notes[0] })).observations, []);
  });
  it('refuses another physician, clinical payloads and arbitrary preference rules', async () => {
    await assert.rejects(action(other, 'list', { noteId: notes[0] }), { status: 404 });
    await assert.rejects(action(actor, 'observe', { noteId: notes[0], ruleIds: ['Patient name is Jane'] }), { status: 400 });
    await assert.rejects(action(actor, 'observe', { noteId: notes[0], ruleIds: ['bullets'], noteText: 'Clinical fact' }), { status: 400 });
    await assert.rejects(action(actor, 'observe', { noteId: notes[2], ruleIds: ['expand-vitals'] }), { status: 400 });
    await action(actor, 'observe', { noteId: notes[0], ruleIds: ['prose'] });
    assert.equal((await db.withActor(other, tx => tx.query('SELECT * FROM public.physician_documentation_observations WHERE physician_id=$1', [physician]))).rowCount, 0);
    const stored = (await db.withActor(actor, tx => tx.query('SELECT * FROM public.physician_documentation_observations WHERE physician_id=$1', [physician]))).rows;
    assert.ok(!JSON.stringify(stored).includes('Private chart text'));
    assert.ok(!JSON.stringify(stored).includes(notes[0]!));
    await assert.rejects(db.withActor(other, tx => tx.query(
      `INSERT INTO public.physician_documentation_observations(physician_id,scope_key,language,rule_id,encounter_key)
       VALUES ($1,$2,'en','bullets',$3)`, [physician, 'a'.repeat(64), 'b'.repeat(64)],
    )));
  });
  it('applies heading and spacing corrections only after approval and restores a disabled rule on undo',async()=>{
    for(const ruleId of ['uppercase-headings','space-sections']){
      for(const noteId of notes.slice(0,2))await action(actor,'observe',{noteId,ruleIds:[ruleId]});
      const context={sections:[{heading:'Plan'}],noteLanguage:'en'};
      const message=ruleId==='space-sections'?'blank line':'uppercase';
      assert.ok(!(await prompt(actor,context)).includes(message));
      const save=await action(actor,'save',{noteId:notes[0],ruleId,enabled:true,expectedVersion:0,mutationId:randomUUID()});
      const current=save.preferences.find(x=>x.rule_id===ruleId)!;
      assert.ok((await prompt(actor,context)).includes(message));
      const disabled=await action(actor,'save',{noteId:notes[0],ruleId,enabled:false,expectedVersion:current.version,preferenceId:current.id,mutationId:randomUUID()});
      const updated=disabled.preferences.find(x=>x.rule_id===ruleId)!;
      assert.ok(!(await prompt(actor,context)).includes(message));
      await action(actor,'undo',{noteId:notes[0],ruleId,expectedVersion:updated.version,preferenceId:updated.id,mutationId:randomUUID()});
      assert.ok((await prompt(actor,context)).includes(message));
    }
  });
  it('rejects a stale delete after a rule is recreated and conflicting active formats', async () => {
    for (const noteId of notes.slice(0, 2)) await action(actor, 'observe', { noteId, ruleIds: ['bullets'] });
    const create = { noteId: notes[0], ruleId: 'bullets', enabled: true, expectedVersion: 0, mutationId: randomUUID() };
    const first = (await action(actor, 'save', create)).preferences.find(row => row.rule_id === 'bullets')!;
    const remove = { noteId: notes[0], ruleId: 'bullets', preferenceId: first.id, expectedVersion: first.version, mutationId: randomUUID() };
    await action(actor, 'delete', remove);
    for (const noteId of notes.slice(0, 2)) await action(actor, 'observe', { noteId, ruleIds: ['bullets'] });
    const second = (await action(actor, 'save', { ...create, mutationId: randomUUID() })).preferences.find(row => row.rule_id === 'bullets')!;
    assert.equal(first.version, second.version);
    assert.notEqual(first.id, second.id);
    await assert.rejects(action(actor, 'delete', remove), { status: 409 });
    for (const noteId of notes.slice(0, 2)) await action(actor, 'observe', { noteId, ruleIds: ['prose'] });
    await assert.rejects(action(actor, 'save', { ...create, ruleId: 'prose', mutationId: randomUUID() }), { status: 409 });
    const dismissed = await action(actor, 'delete', { noteId: notes[0], ruleId: 'prose', expectedVersion: 0, mutationId: randomUUID() });
    assert.ok(!dismissed.observations.some(row => row.rule_id === 'prose'));
  });
});
