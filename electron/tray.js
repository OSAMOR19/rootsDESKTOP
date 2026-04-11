'use strict';

const { Tray, Menu, nativeImage, app } = require('electron');
const path = require('path');

let tray = null;

function setupTray(electronApp, mainWindow) {
  const isPackaged = electronApp.isPackaged;

  // macOS: use .icns (has all resolution variants); Windows: .ico; Linux: .png
  let iconFile;
  if (process.platform === 'darwin') {
    iconFile = path.join(isPackaged ? process.resourcesPath : path.join(__dirname, '..', 'public'), 'icons', 'icon.icns');
  } else if (process.platform === 'win32') {
    iconFile = path.join(isPackaged ? process.resourcesPath : path.join(__dirname, '..', 'public'), 'icons', 'icon.ico');
  } else {
    iconFile = path.join(isPackaged ? process.resourcesPath : path.join(__dirname, '..', 'public'), 'icons', 'icon.png');
  }

  let icon;
  try {
    const raw = nativeImage.createFromPath(iconFile);
    icon = raw.isEmpty()
      ? nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAHklEQVQ4T2NkYGD4z8BAAowDLxgVMCpgVAAFBgAGBQABk3zUBAAAAABJRU5ErkJggg==')
      : raw.resize({ width: process.platform === 'darwin' ? 22 : 32, height: process.platform === 'darwin' ? 22 : 32 });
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
