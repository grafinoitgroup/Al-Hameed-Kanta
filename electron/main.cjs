const { app, BrowserWindow, ipcMain, Menu } = require('electron');
const { autoUpdater } = require('electron-updater');
const http = require('http');
const fs = require('fs');
const path = require('path');

const LOCAL_SERVER_PORT = 41735;
const LOCAL_SERVER_URL = `http://localhost:${LOCAL_SERVER_PORT}`;
const DIST_DIR = path.join(__dirname, '../dist');
const DEV_URL = 'http://localhost:5173';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8'
};

let staticServer = null;

function startLocalStaticServer() {
  if (staticServer) {
    return Promise.resolve(LOCAL_SERVER_URL);
  }

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', LOCAL_SERVER_URL);
        let relPath = decodeURIComponent(reqUrl.pathname || '/');
        if (relPath === '/') {
          relPath = '/index.html';
        }

        const safeRel = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
        let filePath = path.join(DIST_DIR, safeRel);

        if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(DIST_DIR, 'index.html');
        }

        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';

        fs.readFile(filePath, (err, data) => {
          if (err) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not Found');
            return;
          }
          res.writeHead(200, {
            'Content-Type': contentType,
            'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000'
          });
          res.end(data);
        });
      } catch {
        const indexPath = path.join(DIST_DIR, 'index.html');
        fs.readFile(indexPath, (err, data) => {
          if (err) {
            res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Internal Server Error');
            return;
          }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(data);
        });
      }
    });

    server.once('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        resolve(LOCAL_SERVER_URL);
      } else {
        reject(err);
      }
    });

    server.listen(LOCAL_SERVER_PORT, '127.0.0.1', () => {
      staticServer = server;
      resolve(LOCAL_SERVER_URL);
    });
  });
}

function resolveElectronPageSize(paperSize, widthMm, heightMm) {
  if (paperSize === 'Custom' && Number(widthMm) > 0 && Number(heightMm) > 0) {
    return {
      width: Math.round(Number(widthMm) * 1000),
      height: Math.round(Number(heightMm) * 1000)
    };
  }
  switch (paperSize) {
    case 'Half-A4':
      return { width: 210000, height: 148000 };
    case 'Thermal80mm':
      return { width: 80000, height: 148000 };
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
  if (app.isPackaged) {
    await startLocalStaticServer();
  }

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
      win.loadURL(LOCAL_SERVER_URL);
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
    await win.loadURL(LOCAL_SERVER_URL);
  } else {
    await win.loadURL(DEV_URL);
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
      landscape: Boolean(opts.landscape),
      margins: { marginType: 'none' },
      pageSize: resolveElectronPageSize(opts.paperSize || 'A4', opts.receiptWidthMm, opts.receiptHeightMm)
    };
    const resolvedDevice = opts.deviceName || opts.printerName;
    if (resolvedDevice && String(resolvedDevice).trim()) {
      printConfig.deviceName = String(resolvedDevice).trim();
    }
    win.webContents.print(printConfig, (ok) => res(ok));
  }));
}

app.on('will-quit', () => {
  if (staticServer) {
    try {
      staticServer.close();
    } catch {
      // ignore
    }
    staticServer = null;
  }
});

app.whenReady().then(async () => {
  await createWindow();
  if (app.isPackaged) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.checkForUpdatesAndNotify().catch(() => {});
  }
});
