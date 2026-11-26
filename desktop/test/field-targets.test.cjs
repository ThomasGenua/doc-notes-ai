const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {classifyTarget,targetById,targetForLabel,fieldDictationAvailable}=require('../field-targets.cjs');
const {validateConfig,validateFieldDictation}=require('../policy.cjs');
const {fieldTransfer,shortcuts}=require('../field-dictation.cjs');

const off={devFlag:false,config:{enabled:false,targets:{pssuite:false,accuro:false}}};
const on={devFlag:true,config:{enabled:true,targets:{pssuite:true,accuro:true}}};
function classify(processName,policy=off,{platform='win32',focusedIsTextInput=true,windowTitle='Synthetic window'}={}){
  return classifyTarget({platform,processName,windowTitle,focusedIsTextInput},policy);
}

test('verified Notepad and TextEdit are allowed; an unknown process is refused with a reason',()=>{
  assert.deepEqual(classify('notepad.exe'),{target:'notepad',allowed:true,reason:'allowed'});
  assert.deepEqual(classify('com.apple.TextEdit',off,{platform:'darwin'}),{target:'textedit',allowed:true,reason:'allowed'});
  assert.deepEqual(classify('chrome.exe'),{target:null,allowed:false,reason:'unknown-target'});
  // A verified name on the wrong platform is still an unknown target.
  assert.deepEqual(classify('notepad.exe',off,{platform:'darwin'}),{target:null,allowed:false,reason:'unknown-target'});
});

test('every target needs a focused empty text input and a window title',()=>{
  assert.deepEqual(classify('notepad.exe',off,{focusedIsTextInput:false}),{target:'notepad',allowed:false,reason:'no-text-input'});
  assert.deepEqual(classify('pssuite.exe',on,{focusedIsTextInput:false}),{target:'pssuite',allowed:false,reason:'no-text-input'});
  assert.deepEqual(classify('notepad.exe',off,{windowTitle:'  '}),{target:'notepad',allowed:false,reason:'no-window-title'});
});

test('unverified PS Suite and Accuro stay refused while the development flag is off',()=>{
  const flagOnConfigOnButDevOff={devFlag:false,config:{enabled:true,targets:{pssuite:true,accuro:true}}};
  assert.deepEqual(classify('pssuite.exe',flagOnConfigOnButDevOff),{target:'pssuite',allowed:false,reason:'not-enabled'});
  assert.deepEqual(classify('accuro.exe',flagOnConfigOnButDevOff),{target:'accuro',allowed:false,reason:'not-enabled'});
  // Flag on but the exact target not enabled.
  assert.equal(classify('pssuite.exe',{devFlag:true,config:{enabled:true,targets:{pssuite:false,accuro:true}}}).allowed,false);
  // Flag on and target on, but the feature master switch is off.
  assert.equal(classify('pssuite.exe',{devFlag:true,config:{enabled:false,targets:{pssuite:true,accuro:true}}}).allowed,false);
});

test('an unverified target is allowed only with the flag and explicit config',()=>{
  assert.deepEqual(classify('pssuite.exe',on),{target:'pssuite',allowed:true,reason:'allowed'});
  assert.deepEqual(classify('accuro.exe',on),{target:'accuro',allowed:true,reason:'allowed'});
  // Enabling one EMR target does not enable the other.
  const onlyPssuite={devFlag:true,config:{enabled:true,targets:{pssuite:true,accuro:false}}};
  assert.equal(classify('pssuite.exe',onlyPssuite).allowed,true);
  assert.equal(classify('accuro.exe',onlyPssuite).allowed,false);
});

test('EMR targets are declared unverified placeholders; verified targets are not',()=>{
  for(const id of ['pssuite','accuro'])assert.equal(targetById(id).verified,false,id+' must stay unverified until observed on a real install');
  assert.equal(targetById('notepad').verified,true);
  assert.equal(targetById('textedit').verified,true);
  assert.equal(targetForLabel('Windows Notepad'),'notepad');
  assert.equal(targetForLabel('macOS TextEdit'),'textedit');
  assert.equal(targetForLabel('Synthetic Other App'),null);
});

