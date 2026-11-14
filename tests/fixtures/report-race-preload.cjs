const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('auditBackend', {
  saveExpense: value => ipcRenderer.invoke('audit:save-expense', value),
  cashPreview: value => ipcRenderer.invoke('audit:cash-preview', value),
  closeCash: value => ipcRenderer.invoke('audit:close-cash', value),
});
