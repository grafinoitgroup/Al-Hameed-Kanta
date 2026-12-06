const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 850,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true
    }
  });
  win.webContents.session.setPermissionCheckHandler((_, p) => p === 'serial');
  win.webContents.session.on('select-serial-port', (e, list, _, cb) => {
    e.preventDefault();
    cb(list?.[0]?.portId || '');
  });
  app.isPackaged ? win.loadFile(path.join(__dirname, '../dist/index.html')) : win.loadURL('http://localhost:5173');
  ipcMain.handle('silent-print', () => new Promise(res => win.webContents.print({ silent: true, printBackground: true }, (ok) => res(ok))));
}
app.whenReady().then(createWindow);
