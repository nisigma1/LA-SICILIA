const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('auditBackend', {
 state: id => ipcRenderer.invoke('audit:receipt-state',id),
 copy: (input,mode) => ipcRenderer.invoke('audit:receipt-copy',input,mode),
 retry: (id,mode) => ipcRenderer.invoke('audit:receipt-retry',id,mode),
 settings: () => ipcRenderer.invoke('audit:settings'),
 saveName: (input,mode) => ipcRenderer.invoke('audit:save-name',input,mode),
});
