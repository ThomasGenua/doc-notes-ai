import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workspacePayload as schema } from './validation.js';
import { validSpeakerTransition as allowed } from './speaker-transition.js';

const source = schema.parse({
  transcript:'I saw it.',note:'Patient reported this. Independently edited plan.',aiDraft:'First AI draft.',
  turns:[{speaker:'patient',text:'I saw it.'}],preferences:{templateId:null,encounterLanguage:null,noteLanguage:null},
  sections:[{heading:'Plan'}],templateName:null,isDraft:false,lockedSections:['Plan'],includedRecordingIds:[],review:null,
});
const fork = schema.parse({...source,speakerFork:{edited:'Caregiver reported this. Independently edited plan.',
  changes:[{index:0,speaker:'other',participant:'Caregiver'}]}});
const committed = schema.parse({...fork,speakerFork:null,note:fork.speakerFork!.edited,lockedSections:[],
  turns:[{speaker:'other',participant:'Caregiver',text:'I saw it.'}],
  previousSpeakerDrafts:[{note:source.note,changes:[{index:0,speaker:'patient'}]}]});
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
