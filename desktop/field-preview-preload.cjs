const {ipcRenderer}=require('electron');
ipcRenderer.on('field:show',(_event,{token,text,label,keys})=>{
  document.getElementById('target').textContent='Confirm the empty field in '+label;
  document.getElementById('keys').textContent=keys;
  const words=document.getElementById('words');words.textContent=text;
  requestAnimationFrame(()=>ipcRenderer.send('field:visible',token,
    words.scrollHeight<=words.clientHeight && words.scrollWidth<=words.clientWidth &&
    document.documentElement.scrollHeight<=innerHeight));
});
