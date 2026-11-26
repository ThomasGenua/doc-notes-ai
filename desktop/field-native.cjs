const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
// A fixed executable receives one value on stdin, never argv, shell, disk or
// clipboard. Its only output is a small fixed status vocabulary.
module.exports=function nativeTarget(executable,platform,events){
  const child=spawn(executable,[],{windowsHide:true,stdio:['pipe','pipe','ignore'],shell:false});
  const lines=createInterface({input:child.stdout});let closed=false,ready=false;
  const close=()=>{if(closed)return;closed=true;lines.close();child.stdin.destroy();child.kill();};
  const lost=()=>{if(!closed){close();events.lost();}};
  child.on('error',lost);child.once('close',lost);child.stdin.on('error',lost);
  lines.on('line',line=>{
    if(closed)return;
    if(!ready&&line==='READY'){ready=true;events.ready(platform==='win32'?'Windows Notepad':'macOS TextEdit',platform==='win32'?'notepad':'textedit');}
    else if(ready&&line==='INSERTED'){close();events.inserted();}
    else lost();
  });
  return {close,write(text){if(!ready||closed)throw new Error('Field lost');child.stdin.end(Buffer.from(text,'utf8').toString('base64')+'\n');}};
};
