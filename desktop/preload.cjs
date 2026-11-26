const { contextBridge, ipcRenderer } = require('electron');
const invoke = (name, ...args) => ipcRenderer.invoke('gptdoc:' + name, ...args);
contextBridge.exposeInMainWorld('gptdocDesktop', Object.freeze({
  version: 1,
  capabilities: () => invoke('capabilities'),
  bindSession: token => invoke('bind-session', token),
  lock: () => invoke('lock'),
  openCall: url => invoke('open-call', url),
  armField: input => invoke('field-arm',input),
  cancelField: id => invoke('field-cancel',id),
  onFieldResult: callback=>{
    const listener=(_event,result)=>callback(result);
    ipcRenderer.on('gptdoc:field-result',listener);
    return ()=>ipcRenderer.removeListener('gptdoc:field-result',listener);
  },
  putRecovery: input => invoke('recovery-put', input),
  listRecovery: () => invoke('recovery-list'),
  readRecovery: id => invoke('recovery-read', id),
  removeRecovery: id => invoke('recovery-remove', id),
  recordingState: active => invoke('recording-state', active),
  onShortcut: callback => {
    const listener = () => callback();
    ipcRenderer.on('gptdoc:open-dictation', listener);
    return () => ipcRenderer.removeListener('gptdoc:open-dictation', listener);
  },
  onLock: callback => {
    const listener = () => callback();
    ipcRenderer.on('gptdoc:locked', listener);
    return () => ipcRenderer.removeListener('gptdoc:locked', listener);
  },
  onRecoveryError: callback => {
    const listener = () => callback();
    ipcRenderer.on('gptdoc:recovery-error', listener);
    return () => ipcRenderer.removeListener('gptdoc:recovery-error', listener);
  },
}));
