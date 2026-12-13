const { app, BrowserWindow, ipcMain, Menu } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');

const LOCAL_INDEX_PATH = path.join(__dirname, '../dist/index.html');
const DEV_URL = 'http://localhost:5173';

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

async function createWindow() {
  const win = new BrowserWindow({
    width: 1366,
    height: 850,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      devTools: !app.isPackaged
    }
  });
  win.webContents.session.setPermissionCheckHandler((_, p) => p === 'serial');
  win.webContents.session.on('select-serial-port', (e, list, _, cb) => {
    e.preventDefault();
    cb(list?.[0]?.portId || '');
  });

  Menu.setApplicationMenu(null);
  win.removeMenu();

  const reloadApp = () => {
    if (app.isPackaged) {
      win.loadFile(LOCAL_INDEX_PATH);
    } else {
      win.webContents.reloadIgnoringCache();
    }
  };

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;

    const key = String(input.key || '').toLowerCase();
    const ctrlOrMeta = Boolean(input.control || input.meta);

    if (app.isPackaged) {
      const isDevToolsShortcut =
        key === 'f12' ||
        (ctrlOrMeta && input.shift && (key === 'i' || key === 'j' || key === 'c')) ||
        (ctrlOrMeta && key === 'u');

      if (isDevToolsShortcut) {
        event.preventDefault();
        return;
      }
    }

    if ((ctrlOrMeta && key === 'r') || key === 'f5') {
      event.preventDefault();
      reloadApp();
    }
  });

  if (app.isPackaged) {
    win.webContents.on('context-menu', (event) => {
      event.preventDefault();
    });
    win.loadFile(LOCAL_INDEX_PATH);
  } else {
    win.loadURL(DEV_URL);
  }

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
app.whenReady().then(async () => {
  await createWindow();
  if (app.isPackaged) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.checkForUpdatesAndNotify().catch(() => {});
  }
});
