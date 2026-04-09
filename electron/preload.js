'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Exposes a safe, typed API to the renderer (Next.js app) via window.electronAPI.
 * Never expose ipcRenderer directly — always wrap in contextBridge.
 */
contextBridge.exposeInMainWorld('electronAPI', {
  // Platform info
  platform: process.platform,
  versions: {
    node: process.versions.node,
    chrome: process.versions.chrome,
    electron: process.versions.electron,
  },

  // Open a URL in the system default browser (not inside Electron)
  openExternal: (url) => ipcRenderer.invoke('open-external', url),

  // Native save-dialog download for audio files
  downloadFile: (url, defaultFilename) =>
    ipcRenderer.invoke('download-file', { url, defaultFilename }),

  // Get native OS theme preference
  getTheme: () => ipcRenderer.invoke('get-theme'),

  // Check if running inside Electron
  isElectron: true,
});
