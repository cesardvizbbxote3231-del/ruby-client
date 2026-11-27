const net = require('net');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Small, dependency-free Discord local IPC client. Payloads are deliberately
// limited to launcher/game state and never include account tokens or UUIDs.
module.exports = function makeDiscordPresence({ settings, version, getContext = () => ({}) }) {
  let socket = null, buffer = Buffer.alloc(0), reconnect = null, publishTimer = null, lastPublished = 0, attempts = 0;
  let enabled = !!settings.get().discordEnabled, activityKey = 'home', lastError = '', connected = false, startAt = Math.floor(Date.now() / 1000);
  const pipes = () => process.platform === 'win32'
    ? Array.from({ length: 10 }, (_, i) => `\\\\?\\pipe\\discord-ipc-${i}`)
    : process.platform === 'darwin'
      ? Array.from({ length: 10 }, (_, i) => path.join(os.homedir(), 'Library', 'Application Support', 'discord', `discord-ipc-${i}`))
      : [...Array.from({ length: 10 }, (_, i) => path.join(process.env.XDG_RUNTIME_DIR || '/tmp', `discord-ipc-${i}`)), ...Array.from({ length: 10 }, (_, i) => `/tmp/discord-ipc-${i}`)];
  const id = () => String(settings.get().discordAppId || '').trim();
  function frame(op, data) { const body = Buffer.from(JSON.stringify(data)); const out = Buffer.alloc(8 + body.length); out.writeUInt32LE(op, 0); out.writeUInt32LE(body.length, 4); body.copy(out, 8); return out; }
  function connect() {
    if (!enabled || connected || socket || !id()) { if (enabled && !id()) lastError = 'Configura un Application ID de Discord en Ajustes.'; return; }
    const candidates = pipes(); let n = 0;
    const attemptPipe = () => {
      if (!enabled || n >= candidates.length) { socket = null; schedule(); return; }
      const candidate = candidates[n++], s = net.createConnection(candidate); let settled = false;
      const next = () => { if (settled) return; settled = true; s.destroy(); attemptPipe(); };
      s.once('connect', () => {
        if (settled) return; settled = true; socket = s; buffer = Buffer.alloc(0); lastError = ''; attempts = 0;
        s.write(frame(0, { v: 1, client_id: id() }));
      });
      s.on('data', onData);
      s.once('error', e => { lastError = e.message; if (!settled) next(); else disconnect(); });
      s.once('close', () => { if (socket === s) disconnect(); });
      const timeout = setTimeout(next, 700); timeout.unref?.();
    };
    attemptPipe();
  }
  function onData(chunk) {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 8) {
      const op = buffer.readUInt32LE(0), len = buffer.readUInt32LE(4); if (len > 1024 * 1024) { disconnect(); return; }
      if (buffer.length < 8 + len) return;
      const raw = buffer.subarray(8, 8 + len).toString(); buffer = buffer.subarray(8 + len);
      let packet; try { packet = JSON.parse(raw); } catch { continue; }
      if (op === 1 && packet.evt === 'READY') { connected = true; lastError = ''; publish(); }
      else if (op === 2 && packet.evt === 'ERROR') lastError = packet.data?.message || 'Discord RPC respondio con un error.';
    }
  }
  function disconnect() { const s = socket; socket = null; connected = false; buffer = Buffer.alloc(0); if (s && !s.destroyed) s.destroy(); if (enabled) schedule(); }
  function schedule() {
    if (!enabled || reconnect) return;
    const delay = Math.min(30000, 1500 * (2 ** Math.min(attempts++, 4)));
    reconnect = setTimeout(() => { reconnect = null; connect(); }, delay); reconnect.unref?.();
  }
  function makeActivity() {
    const ctx = { ...gameContext, ...(getContext() || {}) }, game = !!ctx.playing;
    const detailsByPage = { home: 'Navegando por Ruby Client', servers: 'Viendo servidores', versions: 'Explorando versiones', accounts: 'Gestionando cuentas', profiles: 'Gestionando perfiles', modules: 'Gestionando mods', skins: 'Personalizando skins', screenshots: 'Revisando capturas de Minecraft', explore: 'Explorando contenido', settings: 'Configurando Ruby Client', mail: 'Revisando Ruby Mail', notifications: 'Revisando notificaciones' };
    let details = detailsByPage[activityKey] || 'Utilizando Ruby Client', state = 'Ruby Client ' + String(version || '');
    const minecraft = ctx.mc ? 'Minecraft ' + ctx.mc : 'Minecraft Java';
    const loader = ctx.loader && !/^vanilla$/i.test(ctx.loader) ? ' · ' + String(ctx.loader).charAt(0).toUpperCase() + String(ctx.loader).slice(1) : '';
    if (ctx.preparing) { details = 'Preparando Minecraft'; state = minecraft + loader; }
    else if (game) { details = 'Jugando Minecraft'; state = minecraft + loader; }
    // Leaving the image unset makes Discord use the application's configured icon.
    return { details: details.slice(0, 128), state: state.slice(0, 128), timestamps: { start: game && ctx.gameStartedAt ? Math.floor(ctx.gameStartedAt / 1000) : startAt } };
  }
  function publish() {
    if (!enabled || !connected || !socket || socket.destroyed) return;
    const wait = 1800 - (Date.now() - lastPublished);
    if (wait > 0) { if (!publishTimer) { publishTimer = setTimeout(() => { publishTimer = null; publish(); }, wait); publishTimer.unref?.(); } return; }
    lastPublished = Date.now();
    try { const nonce = crypto.randomUUID(); socket.write(frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: makeActivity() }, nonce })); } catch (e) { lastError = e.message; disconnect(); }
  }
  function setPage(page) { if (typeof page === 'string' && /^[a-z]{2,24}$/.test(page)) activityKey = page; publish(); return status(); }
  function setGame(ctx = {}) { gameContext = { ...gameContext, ...ctx }; publish(); return status(); }
  let gameContext = {};
  function status() { return { enabled, connected, configured: !!id(), error: lastError }; }
  function setEnabled(value) {
    enabled = !!value; settings.set({ discordEnabled: enabled });
    if (!enabled) { clearTimeout(reconnect); clearTimeout(publishTimer); reconnect = null; publishTimer = null; if (socket && connected) socket.write(frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: null }, nonce: crypto.randomUUID() })); disconnect(); lastError = ''; }
    else { attempts = 0; connect(); }
    return status();
  }
  function setAppId(value) { settings.set({ discordAppId: String(value || '').trim() }); clearTimeout(reconnect); reconnect = null; if (socket) { const s = socket; socket = null; connected = false; s.destroy(); } if (enabled) { attempts = 0; connect(); } return status(); }
  function start() { if (enabled) connect(); }
  function stop() { enabled = false; clearTimeout(reconnect); clearTimeout(publishTimer); reconnect = null; publishTimer = null; if (socket && connected) { try { socket.write(frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: null }, nonce: crypto.randomUUID() })); } catch {} } const s = socket; socket = null; connected = false; if (s && !s.destroyed) s.destroy(); }
  return { setPage, setGame, setEnabled, setAppId, status, start, stop, publish };
};
