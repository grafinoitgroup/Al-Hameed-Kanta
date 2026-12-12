const { app, BrowserWindow, ipcMain, Menu } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');

const PROD_URL = 'https://alhameedkanta.pages.dev/';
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
      contextIsolation: true
    }
  });
  win.webContents.session.setPermissionCheckHandler((_, p) => p === 'serial');
  win.webContents.session.on('select-serial-port', (e, list, _, cb) => {
    e.preventDefault();
    cb(list?.[0]?.portId || '');
  });

  let fallbackLoaded = false;

  const refreshLatestDeployment = () => {
    fallbackLoaded = false;
    if (app.isPackaged) {
      const currentUrl = win.webContents.getURL();
      if (!currentUrl.startsWith(PROD_URL)) {
        win.loadURL(PROD_URL);
      } else {
        win.webContents.reloadIgnoringCache();
      }
    } else {
      win.webContents.reloadIgnoringCache();
    }
  };

  win.webContents.on('did-fail-load', (_event, errorCode, _errorDescription, validatedURL, isMainFrame) => {
    if (errorCode === -3) {
      return;
    }
    if (
      app.isPackaged &&
      isMainFrame !== false &&
      !fallbackLoaded &&
      (!validatedURL || validatedURL.startsWith('https://'))
    ) {
      fallbackLoaded = true;
      win.loadFile(path.join(__dirname, '../dist/index.html'));
    }
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (
      input.type === 'keyDown' &&
      (((input.control || input.meta) && input.key.toLowerCase() === 'r') || input.key === 'F5')
    ) {
      event.preventDefault();
      refreshLatestDeployment();
    }
  });

  const appMenu = Menu.buildFromTemplate([
    {
      label: 'App',
      submenu: [
        {
          label: 'Check for Updates / Reload',
          accelerator: 'CommandOrControl+R',
          click: () => refreshLatestDeployment()
        },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'toggleDevTools' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' }
      ]
    }
  ]);
  Menu.setApplicationMenu(appMenu);

  if (app.isPackaged) {
    await win.webContents.session.clearCache().catch(() => {});
    win.loadURL(PROD_URL);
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
