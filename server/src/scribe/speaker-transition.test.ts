import { test, before } from 'node:test';
import assert from 'node:assert/strict';

/**
 * This test is pure — it only needs workspacePayload and validSpeakerTransition.
 * But workspacePayload reaches db.ts through the intake schema, and db.ts
 * validates the environment at import, so a plain static import fails in the
 * API server job, which runs with no DATABASE_URL or JWT_SIGNING_KEY. The
 * modules are pulled in dynamically after dummy values are set instead, the
 * same way validation.test.ts and middleware.test.ts handle it. Nothing here
 * connects to a database or uses a real key.
 */
let schema: typeof import('./validation.js').workspacePayload;
let allowed: typeof import('./speaker-transition.js').validSpeakerTransition;
let source: ReturnType<typeof schema.parse>;
let fork: ReturnType<typeof schema.parse>;
let committed: ReturnType<typeof schema.parse>;

before(async () => {
  process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
  process.env.JWT_SIGNING_KEY ??= 'test-jwt-signing-key-not-a-secret-32ch';
  ({ workspacePayload: schema } = await import('./validation.js'));
  ({ validSpeakerTransition: allowed } = await import('./speaker-transition.js'));

  source = schema.parse({
    transcript:'I saw it.',note:'Patient reported this. Independently edited plan.',aiDraft:'First AI draft.',
    turns:[{speaker:'patient',text:'I saw it.'}],preferences:{templateId:null,encounterLanguage:null,noteLanguage:null},
    sections:[{heading:'Plan'}],templateName:null,isDraft:false,lockedSections:['Plan'],includedRecordingIds:[],review:null,
  });
  fork = schema.parse({...source,speakerFork:{edited:'Caregiver reported this. Independently edited plan.',
    changes:[{index:0,speaker:'other',participant:'Caregiver'}]}});
  committed = schema.parse({...fork,speakerFork:null,note:fork.speakerFork!.edited,lockedSections:[],
    turns:[{speaker:'other',participant:'Caregiver',text:'I saw it.'}],
    previousSpeakerDrafts:[{note:source.note,changes:[{index:0,speaker:'patient'}]}]});
});
test('cancelling retains the original; applying is atomic and archives its exact wording and speaker',()=>{
  assert.ok(allowed(fork,{...source,speakerFork:null}));
  assert.ok(allowed(fork,committed));
  assert.equal(allowed(fork,source),false);
  for(const next of [{...committed,note:'Unreviewed replacement'}, {...committed,lockedSections:['Plan']},
    {...committed,turns:source.turns},{...committed,turns:[{...committed.turns[0]!,text:'Different speech'}]},
    {...committed,previousSpeakerDrafts:[{note:'Missing manual edits',changes:[]}]},
    {...committed,previousSpeakerDrafts:[{note:source.note,changes:[{index:0,speaker:'clinician' as const}]}]}]) {
    assert.equal(allowed(fork,next),false);
  }
});
test('subsequent compatible saves can edit the current note but cannot erase or rewrite retained history',()=>{
  assert.ok(allowed(committed,{...committed,note:'Next doctor edit.'}));
  assert.equal(allowed(committed,{...committed,previousSpeakerDrafts:undefined}),false);
  assert.equal(allowed(committed,{...committed,previousSpeakerDrafts:[{note:'Changed',changes:[]}]}),false);
  assert.equal(allowed(source,committed),false);
});