test('a refusal returns no typing instruction and the manager never previews or writes',()=>{
  const refused=classify('pssuite.exe',off);
  assert.deepEqual(Object.keys(refused).sort(),['allowed','reason','target']);
  assert.equal('write' in refused,false);assert.equal('text' in refused,false);

  const f={keys:new Map(),written:[],results:[],closed:0};
  f.manager=fieldTransfer({
    keys:{register:(k,cb)=>{f.keys.set(k,cb);return true;},unregister:k=>f.keys.delete(k)},
    available:()=>true,identity:()=>'synthetic-account',
    allowTarget:value=>classifyTarget({platform:'win32',processName:value==='notepad'?'notepad.exe':'pssuite.exe',
      windowTitle:'Synthetic window',focusedIsTextInput:true},off).allowed,
    launch:e=>{f.events=e;return {close:()=>f.closed++,write:t=>f.written.push(t)};},
    preview:p=>{f.overlay=p;},clear:()=>{f.overlay=null;},notify:(id,r)=>f.results.push([id,r]),
    timer:()=>1,untimer:()=>{},
  });
  const input={id:randomUUID(),patientId:randomUUID(),text:'Synthetic reviewed words.',reviewed:true};
  f.manager.arm(input);f.keys.get(shortcuts[0])();
  f.events.ready('Windows Notepad','pssuite');
  assert.deepEqual(f.written,[]);
  assert.equal(f.overlay,null);
  assert.deepEqual(f.results,[[input.id,'target-refused']]);
  assert.equal(f.keys.size,0);
  assert.equal(f.closed,1);
});

test('the verified Notepad path still previews once and writes exactly once',()=>{
  const f={keys:new Map(),written:[],results:[]};
  f.manager=fieldTransfer({
    keys:{register:(k,cb)=>{f.keys.set(k,cb);return true;},unregister:k=>f.keys.delete(k)},
    available:()=>true,identity:()=>'synthetic-account',allowTarget:value=>value==='notepad',
    launch:e=>{f.events=e;return {close:()=>{},write:t=>f.written.push(t)};},
    preview:p=>{f.overlay=p;},clear:()=>{f.overlay=null;},notify:(id,r)=>f.results.push([id,r]),
    timer:()=>1,untimer:()=>{},
  });
  const input={id:randomUUID(),patientId:randomUUID(),text:'Synthetic reviewed words.',reviewed:true};
  f.manager.arm(input);f.keys.get(shortcuts[0])();f.events.ready('Windows Notepad','notepad');
  assert.ok(f.overlay.token);
  f.manager.shown(f.overlay.token,true);f.keys.get(shortcuts[1])();
  assert.deepEqual(f.written,[input.text]);
  f.events.inserted();
  assert.deepEqual(f.results,[[input.id,'inserted']]);
});

test('invalid field-dictation config disables dictation instead of throwing',()=>{
  for(const bad of [null,[],{enabled:'yes',targets:{pssuite:true,accuro:false}},
    {enabled:true,targets:{pssuite:'yes',accuro:false}},{enabled:true,targets:{pssuite:true}}]){
    const cfg=validateFieldDictation(bad);
    assert.equal(cfg.valid,false);
    assert.deepEqual(cfg.targets,{pssuite:false,accuro:false});
    assert.equal(fieldDictationAvailable({development:true,fieldDictation:cfg,devFlag:true,helperExists:true}),false);
  }
  assert.doesNotThrow(()=>validateConfig({development:true,appUrl:'http://localhost:17683/app',
    apiUrl:'http://localhost:8080',fieldDictation:{enabled:'yes'}}));
  const missing=validateFieldDictation(undefined);
  assert.equal(missing.valid,true);
  assert.equal(fieldDictationAvailable({development:true,fieldDictation:missing,devFlag:true,helperExists:true}),true);
  assert.equal(fieldDictationAvailable({development:true,fieldDictation:missing,devFlag:false,helperExists:true}),false);
});
