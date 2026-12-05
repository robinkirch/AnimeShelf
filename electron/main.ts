
// Must stay the first import (see the file).
import './userDataOverride';
import { app, BrowserWindow, shell, Menu, ipcMain, dialog, session, safeStorage, utilityProcess } from 'electron';
import type { UtilityProcess } from 'electron';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { get } from 'http';
import * as database from './database.js';
import { mainLogger, logFromRenderer } from './logger.js'; // Import logger
import { setupAutoUpdater } from './updater';
import { DatabaseTooNewError } from './migrations';


const isE2E = process.env.ANIMESHELF_E2E === '1';

// Only one instance per data folder: a second start would fail on port 9002 and must not run while an update installs.
// The second instance hands over to the first one (see 'second-instance') and exits.
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
}

// Bundled by esbuild into electron/dist/ (main.js as ESM, preload.cjs as CommonJS).
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Project root in development, resources/app in the packaged app (electron/dist, public, package.json).
// The Next.js server lives in resources/standalone (see startNextServer).
const appDir = app.getAppPath();

const nextJsPort = 9002;
// Only bind to loopback so the embedded Next.js server (incl. server actions) isn't reachable from the network.
const nextJsHost = '127.0.0.1';

let mainWindow: BrowserWindow | null;
let nextProcess: UtilityProcess | null = null;

mainLogger.info('Application starting...', { pid: process.pid, userData: app.getPath('userData') });

function createWindow() {
  mainLogger.info('Creating main window...');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: false, 
      contextIsolation: true, 
      preload: path.join(__dirname, 'preload.cjs'),
    },
    icon: path.join(appDir, 'public', 'AnimeShelf.ico')
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    mainLogger.info('Opening external URL', { url });
    if (url.startsWith('http:') || url.startsWith('https:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  Menu.setApplicationMenu(null);
  mainLogger.info('Application menu removed.');

  // In tests the window starts empty: the test installs its network mocks first and then opens the app itself.
  const startUrl = isE2E ? 'about:blank' : `http://localhost:${nextJsPort}`;
  mainWindow.loadURL(startUrl);
  mainLogger.info(`Main window loading URL: ${startUrl}`);

  mainWindow.on('closed', () => {
    mainLogger.info('Main window closed.');
    mainWindow = null;
  });

  mainWindow.webContents.on('did-finish-load', () => {
    mainLogger.info('Main window content finished loading.');
  });

  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
    mainLogger.error('Main window content failed to load.', { errorCode, errorDescription });
  });

  mainWindow.on('unresponsive', () => {
    mainLogger.warn('Main window is unresponsive.');
  });

  mainWindow.webContents.on('render-process-gone', (event, details) => {
    mainLogger.error('Render process gone unexpectedly.', { details });
  });


}

