'use strict';

/**
 * Auto-updater powered by electron-updater.
 * By default points to GitHub Releases. Change the `publish` config in
 * package.json (electron-builder) to match your distribution channel.
 *
 * Required env vars for the BUILD step (not runtime):
 *   GH_TOKEN   - GitHub personal access token with `repo` scope
 */

const { dialog, app } = require('electron');

function setupUpdater() {
  let autoUpdater;
  try {
    autoUpdater = require('electron-updater').autoUpdater;
  } catch {
    console.warn('[Roots] electron-updater not installed — auto-update disabled');
    return;
  }

  autoUpdater.logger = console;
  autoUpdater.autoDownload = false; // ask user before downloading
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', (info) => {
    dialog.showMessageBox({
      type: 'info',
      title: 'Update Available',
      message: `Roots ${info.version} is available.`,
      detail: 'Would you like to download it now?',
      buttons: ['Download', 'Later'],
      defaultId: 0,
    }).then(({ response }) => {
      if (response === 0) autoUpdater.downloadUpdate();
    });
  });

  autoUpdater.on('update-not-available', () => {
    console.log('[Roots] App is up to date.');
  });

  autoUpdater.on('download-progress', (progress) => {
    console.log(`[Roots] Download progress: ${Math.round(progress.percent)}%`);
  });

  autoUpdater.on('update-downloaded', () => {
    dialog.showMessageBox({
      type: 'info',
      title: 'Update Ready',
      message: 'Update downloaded.',
      detail: 'Roots will restart to apply the update.',
      buttons: ['Restart Now', 'Later'],
      defaultId: 0,
    }).then(({ response }) => {
      if (response === 0) autoUpdater.quitAndInstall(false, true);
    });
  });

  autoUpdater.on('error', (err) => {
    console.error('[Roots] Auto-updater error:', err);
  });

  // Check once on startup (silently)
  app.whenReady().then(() => {
    setTimeout(() => {
      try { autoUpdater.checkForUpdates(); } catch { /* noop */ }
    }, 5000); // wait 5s after launch to avoid slowing startup
  });
}

module.exports = { setupUpdater };
