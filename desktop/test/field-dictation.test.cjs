const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {fieldTransfer,acceptable,shortcuts}=require('../field-dictation.cjs');
function fixture({available=true,collision=false}={}){
  const f={keys:new Map(),written:[],results:[],actor:'one',closed:0,requests:0};
  f.manager=fieldTransfer({
    keys:{register:(k,cb)=>{if(collision&&k===shortcuts[1])return false;f.keys.set(k,cb);return true;},unregister:k=>f.keys.delete(k)},
    available:()=>available,identity:()=>f.actor,
    launch:e=>{f.requests++;f.events=e;return {close:()=>f.closed++,write:t=>f.written.push(t)};},
    preview:p=>{f.overlay=p;},clear:()=>{f.overlay=null;},notify:(id,r)=>f.results.push([id,r]),
    timer:cb=>{f.expire=cb;return 1;},untimer:()=>{},
  });
  f.input={id:randomUUID(),patientId:randomUUID(),text:'Synthetic reviewed text.',reviewed:true};
  f.key=i=>f.keys.get(shortcuts[i])?.();
  f.select=()=>{f.key(0);f.events.ready('Windows Notepad');};
  return f;
}
test('only explicit physical confirmation after the entire preview is visible transfers the reviewed words once',()=>{
  const f=fixture();f.manager.arm(f.input);assert.equal(f.requests,0);f.key(1);f.select();f.key(1);
  f.manager.shown('other',true);f.key(1);assert.deepEqual(f.written,[]);
  f.manager.shown(f.overlay.token,true);f.key(1);f.key(1);assert.deepEqual(f.written,[f.input.text]);
  f.events.inserted();assert.deepEqual(f.results,[[f.input.id,'inserted']]);assert.equal(f.keys.size,0);assert.equal(f.overlay,null);
});
test('cropped preview, lost focus, timeout, account change and cancellation cannot redirect the transfer',()=>{
  for(const reason of ['cropped','focus','timeout','account','cancel']){
    const f=fixture();f.manager.arm(f.input);f.select();const token=f.overlay.token;
    if(reason==='cropped')f.manager.shown(token,false);
    else if(reason==='focus')f.events.lost();
    else if(reason==='timeout')f.expire();
    else if(reason==='account'){f.actor='other';f.manager.shown(token,true);}
    else f.key(2);
    f.manager.shown(token,true);f.key(1);assert.equal(f.keys.size,0);assert.equal(f.overlay,null);assert.deepEqual(f.written,[]);
  }
});
test('fails closed on unreviewed input, unsupported targets/configuration, long or misleading text and shortcut collisions',()=>{
  assert.ok(!acceptable('\u202Etext'));assert.ok(!acceptable('x'.repeat(601)));assert.ok(!acceptable('\n'.repeat(9)));
  for(const options of [{available:false},{collision:true}]){const f=fixture(options);assert.throws(()=>f.manager.arm(f.input));assert.equal(f.keys.size,0);}
  const f=fixture();assert.throws(()=>f.manager.arm({...f.input,reviewed:false}));f.manager.arm(f.input);f.key(0);
  f.events.lost();assert.deepEqual(f.written,[]);assert.equal(f.results[0][1],'cancelled');
});
