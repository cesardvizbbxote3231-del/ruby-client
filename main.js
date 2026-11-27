// Punto de entrada de Electron: ventana, ciclo de vida y plataforma. La lógica vive en src/main/.
const { app, BrowserWindow, ipcMain, shell, dialog, safeStorage, screen, Tray, Menu } = require('electron');
const path = require('path'), fs = require('fs'), os = require('os');
const createApp = require('./src/main/app');

function updateFeedConfig() {
  const scalar = (text, key) => {
    const match = text.match(new RegExp('^' + key + ':\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s#]+))', 'm'));
    return match ? (match[1] || match[2] || match[3] || '').trim() : '';
  };
  const genericFeed = (raw, fromEnv) => {
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || /(?:^|\.)(?:example\.com|ejemplo\.com)$/i.test(url.hostname)) return null;
      url.pathname = url.pathname.replace(/\/?$/, '/');
      return { provider: 'generic', url: url.href, fromEnv };
    } catch { return null; }
  };

  const configured = String(process.env.RUBY_UPDATE_URL || '').trim();
  if (configured) return genericFeed(configured, true);
  if (!app.isPackaged) return null;
  try {
    const text = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8');
    const provider = scalar(text, 'provider').toLowerCase();
    if (provider === 'github') {
      const owner = scalar(text, 'owner'), repo = scalar(text, 'repo');
      if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
      return { provider: 'github', owner, repo, fromEnv: false };
    }
    if (provider && provider !== 'generic') return null;
    return genericFeed(scalar(text, 'url'), false);
  } catch { return null; }
}

let updateCheckPromise = null, updaterEventsBound = null;
function configuredUpdater() {
  const feed = updateFeedConfig();
  if (!feed) return null;
  const updater = require('electron-updater').autoUpdater;
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.autoRunAppAfterInstall = true;
  updater.allowPrerelease = false;
  // The packaged GitHub provider is read from app-update.yml by electron-updater.
  // Only an explicitly supplied generic feed needs to be set at runtime.
  if (feed.provider === 'generic' && feed.fromEnv) updater.setFeedURL({ provider: 'generic', url: feed.url });
  return updater;
}

function bindUpdaterEvents(updater) {
  if (updaterEventsBound === updater) return;
  updaterEventsBound = updater;
  updater.on('update-downloaded', info => {
    if (!xtl) return;
    xtl.services.notifications.add({ title: 'Actualización lista', body: 'Ruby Client ' + (info.version || '') + ' se instalará al cerrar el launcher.', type: 'update', action: { view: 'settings' } });
  });
  updater.on('error', error => console.warn('[updater]', String(error?.message || error)));
}

async function checkForUpdate() {
  if (!app.isPackaged) return { status: 'dev', message: 'Estás en modo desarrollo: las actualizaciones solo funcionan en la versión instalada.' };
  if (!updateFeedConfig()) return { status: 'unconfigured', message: 'El canal de actualizaciones no está configurado para esta compilación.' };
  if (updateCheckPromise) return updateCheckPromise;
  const updater = configuredUpdater();
  if (!updater) return { status: 'unconfigured', message: 'No se pudo leer la configuración del canal de actualizaciones.' };
  bindUpdaterEvents(updater);
  const current = Promise.resolve().then(() => updater.checkForUpdates()).then(result => {
    const version = result?.updateInfo?.version || '';
    const available = result?.isUpdateAvailable === true || (!!version && version !== app.getVersion());
    return available
      ? { status: 'available', version, message: 'Hay una versión nueva (' + version + '). Se descarga en segundo plano y se instalará al cerrar Ruby Client.' }
      : { status: 'latest', message: 'Tienes la última versión (' + app.getVersion() + ').' };
  }).catch(error => {
    const detail = String(error?.message || error);
    return { status: 'error', message: /ERR_NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN/i.test(detail) ? 'No se pudo resolver el servidor de actualizaciones. Revisa la conexión.' : 'No se pudo comprobar: ' + detail };
  }).finally(() => { if (updateCheckPromise === current) updateCheckPromise = null; });
  updateCheckPromise = current;
  return current;
}

// Cargar MCLC solo cuando se lanza Minecraft reduce el trabajo síncrono del inicio del launcher.
function Client(...args) {
  const { Client: MinecraftLauncherClient } = require('minecraft-launcher-core');
  return new MinecraftLauncherClient(...args);
}

