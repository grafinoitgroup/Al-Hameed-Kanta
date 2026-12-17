const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('electronAPI', {
  silentPrint: (options = {}) =>
    ipcRenderer.invoke('silent-print', {
      ...(options || {}),
      deviceName: (options && (options.deviceName || options.printerName)) || '',
      landscape: Boolean(options && options.landscape),
    }),
  getPrinters: () => ipcRenderer.invoke('get-printers')
});
