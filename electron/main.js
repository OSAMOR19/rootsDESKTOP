'use strict';

const { app, BrowserWindow, shell, ipcMain, nativeTheme, dialog, protocol } = require('electron');
const path = require('path');
const { startNextServer } = require('./server');
const { setupTray } = require('./tray');
const { setupUpdater } = require('./updater');

// ─── Constants ────────────────────────────────────────────────────────────────
const IS_DEV = process.env.NODE_ENV !== 'production';
const PRELOAD_PATH = path.join(__dirname, 'preload.js');

// Resolve the Roots icon path (works in dev and packaged)
function getIconPath() {
  const base = app.isPackaged
    ? process.resourcesPath
    : path.join(__dirname, '..');
  return path.join(base, 'public', 'icons', 'icon.png');
}

// ─── State ────────────────────────────────────────────────────────────────────
let mainWindow = null;
let serverUrl = null;

// ─── Protocol Registration (must happen before app is ready) ─────────────────
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'roots',
    privileges: { secure: true, standard: true, supportFetchAPI: true },
  },
]);

// ─── Window factory ───────────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0f0f0f',
    icon: getIconPath(),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,           // needed so preload can require electron apis
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
    show: false,               // reveal only after content loaded (avoids flash)
  });

  // Reveal gracefully once content renders
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (IS_DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  // Safety fallback — always show the window after 10 s even if
  // ready-to-show never fires (e.g. server crash / missing assets).
  const showTimeout = setTimeout(() => {
    if (mainWindow && !mainWindow.isVisible()) {
      console.warn('[Roots] ready-to-show timed out — forcing window visible');
      mainWindow.show();
      if (IS_DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
  }, 10_000);
  mainWindow.once('ready-to-show', () => clearTimeout(showTimeout));

  // Log page-load failures so they're diagnosable in the terminal
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[Roots] Page failed to load: ${code} ${desc} → ${url}`);
  });

  // Open external links in the OS default browser, not inside Electron
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://localhost') || url.startsWith(serverUrl || '')) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // Navigate to the app
  if (IS_DEV) {
    mainWindow.loadURL('http://localhost:3000');
  } else {
    mainWindow.loadURL(serverUrl);
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

// ─── IPC Handlers ─────────────────────────────────────────────────────────────

// Native save dialog for audio downloads
ipcMain.handle('download-file', async (_event, { url, defaultFilename }) => {
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    defaultPath: defaultFilename || 'audio.wav',
    filters: [
      { name: 'Audio Files', extensions: ['wav', 'mp3', 'aiff', 'flac', 'ogg'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  if (canceled || !filePath) return { success: false };

  try {
    const https = url.startsWith('https') ? require('https') : require('http');
    const fs = require('fs');
    await new Promise((resolve, reject) => {
      const file = fs.createWriteStream(filePath);
      https.get(url, (response) => {
        response.pipe(file);
        file.on('finish', () => { file.close(resolve); });
      }).on('error', (err) => {
        fs.unlink(filePath, () => {});
        reject(err);
      });
    });
    return { success: true, filePath };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Open URL in system default browser
ipcMain.handle('open-external', (_event, url) => {
  shell.openExternal(url);
});

// Expose native dark/light mode
ipcMain.handle('get-theme', () => nativeTheme.shouldUseDarkColors ? 'dark' : 'light');

// ─── Native Drag-and-Drop Handlers ───────────────────────────────────────────
const os = require('os');
const fs = require('fs');

// Step 1: Download the audio from the server and cache it as a real temp file
ipcMain.handle('save-temp-file', async (_event, { url, fileName }) => {
  const tempPath = path.join(os.tmpdir(), fileName);
  const https = url.startsWith('https') ? require('https') : require('http');
  await new Promise((resolve, reject) => {
    const file = fs.createWriteStream(tempPath);
    https.get(url, (res) => {
      res.pipe(file);
      file.on('finish', () => file.close(resolve));
    }).on('error', (err) => {
      fs.unlink(tempPath, () => {});
      reject(err);
    });
  });
  return tempPath;
});

// Step 2: Trigger the native OS drag with the cached file
ipcMain.on('start-drag', (event, filePath) => {
  event.sender.startDrag({
    file: filePath,
    icon: path.join(__dirname, '..', 'public', 'icons', 'icon.png'),
  });
});

// Resolve a /public/ URL to an absolute file path for instant local file:// loading
ipcMain.handle('get-public-path', (_event, publicRelativePath) => {
  // In dev: project root/public; in packaged: resourcesPath/public
  const base = app.isPackaged
    ? path.join(process.resourcesPath, 'public')
    : path.join(__dirname, '..', 'public');
  const cleanPath = publicRelativePath.replace(/^\//, '');
  return path.join(base, cleanPath);
});

// ─── App Lifecycle ─────────────────────────────────────────────────────────────
app.whenReady().then(async () => {
  if (!IS_DEV) {
    try {
      serverUrl = await startNextServer();
      console.log('[Roots] Next.js server started at:', serverUrl);
    } catch (err) {
      console.error('[Roots] Failed to start Next.js server:', err);
      dialog.showErrorBox('Startup Error', `Failed to start application server:\n${err.message}`);
      app.quit();
      return;
    }
  }

  createWindow();
  // Set macOS dock icon explicitly (needed in dev/unpacked mode)
  if (process.platform === 'darwin' && app.dock) {
    app.dock.setIcon(getIconPath());
  }
  setupTray(app, mainWindow);
  if (!IS_DEV) setupUpdater();
});

// Quit when all windows are closed, except on macOS (standard behaviour)
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Re-create window when dock icon clicked and no windows open (macOS)
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// Security: prevent new window navigation to external origins in production
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, navigationUrl) => {
    if (IS_DEV) return; // allow anything in dev
    const parsedUrl = new URL(navigationUrl);
    const localOrigin = new URL(serverUrl || 'http://localhost:3000').origin;
    if (parsedUrl.origin !== localOrigin) {
      event.preventDefault();
      shell.openExternal(navigationUrl);
    }
  });
});