let win = null, logsWin = null, splashWin = null, gameTray = null, xtl = null;
let startupReady = false, startupSplashShownAt = 0, startupRevealScheduled = false, startupFallback = null;
app.setAppUserModelId('com.xtl.client');
// Keep the existing Windows profile directory so accounts, instances and settings survive the rebrand.
app.setPath('userData', path.join(app.getPath('appData'), 'XTL Client'));
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else app.on('second-instance', () => { if (!win && app.isReady()) createWindow({ showSplash: true }); else if (splashWin && !splashWin.isDestroyed() && !startupReady) splashWin.focus(); else if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });

const emit = (ch, d) => {
  if (logsWin && !logsWin.isDestroyed() && ['game:log-line', 'game:log-lines', 'log:line', 'play:step', 'play:running', 'play:error', 'play:closed'].includes(ch)) logsWin.webContents.send(ch, d);
  if (ch === 'play:closed') {
    if (gameTray) { gameTray.destroy(); gameTray = null; }
    if (!win && app.isReady()) { createWindow(); win.webContents.once('did-finish-load', () => win && win.webContents.send(ch, d)); return; }
  }
  if (win && !win.isDestroyed()) win.webContents.send(ch, d);
};
const platform = {
  safeStorage: { available: () => safeStorage.isEncryptionAvailable(), encrypt: value => safeStorage.encryptString(value).toString('base64'), decrypt: value => safeStorage.decryptString(Buffer.from(value, 'base64')) },
  openExternal: url => shell.openExternal(url), openPath: p => { fs.mkdirSync(p, { recursive: true }); return shell.openPath(p); }, showItemInFolder: p => shell.showItemInFolder(p),
  dialog: {
    openFile: async o => { const r = await dialog.showOpenDialog(win, { properties: ['openFile'], ...o }); return r.canceled ? null : r.filePaths[0]; },
    saveFile: async o => { const r = await dialog.showSaveDialog(win, o); return r.canceled ? null : r.filePath; }
  },
  app: { version: app.getVersion(), packaged: app.isPackaged, downloadsDir: app.getPath('downloads'), restart() { app.relaunch(); app.quit(); return true; }, checkUpdate: checkForUpdate }
};
// Errores no controlados: se guardan en un archivo y se muestran en un cuadro claro en vez del diálogo genérico de Electron.
function fatal(title, err) {
  const msg = (err && err.stack) || String(err);
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'fatal.log'), new Date().toISOString() + ' ' + title + '\n' + msg + '\n\n'); } catch {}
  try { dialog.showErrorBox('Ruby Client: ' + title, msg.slice(0, 1500)); } catch {}
}
process.on('unhandledRejection', e => { try { fs.appendFileSync(path.join(app.getPath('userData'), 'fatal.log'), new Date().toISOString() + ' unhandledRejection ' + ((e && e.stack) || e) + '\n'); } catch {} });
const readJson = f => JSON.parse(fs.readFileSync(path.join(__dirname, 'assets', f), 'utf8'));
function boot() {
  xtl = createApp({ baseDir: app.getPath('userData'), platform, emit, Client, totalMem: os.totalmem,
    catalog: readJson('modules.json') });
  for (const ch of xtl.channels) ipcMain.handle(ch, (_, arg) => xtl.invoke(ch, arg));
}
function finishStartupSplash(force = false) {
  startupReady = true;
  if (!win || win.isDestroyed()) return;
  if (!splashWin || splashWin.isDestroyed()) { win.show(); return; }
  if (force) { win.show(); splashWin.close(); splashWin = null; startupRevealScheduled = true; return; }
  if (!startupSplashShownAt || startupRevealScheduled) return;
  startupRevealScheduled = true;
  const delay = Math.max(900 - (Date.now() - startupSplashShownAt), 0);
  setTimeout(() => {
    if (win && !win.isDestroyed()) win.show();
    if (splashWin && !splashWin.isDestroyed()) splashWin.close();
    splashWin = null;
  }, delay);
}
function createStartupSplash() {
  startupReady = false; startupSplashShownAt = 0; startupRevealScheduled = false;
  splashWin = new BrowserWindow({ width: 390, height: 450, frame: false, resizable: false, movable: false, center: true, show: false, skipTaskbar: true, backgroundColor: '#0b090b', title: 'Ruby Client', icon: path.join(__dirname, 'build', 'icon.png'), webPreferences: { contextIsolation: true, nodeIntegration: false, spellcheck: false } });
  splashWin.once('ready-to-show', () => { if (!splashWin || splashWin.isDestroyed()) return; startupSplashShownAt = Date.now(); splashWin.show(); if (startupReady) finishStartupSplash(); });
  splashWin.webContents.once('did-fail-load', () => finishStartupSplash(true));
  splashWin.loadFile(path.join(__dirname, 'src', 'renderer', 'splash.html'));
}
function createWindow({ showSplash = false } = {}) {
  if (showSplash) createStartupSplash();
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1440, Math.floor(area.width * 0.9)), height = Math.min(900, Math.floor(area.height * 0.9));
  win = new BrowserWindow({ width, height, minWidth: Math.min(760, area.width), minHeight: Math.min(520, area.height), resizable: true, maximizable: true, fullscreenable: true, center: true, show: false, backgroundColor: '#0b090b', autoHideMenuBar: true, title: 'Ruby Client', icon: path.join(__dirname, 'build', 'icon.png'),
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#0b090b', symbolColor: '#a1949b', height: 40 } } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, spellcheck: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.webContents.on('will-navigate', e => e.preventDefault());
  // En el primer inicio se presenta una ventana de marca independiente y se
  // revela el launcher solo cuando su renderer terminó el arranque local.
  win.webContents.once('did-finish-load', () => { if (!showSplash && win && !win.isDestroyed()) win.show(); });
  win.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html')); win.on('closed', () => { win = null; });
  if (showSplash) startupFallback = setTimeout(() => finishStartupSplash(true), 10000);
}
ipcMain.on('app:startup-ready', event => { if (win && !win.isDestroyed() && event.sender === win.webContents) { clearTimeout(startupFallback); finishStartupSplash(); } });
function createLogsWindow() {
  if (logsWin && !logsWin.isDestroyed()) { logsWin.show(); logsWin.focus(); logsWin.webContents.send('game:logs:refresh'); return; }
  logsWin = new BrowserWindow({ width: 980, height: 690, minWidth: 680, minHeight: 480, center: true, backgroundColor: '#090d14', autoHideMenuBar: true, title: 'Ruby Client · Registros de Minecraft', icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, spellcheck: false } });
  logsWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); logsWin.webContents.on('will-navigate', e => e.preventDefault());
  logsWin.loadFile(path.join(__dirname, 'src', 'renderer', 'game-logs.html')); logsWin.on('closed', () => { logsWin = null; });
}
function restoreLauncher() {
  if (!win || win.isDestroyed()) createWindow();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}