app.on('ready', async () => {
  mainLogger.info('Electron app is ready.');

  // Settings stored as cookies (e.g. the UI language) must survive a crash or forced quit. Electron writes
  // cookies to disk lazily, so flush right after every change.
  session.defaultSession.cookies.on('changed', () => {
    session.defaultSession.cookies.flushStore().catch((err: Error) => {
      mainLogger.warn('Failed to flush cookie store.', { error: err.message });
    });
  });
  try {
    mainLogger.info('Initializing database...');
    database.initDb();
    mainLogger.info('Database initialized successfully.');
  } catch (err: any) {
    mainLogger.error('Failed to initialize database:', { error: err.message, stack: err.stack });
    dialog.showErrorBox('AnimeShelf', err instanceof DatabaseTooNewError
      ? err.message
      : `The database could not be opened: ${err.message}`);
    app.quit(); // Quit if DB fails to initialize
    return;
  }

  // Setup IPC Handlers
  ipcMain.handle('db:getShelf', async () => { mainLogger.debug('IPC: db:getShelf invoked'); return database.getShelf(); });
  ipcMain.handle('db:addAnimeToShelf', async (event, anime) => { mainLogger.debug('IPC: db:addAnimeToShelf invoked', { animeTitle: anime?.title }); return database.addAnimeToShelf(anime); });
  ipcMain.handle('db:updateAnimeOnShelf', async (event, mal_id, updates) => { mainLogger.debug('IPC: db:updateAnimeOnShelf invoked', { mal_id, updatesCount: Object.keys(updates || {}).length }); return database.updateAnimeOnShelf(mal_id, updates); });
  ipcMain.handle('db:removeAnimeFromShelf', async (event, mal_id) => { mainLogger.debug('IPC: db:removeAnimeFromShelf invoked', { mal_id }); return database.removeAnimeFromShelf(mal_id); });
  ipcMain.handle('db:getEpisodeWatchHistory', async () => { mainLogger.debug('IPC: db:getEpisodeWatchHistory invoked'); return database.getEpisodeWatchHistory(); });
  ipcMain.handle('db:addEpisodeWatchEvents', async (event, events) => { mainLogger.debug('IPC: db:addEpisodeWatchEvents invoked', { eventsCount: events?.length }); return database.addEpisodeWatchEvents(events); });
  ipcMain.handle('db:getIgnoredPreviewMalIds', async () => { mainLogger.debug('IPC: db:getIgnoredPreviewMalIds invoked'); return database.getIgnoredPreviewMalIds(); });
  ipcMain.handle('db:addIgnoredPreviewMalId', async (event, mal_id) => { mainLogger.debug('IPC: db:addIgnoredPreviewMalId invoked', { mal_id }); return database.addIgnoredPreviewMalId(mal_id); });
  ipcMain.handle('db:removeIgnoredPreviewMalId', async (event, mal_id) => { mainLogger.debug('IPC: db:removeIgnoredPreviewMalId invoked', { mal_id }); return database.removeIgnoredPreviewMalId(mal_id); });
  ipcMain.handle('db:importAnimeBatch', async(event, animeList, mode) => { mainLogger.debug('IPC: db:importAnimeBatch invoked', { animeListCount: animeList?.length, mode }); return database.importAnimeBatch(animeList, mode === 'extend' ? 'extend' : 'overwrite'); });
  ipcMain.handle('db:importWatchHistory', async (event, events) => { mainLogger.debug('IPC: db:importWatchHistory invoked', { eventsCount: events?.length }); return database.importWatchHistory(events); });
  ipcMain.handle('db:importIgnoredPreviewMalIds', async (event, malIds) => { mainLogger.debug('IPC: db:importIgnoredPreviewMalIds invoked', { count: malIds?.length }); return database.importIgnoredPreviewMalIds(malIds); });
  ipcMain.handle('db:getUserProfile', async () => { mainLogger.debug('IPC: db:getUserProfile invoked'); return database.getUserProfile(); });
  ipcMain.handle('db:updateUserProfile', async (event, profile) => { mainLogger.debug('IPC: db:updateUserProfile invoked for user', { username: profile?.username } ); return database.updateUserProfile(profile); });

  // Secrets (AI API keys): encrypted with safeStorage before they are stored, never written in plain text.
  // Values are never logged.
  const SECRET_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
  ipcMain.handle('secrets:get', async (event, name: string) => {
    if (!SECRET_NAME_PATTERN.test(name)) throw new Error('Invalid secret name');
    const encrypted = database.getSecret(name);
    if (!encrypted) return null;
    if (!safeStorage.isEncryptionAvailable()) {
      mainLogger.warn('safeStorage is not available; stored secret cannot be decrypted.', { name });
      return null;
    }
    try {
      return safeStorage.decryptString(encrypted);
    } catch (err: any) {
      mainLogger.error('Failed to decrypt secret.', { name, error: err.message });
      return null;
    }
  });
  ipcMain.handle('secrets:set', async (event, name: string, value: string) => {
    if (!SECRET_NAME_PATTERN.test(name)) throw new Error('Invalid secret name');
    if (!value) {
      database.deleteSecret(name);
      return;
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Encryption is not available on this system');
    }
    database.setSecret(name, safeStorage.encryptString(value));
    mainLogger.info('Secret stored (encrypted).', { name });
  });
  
  // IPC Handler for logs from renderer
  ipcMain.on('log-to-main', (event, level: string, category: string, message: string, metadata?: any) => {
    logFromRenderer(level, category, message, metadata);
  });
  setupAutoUpdater(() => mainWindow, { enabled: app.isPackaged && !isE2E });
  mainLogger.info('IPC handlers registered.');


  if (!app.isPackaged) {
    mainLogger.info('Development mode detected. Creating window and opening dev tools.');
    createWindow();
    if (mainWindow && !isE2E) {
      mainWindow.webContents.openDevTools();
      mainLogger.info('Dev tools opened.');
    }
  } else {
    mainLogger.info('Production mode detected. Starting Next.js server.');
    startNextServer();
  }
});

