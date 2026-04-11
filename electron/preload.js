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

  // ─── Native Drag-and-Drop ──────────────────────────────────────────────────
  // Step 1: Download audio URL → save to /tmp → return absolute path
  saveTempFile: (url, fileName) =>
    ipcRenderer.invoke('save-temp-file', { url, fileName }),

  // Step 2: Trigger native OS drag with the temp file path
  startDrag: (filePath) => ipcRenderer.send('start-drag', filePath),

  // ─── Fast local audio loading ──────────────────────────────────────────────
  // Resolve a /public/audio/... URL to an absolute file:// path on disk
  getPublicPath: (relativePath) =>
    ipcRenderer.invoke('get-public-path', relativePath),
});

