'use strict';

const { Tray, Menu, nativeImage, app } = require('electron');
const path = require('path');

let tray = null;

function setupTray(electronApp, mainWindow) {
  // Use the app icon; fall back to a blank 16×16 if missing
  const iconPath = path.join(
    electronApp.isPackaged ? process.resourcesPath : path.join(__dirname, '..', 'public'),
    'icons',
    process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  );

  let icon;
  try {
    const raw = nativeImage.createFromPath(iconPath);
    icon = raw.isEmpty()
      ? nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAHklEQVQ4T2NkYGD4z8BAAowDLxgVMCpgVAAFBgAGBQABk3zUBAAAAABJRU5ErkJggg==')
      : (process.platform === 'darwin' ? raw.resize({ width: 22, height: 22 }) : raw.resize({ width: 32, height: 32 }));
  } catch {
    icon = nativeImage.createEmpty();
  }

  tray = new Tray(icon);
  tray.setToolTip('Roots – Creative Sample Co-Producer');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Open Roots',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Check for Updates…',
      click: () => {
        try {
          const { autoUpdater } = require('electron-updater');
          autoUpdater.checkForUpdatesAndNotify();
        } catch { /* updater not configured */ }
      },
    },
    { type: 'separator' },
    {
      label: 'Quit Roots',
      click: () => electronApp.quit(),
    },
  ]);

  tray.setContextMenu(contextMenu);

  // macOS: clicking the tray icon focuses/shows the window
  tray.on('click', () => {
    if (mainWindow) {
      mainWindow.isVisible() ? mainWindow.focus() : mainWindow.show();
    }
  });

  return tray;
}

module.exports = { setupTray };