/** Resolves once the server answers HTTP requests (any status), rejects after `timeoutMs`. */
function waitForServer(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = get(url, res => { res.resume(); resolve(); });
      req.on('error', () => {
        if (Date.now() > deadline) reject(new Error(`No response from ${url} within ${timeoutMs} ms`));
        else setTimeout(attempt, 200);
      });
    };
    attempt();
  });
}

/**
 * Packaged app: runs the Next.js standalone server (resources/standalone/server.js, only the traced runtime files
 * instead of all node_modules) in a utility process. In development `next dev` runs separately (see electron:dev).
 */
function startNextServer() {
  const serverDir = path.join(process.resourcesPath, 'standalone');
  let ready = false;
  let portInUse = false;

  nextProcess = utilityProcess.fork(path.join(serverDir, 'server.js'), [], {
    cwd: serverDir,
    serviceName: 'AnimeShelf Next.js server',
    stdio: 'pipe',
    env: { ...process.env, NODE_ENV: 'production', PORT: String(nextJsPort), HOSTNAME: nextJsHost },
  });
  nextProcess.stdout?.on('data', (data: Buffer) => mainLogger.info('Next.js: ' + data.toString().trim()));
  nextProcess.stderr?.on('data', (data: Buffer) => {
    const text = data.toString();
    if (text.includes('EADDRINUSE')) portInUse = true;
    mainLogger.error('Next.js: ' + text.trim());
  });
  nextProcess.on('exit', code => {
    mainLogger.error('Next.js server process exited.', { code, ready });
    nextProcess = null;
    if (app.isReady() && !isQuitting) {
      dialog.showErrorBox('AnimeShelf', portInUse
        ? `Port ${nextJsPort} is already in use. Please close the other application (or another AnimeShelf instance) and try again.`
        : 'The internal server stopped unexpectedly. Please restart AnimeShelf.');
      app.quit();
    }
  });

  waitForServer(`http://${nextJsHost}:${nextJsPort}`, 60_000)
    .then(() => {
      ready = true;
      mainLogger.info(`Next.js server ready on http://localhost:${nextJsPort}`);
      createWindow();
    })
    .catch((err: Error) => {
      mainLogger.error('Next.js server did not start.', { error: err.message });
      if (!nextProcess) return; // exit handler already reported it
      dialog.showErrorBox('AnimeShelf', 'The internal server did not start. Please restart AnimeShelf.');
      app.quit();
    });
}

let isQuitting = false;
app.on('before-quit', () => { isQuitting = true; });

app.on('second-instance', () => {
  mainLogger.info('Second instance started; focusing the existing window.');
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('window-all-closed', () => {
  mainLogger.info('All windows closed.');
  if (process.platform !== 'darwin') {
    mainLogger.info('Quitting application (not macOS).');
    app.quit();
  }
});

app.on('activate', () => {
  mainLogger.info('Application activated.');
  if (mainWindow === null) {
    mainLogger.info('Main window is null, creating new window.');
    createWindow();
  }
});

app.on('will-quit', () => {
  isQuitting = true;
  nextProcess?.kill();
  mainLogger.info('Application will quit. Closing database.');
  database.closeDb(); // Close DB connection when app quits
  mainLogger.info('Database closed. Exiting.');
});
