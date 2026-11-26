// One explicit, short-lived transfer. The renderer cannot select a process,
// simulate confirmation, read an external field or supply a command to run.
const {randomUUID}=require('node:crypto');
const {UUID}=require('./policy.cjs');
const shortcuts=['CommandOrControl+Shift+F8','CommandOrControl+Shift+F9','CommandOrControl+Shift+F10'];
function acceptable(text){
  return typeof text==='string' && text.trim().length>0 && text.length<=600 &&
    text.split('\n').length<=8 && !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text);
}
function fieldTransfer({keys,available,identity,launch,preview,clear,notify,timer=setTimeout,untimer=clearTimeout}){
  let live=null;
  function finish(reason){
    const s=live;if(!s)return;live=null;untimer(s.timer);
    for(const key of s.keys)keys.unregister(key);
    s.helper?.close();s.text='';clear();notify(s.id,s.phase==='writing'&&reason!=='inserted'?'unconfirmed':reason);
  }
  function same(s){try{return live===s&&identity()===s.account;}catch{return false;}}
  function arm(input){
    if(live||!available()||!UUID.test(input?.patientId)||!UUID.test(input?.id)||!acceptable(input?.text)||input?.reviewed!==true)
      throw new Error('Review a short field dictation before arming it.');
    const s={id:input.id,text:input.text,account:identity(),phase:'armed',keys:[],helper:null,previewToken:randomUUID()};
    live=s;
    function capture(){
      if(!same(s)){finish('cancelled');return;}if(s.phase!=='armed')return;
      s.phase='selecting';
      try{s.helper=launch({
        ready:label=>{if(!same(s)||s.phase!=='selecting')return;
          s.phase='showing';
          try{preview({token:s.previewToken,text:s.text,label});}catch{finish('unavailable');}},
        lost:()=>{if(live===s)finish(s.phase==='writing'?'unconfirmed':'cancelled');},
        inserted:()=>{if(same(s)&&s.phase==='writing')finish('inserted');},
      });}catch{finish('unavailable');}
    }
    function confirm(){
      if(!same(s)){finish('cancelled');return;}
      if(s.phase!=='reviewed')return;
      s.phase='writing';try{s.helper.write(s.text);}catch{finish('unconfirmed');}
    }
    try{
      for(const [i,handler] of [capture,confirm,()=>finish('cancelled')].entries()){
        if(!keys.register(shortcuts[i],handler))throw new Error('Field shortcuts unavailable');
        s.keys.push(shortcuts[i]);
      }
      s.timer=timer(()=>finish(s.phase==='writing'?'unconfirmed':'expired'),45000);
    }catch(e){finish('unavailable');throw e;}
    return true;
  }
  return {arm,cancel:id=>{if(live&&(!id||id===live.id))finish('cancelled');},
    shown:(token,fits)=>{const s=live;if(!s||s.phase!=='showing'||s.previewToken!==token)return;
      if(!same(s)||!fits){finish('cancelled');return;}s.phase='reviewed';}};
}
module.exports={fieldTransfer,acceptable,shortcuts};