function minimizeLauncherToTray() {
  if (!gameTray) {
    const icon = path.join(__dirname, 'build', 'icon.ico');
    gameTray = new Tray(icon);
    gameTray.setToolTip('Ruby Client · Minecraft está en ejecución');
    gameTray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Abrir Ruby Client', click: restoreLauncher },
      { label: 'Minecraft sigue abierto · modo ligero', enabled: false },
      { type: 'separator' },
      { label: 'Salir de Ruby Client', click: () => app.quit() }
    ]));
    gameTray.on('double-click', restoreLauncher);
    gameTray.on('click', restoreLauncher);
  }
  if (logsWin && !logsWin.isDestroyed()) logsWin.close();
  if (win && !win.isDestroyed()) win.close();
}
// Al jugar se cierra el renderer (que es la parte más pesada), pero el proceso
// principal queda en la bandeja para restaurar Ruby cuando termine Minecraft.
app.whenReady().then(() => {
  if (!gotLock) return;
  try { boot(); } catch (e) { fatal('No se pudo iniciar', e); app.quit(); return; }
  createWindow({ showSplash: true });
  const g = xtl.services.game;
  ipcMain.removeHandler('play');
  ipcMain.handle('play', async (_, arg) => {
    const r = await xtl.invoke('play', arg);
    if (r.ok) setTimeout(() => { if (g.isPlaying()) minimizeLauncherToTray(); }, 300);
    return r;
  });
  if (app.isPackaged && updateFeedConfig()) {
    // No satures el arranque con DNS/HTTP del actualizador. La comprobación
    // automática empieza tras mostrar y estabilizar la ventana.
    const checkWhenIdle = () => {
      if (g.isPlaying()) { const retry = setTimeout(checkWhenIdle, 60000); retry.unref?.(); return; }
      try {
        void checkForUpdate();
      } catch {}
    };
    const updateTimer = setTimeout(checkWhenIdle, 12000);
    updateTimer.unref?.();
  }
}).catch(e => { fatal('Error de arranque', e); app.quit(); });
app.on('activate', () => { if (!win) createWindow({ showSplash: true }); });
app.on('window-all-closed', () => { if (!(xtl && xtl.services.game.isPlaying())) app.quit(); });
app.on('before-quit', () => { if (gameTray) { gameTray.destroy(); gameTray = null; } try { xtl && xtl.services.shutdown(); } catch {} });
