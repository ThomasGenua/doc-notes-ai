const path=require('node:path'),fs=require('node:fs'),{spawnSync}=require('node:child_process');
const out=path.join(__dirname,'native-bin');fs.mkdirSync(out,{recursive:true});
let tool,args;
if(process.platform==='win32'){
  const dir=path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319');
  tool=path.join(dir,'csc.exe');
  args=['/nologo','/target:exe','/platform:x64','/optimize+','/out:'+path.join(out,'gptdoc-field.exe'),
    ...['UIAutomationClient','UIAutomationTypes','WindowsBase'].map(f=>'/reference:'+path.join(dir,'WPF',f+'.dll')),path.join(__dirname,'native','field-win.cs')];
}else if(process.platform==='darwin'){
  tool='/usr/bin/xcrun';args=['swiftc',path.join(__dirname,'native','field-mac.swift'),'-framework','Cocoa','-framework','ApplicationServices','-o',path.join(out,'gptdoc-field')];
}else throw new Error('Compile on the intended Windows or macOS host.');
const r=spawnSync(tool,args,{stdio:'inherit',shell:false});if(r.error)throw r.error;process.exitCode=r.status??1;
