const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('electronAPI', {
  silentPrint: () => ipcRenderer.invoke('silent-print')
});
