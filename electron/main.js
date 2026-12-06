const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

function resolveElectronPageSize(paperSize) {
  switch (paperSize) {
    case 'Half-A4':
      return { width: 210000, height: 95000 };
    case 'A5':
      return 'A5';
    case 'Letter':
      return 'Letter';
    case 'A4':
    default:
      return 'A4';
  }
}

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

  ipcMain.handle('get-printers', async () => {
    const printers = await win.webContents.getPrintersAsync();
    return printers.map((p) => ({
      name: p.name,
      displayName: p.displayName || p.name,
      isDefault: Boolean(p.isDefault)
    }));
  });

  ipcMain.handle('silent-print', (_event, options = {}) => new Promise((res) => {
    const opts = options || {};
    const printConfig = {
      silent: true,
      printBackground: true,
      pageSize: resolveElectronPageSize(opts.paperSize || 'A4')
    };
    if (opts.printerName && String(opts.printerName).trim()) {
      printConfig.deviceName = String(opts.printerName).trim();
    }
    win.webContents.print(printConfig, (ok) => res(ok));
  }));
}
app.whenReady().then(createWindow);
