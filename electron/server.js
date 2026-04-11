'use strict';

/**
 * Starts the Next.js standalone server on a free port.
 *
 * Next.js `output: 'standalone'` produces `.next/standalone/server.js`.
 * This helper forks that process, waits for it to be listening, and
 * returns the local URL string.
 */

const { app } = require('electron');
const { fork } = require('child_process');
const path = require('path');
const net = require('net');
const fs = require('fs');

// ─── Load env vars from bundled .env.local in packaged app ───────────────────
function loadEnvFile(resourcesPath) {
  const envPath = path.join(resourcesPath, '.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    // Strip surrounding quotes if present
    if ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val; // don't override OS env
  }
}

// ─── Find a free TCP port ─────────────────────────────────────────────────────
function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// ─── Poll until port is accepting connections ─────────────────────────────────
function waitForPort(port, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  return new Promise((resolve, reject) => {
    (function check() {
      const client = net.connect({ port, host: '127.0.0.1' });
      client.on('connect', () => { client.destroy(); resolve(); });
      client.on('error', () => {
        client.destroy();
        if (Date.now() > deadline) {
          reject(new Error(`Timed out waiting for Next.js server on port ${port}`));
        } else {
          setTimeout(check, 250);
        }
      });
    })();
  });
}

// ─── Public API ───────────────────────────────────────────────────────────────
let serverProcess = null;

async function startNextServer() {
  const port = await getFreePort();

  // In a packaged app, resourcesPath points to app.asar's resources.
  // The standalone Next.js server is bundled alongside the asar.
  const resourcesPath = app.isPackaged
    ? process.resourcesPath
    : path.join(__dirname, '..');

  const serverScript = path.join(resourcesPath, '.next', 'standalone', 'server.js');

  const standaloneDir = path.join(resourcesPath, '.next', 'standalone');

  // Load .env.local from resources so API routes have access to secrets
  loadEnvFile(resourcesPath);

  // Resolve the absolute path to the bundled ffmpeg binary.
  // ffmpeg-static's index.js checks FFMPEG_BIN first, so this bypasses all
  // require() context ambiguity inside the compiled Next.js server bundle.
  const ffmpegBin = path.join(standaloneDir, 'node_modules', 'ffmpeg-static', 'ffmpeg');

  serverProcess = fork(serverScript, [], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      HOSTNAME: '127.0.0.1',
      // Explicitly tell the Next.js server where it lives on disk.
      // Without this, public/ and _next/static/ assets 404 in packaged builds.
      NEXTJS_DIR: standaloneDir,
      // Absolute path to bundled ffmpeg binary — bypasses require() resolution.
      FFMPEG_BIN: ffmpegBin,
    },
    cwd: standaloneDir,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    detached: false,
  });

  serverProcess.stdout.on('data', (d) => process.stdout.write(`[next] ${d}`));
  serverProcess.stderr.on('data', (d) => process.stderr.write(`[next] ${d}`));

  serverProcess.on('error', (err) => {
    console.error('[Roots] Server process error:', err);
  });

  serverProcess.on('exit', (code) => {
    console.log('[Roots] Server process exited with code:', code);
    serverProcess = null;
  });

  // Kill child server when Electron quits
  app.on('before-quit', () => {
    if (serverProcess) {
      serverProcess.kill();
      serverProcess = null;
    }
  });

  // Wait until the server is accepting connections (max 30s)
  await waitForPort(port);

  return `http://127.0.0.1:${port}`;
}

module.exports = { startNextServer };
