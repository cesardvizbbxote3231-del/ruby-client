// Ensambla todos los servicios y expone los manejadores IPC. No depende de Electron (la plataforma se inyecta), por eso es probable.
const fs = require('fs'), path = require('path');
const makePaths = require('./paths'), makeLog = require('./log'), makeSettings = require('./settings'), makeJava = require('./java'), makeAccounts = require('./accounts');
const appPackage = require('../../package.json');
let directLicenses = null;
function getDirectLicenses() {
  if (directLicenses) return directLicenses;
  directLicenses = Object.keys(appPackage.dependencies || {}).map(name => {
    let metadata = null;
    try {
      let dir = path.dirname(require.resolve(name, { paths: [path.resolve(__dirname, '../..')] }));
      for (let i = 0; i < 10; i++) {
        const manifest = path.join(dir, 'package.json');
        if (fs.existsSync(manifest)) {
          const candidate = JSON.parse(fs.readFileSync(manifest, 'utf8'));
          if (candidate.name === name) { metadata = candidate; break; }
        }
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
    } catch {}
    return { name, version: metadata?.version || appPackage.dependencies[name], license: typeof metadata?.license === 'string' ? metadata.license : 'Consultar licencia del proveedor' };
  });
  return directLicenses;
}
const makeVersions = require('./versions'), makeWorlds = require('./worlds'), makeProfiles = require('./profiles'), makeModrinth = require('./modrinth'), makeGame = require('./game'), makeDiagnostics = require('./diagnostics'), makeMail = require('./mail'), makeNotifications = require('./notifications'), makeDiscordPresence = require('./discord-presence'), makeServers = require('./servers'), makeScreenshots = require('./screenshots'), makePromotions = require('./promotions');
const OK_HOSTS = ['optifine.net', 'modrinth.com', 'minecraft.net', 'www.minecraft.net', 'privacy.microsoft.com', 'skinsrestorer.net'];

module.exports = function createApp({ baseDir, platform, emit = () => {}, Client, catalog, totalMem, javaServiceFactory = makeJava, versionsServiceFactory = makeVersions, gameServiceFactory = makeGame, microsoftAuthFactory }) {
  const paths = makePaths(baseDir), log = makeLog(paths.logs, emit);
  const settings = makeSettings(paths, { totalMem }), java = javaServiceFactory({ paths, log }), accounts = makeAccounts({ paths, settings, platform, log, emit, microsoftAuthFactory });
  const versions = versionsServiceFactory({ paths, log }), worlds = makeWorlds({ paths, log }), profiles = makeProfiles({ paths, settings, versions, java, worlds, log });
  const servers = makeServers({ paths, log }), screenshots = makeScreenshots({ paths, profiles, platform }), promotions = makePromotions({ paths, platform, log });
  const mr = makeModrinth({ paths, profiles, versions, java, log, catalog }), game = gameServiceFactory({ paths, settings, accounts, profiles, versions, java, log, Client, modrinth: mr, worlds });
  const eventPackJobs = new Map();
  profiles.setFabricApiInstaller((id, operationEmit) => mr.ensureFabricApi(id, operationEmit));
  const diagnostics = makeDiagnostics({ paths, settings, accounts, profiles, versions, java, game });
  const notifications = makeNotifications(paths, emit);
  const mail = makeMail({ paths, settings, getRecipient: () => { const active = accounts.list().accounts.find(a => a.id === settings.get().activeAccount); return active && active.name; }, emit: (ch, data) => { emit(ch, data); if (ch === 'mail:new') data.forEach(m => notifications.add({ title: m.title, body: m.body, type: 'mail', important: m.important, action: { view: 'mail', id: m.id } })); } });
  const discord = makeDiscordPresence({ settings, version: platform.app.version, getContext: () => { try { const g = game.stats(), p = profiles.list().find(x => x.id === g.profileId); return { ...g, mc: p && p.mc, loader: p && p.loader }; } catch { return {}; } } });
  // Wrap service emissions once so global activity notifications and presence
  // follow real launcher events without adding renderer polling loops.
  const closedGameMessage = data => {
    if (data?.diagnosis?.code === 'MOD_REGISTRY_MISMATCH') return 'El servidor rechazó la conexión: esta instancia no tiene el mismo modpack o las mismas versiones de mods.';
    if (data?.safeModeFailed) return 'El inicio seguro también terminó con 0xC0000005. Compara con Vanilla y revisa el controlador gráfico en Registros.';
    if (data?.recoveryQueued && data.diagnosis?.resourceReload) {
      const packs = (data.diagnosis.resourcePacks || []).filter(x => !/^vanilla$/i.test(x));
      return `El cierre nativo coincidió con una recarga de recursos${packs.length ? ` (${packs.join(', ')})` : ''}. El próximo inicio restablecerá los packs a Vanilla y omitirá la conexión automática; tus mods se conservan.`;
    }
    if (data?.recoveryQueued && data.diagnosis?.afterQuickPlay) return `Cierre nativo después de conectar a ${data.diagnosis.server}. El siguiente intento abrirá el menú sin auto-conectarse.`;
    if (data?.recoveryQueued) return 'Cierre nativo 0xC0000005. El siguiente inicio aplicará ajustes seguros; el log no atribuye el cierre a los resource packs.';
    return data?.crashed ? 'La instancia terminó con un error. Revisa los registros.' : 'La sesión terminó.';
  };
  const notifyEvent = (ch, data) => {
    if (ch === 'play:running') { notifications.add({ title: 'Minecraft iniciado', body: 'La instancia seleccionada ya está en ejecución.', type: 'game', action: { view: 'home' } }); discord.setGame({ preparing: false }); }
    else if (ch === 'play:error') { notifications.add({ title: 'No se pudo iniciar Minecraft', body: data && data.message || 'Revisa los registros del launcher.', type: 'error', action: { view: 'home' } }); discord.setGame({ preparing: false }); }
    else if (ch === 'play:closed') { notifications.add({ title: data?.diagnosis?.code === 'MOD_REGISTRY_MISMATCH' ? 'Modpack incompatible con el servidor' : 'Minecraft se cerró', body: closedGameMessage(data), type: data && (data.crashed || data.diagnosis?.code === 'MOD_REGISTRY_MISMATCH') ? 'error' : 'game', action: { view: 'home' } }); discord.setGame({ preparing: false }); }
    else if (ch === 'progress' || ch === 'task') discord.setGame({ preparing: true });
    emit(ch, data);
  };
  mail.startPolling();
  discord.start();
  const task = d => emit('task', d), prog = (c, d) => emit(c, d);
  const dec = (c, d) => c === 'task' ? task(d) : emit(c, d);
  const withPresence = fn => { const alreadyPlaying = game.isPlaying(); if (!alreadyPlaying) discord.setGame({ preparing: true }); return Promise.resolve().then(fn).finally(() => { if (!alreadyPlaying) discord.setGame({ preparing: false }); }); };
  const operationEmit = (ch, data) => { if (ch === 'task' || ch === 'progress') discord.setGame({ preparing: true }); notifyEvent(ch, data); };
  const H = {};
  const on = (ch, fn) => { H[ch] = fn; };

  on('app:info', () => ({ version: platform.app.version, packaged: platform.app.packaged, platform: process.platform, dataDir: paths.base, logsDir: paths.logs, rootDir: paths.root, profilesDir: paths.profiles, skinsDir: paths.skins, runtime: { electron: process.versions.electron || '', chromium: process.versions.chrome || '', node: process.versions.node || '' }, directories: { data: paths.base, logs: paths.logs, minecraft: paths.root }, appLicense: appPackage.license || 'UNLICENSED' }));
  on('app:licenses', () => getDirectLicenses());
  on('app:restart', () => platform.app.restart());
  on('app:update', async () => { const result = await platform.app.checkUpdate(); if (result && result.status === 'available') notifications.add({ title: 'Actualización disponible', body: result.message, type: 'update', action: { view: 'settings' } }); else if (result && result.status === 'error') notifications.add({ title: 'No se pudo comprobar la actualización', body: result.message, type: 'error', action: { view: 'settings' } }); return result; });
  on('app:open', ({ what, id, subdir }) => { const base = what === 'logs' ? paths.logs : what === 'profile' ? paths.profileDir(id) : what === 'profiles' ? paths.profiles : what === 'root' ? paths.root : what === 'skins' ? paths.skins : paths.base; const child = ['resourcepacks', 'shaderpacks', 'mods'].includes(subdir) ? path.join(base, subdir) : subdir === 'quarantine' && what === 'profile' ? path.join(base, '.xtl', 'quarantine') : ''; const target = child || base; if (child) fs.mkdirSync(target, { recursive: true }); return platform.openPath(target); });
  on('app:external', ({ url }) => { const u = new URL(url); if (u.protocol !== 'https:' || !OK_HOSTS.includes(u.hostname)) throw new Error('Dirección no permitida'); return platform.openExternal(url); });
  on('settings:get', () => settings.get());
  on('settings:set', p => {
    const before = settings.get(), value = settings.set(p);
    const enabledChanged = p && Object.hasOwn(p, 'discordEnabled') && before.discordEnabled !== value.discordEnabled;
    const appIdChanged = p && Object.hasOwn(p, 'discordAppId') && before.discordAppId !== value.discordAppId;
    if (enabledChanged && !value.discordEnabled) discord.setEnabled(false);
    if (appIdChanged) discord.setAppId(value.discordAppId);
    if (enabledChanged && value.discordEnabled) discord.setEnabled(true);
    if (p && Object.hasOwn(p, 'mailApi')) {
      if (value.mailApi) {
        mail.startPolling();
        mail.sync({ force: true }).then(r => emit('mail:updated', { unread: r.messages.filter(m => !m.readAt).length })).catch(() => {});
      } else mail.stopPolling();
    }
    return value;
  });
  on('java:list', () => java.list());
  on('java:install', ({ major }) => withPresence(async () => { await java.installManaged(+major, dec); notifications.add({ title: 'Java Temurin instalado', body: 'Java ' + (+major) + ' quedó disponible para los perfiles.', type: 'download', action: { view: 'settings' } }); return java.list(); }));
  on('java:pick', async () => { const f = await platform.dialog.openFile({ title: 'Elige java / javaw', filters: [] }); if (!f) return null; if (!(await java.probe(f))) throw new Error('Ese archivo no es un Java válido'); return f; });
  on('versions:list', ({ refresh = false } = {}) => versions.list({ refresh: !!refresh }));
  on('versions:java', ({ id }) => versions.javaMajor(id));
  on('versions:installed', () => versions.installedList());
  on('versions:loaders', ({ id }) => versions.loadersFor(id));
  on('versions:loader-index', () => versions.loaderIndex());
  on('versions:install', ({ id }) => withPresence(async () => { const result = await versions.installVanilla(id, dec); notifications.add({ title: 'Minecraft instalado', body: 'La versión ' + id + ' está preparada para jugar.', type: 'download', action: { view: 'versions' } }); return result; }));
  on('acc:list', () => accounts.list());
  on('acc:login', () => accounts.loginPremium());
  on('acc:offline', ({ name }) => accounts.addOffline(name));
  on('acc:switch', ({ id }) => accounts.setActive(id));
  on('acc:remove', ({ id }) => accounts.remove(id));
  on('acc:skin', ({ id }) => accounts.skin(id));
  on('skin:refresh', ({ id }) => accounts.refreshSkin(id));
  on('skin:import', ({ id, model }) => accounts.importSkin(id, model));
  on('skin:lookup', ({ username }) => accounts.lookupSkin(username));
  on('skin:defaults', () => accounts.defaultSkins());
  on('skin:apply', ({ id, data, model, name, file }) => accounts.applySkin(id, data, model, name, file));
  on('skin:reset', ({ id }) => accounts.resetSkin(id));
  on('skin:cape:clear', ({ id }) => accounts.clearCape(id));
  on('skin:cape:import', ({ id }) => accounts.importCape(id));
  on('skin:cape:options', ({ id, force }) => accounts.capeOptions(id, !!force));
  on('skin:cape:select', ({ id, mode, file }) => accounts.selectCape(id, mode, file));
  on('skin:clear', ({ id }) => accounts.clearSkin(id));
  on('skin:history', ({ id }) => accounts.skinHistory(id));
  on('skin:history:delete', ({ id, file }) => accounts.deleteSkinHistory(id, file));
  on('skin:history:favorite', ({ id, file }) => accounts.toggleSkinFavorite(id, file));
  on('skin:looks', ({ id }) => accounts.skinLooks(id));
  on('skin:look:migrate', ({ id, looks }) => accounts.migrateSkinLooks(id, looks));
  on('skin:look:apply', ({ id, lookId }) => accounts.applySkinLook(id, lookId));
  on('skin:look:delete', ({ id, lookId }) => accounts.deleteSkinLook(id, lookId));
  on('skin:select', ({ id, file }) => accounts.selectSkin(id, file));
  on('skin:store', ({ id, data, model, name }) => accounts.storeSkin(id, data, model, name));
  on('skin:save', ({ id, data, cape, model, name }) => accounts.saveSkinLook(id, data, cape, model, name));
  on('skin:model', ({ id, model }) => accounts.setSkinModel(id, model));
  on('profile:list', () => profiles.list());
  on('profile:create', o => withPresence(() => profiles.create(o, dec)));
  on('profile:update', ({ id, patch }) => {
    const current = profiles.get(id);
    if (patch && Object.hasOwn(patch, 'shareSaves') && patch.shareSaves !== current.shareSaves && game.stats().profileId === id && game.isPlaying()) throw new Error('Cierra Minecraft antes de cambiar la ubicación de los mundos.');
    if (patch && Object.hasOwn(patch, 'optimizeChunks') && patch.optimizeChunks !== current.optimizeChunks && game.stats().profileId === id && game.isPlaying()) throw new Error('Cierra Minecraft antes de cambiar la optimización de chunks.');
    return profiles.update(id, patch);
  });
  on('profile:dup', ({ id }) => profiles.duplicate(id));
  on('profile:remove', ({ id }) => { if (game.isPlaying() && game.stats().profileId === id) throw new Error('Cierra Minecraft antes de eliminar la instancia que está en uso.'); return profiles.remove(id); });
  on('profile:loader', ({ id, loader }) => withPresence(() => profiles.setLoader(id, loader, dec)));
  on('mods:list', ({ id }) => mr.listFiles(id));
  on('mods:catalog', ({ id }) => mr.catalogFiles(id));
  on('mods:toggle', ({ id, file }) => mr.toggle(id, file));
  on('mods:remove', ({ id, file }) => mr.removeFile(id, file));
  on('content:list', ({ id, type }) => mr.listContent(id, type));
  on('content:toggle', ({ id, type, file }) => mr.toggleContent(id, type, file));
  on('content:remove', ({ id, type, file }) => mr.removeContent(id, type, file));
  on('mods:add', async ({ id }) => { const f = await platform.dialog.openFile({ title: 'Añadir mod (.jar)', filters: [{ name: 'Mod', extensions: ['jar'] }] }); if (f) mr.addLocal(id, f); return !!f; });
  on('mods:check', ({ id }) => mr.checkUpdates(id).then(l => l.map(({ version, ...r }) => r)));
  on('mods:update', ({ id, files }) => mr.applyUpdates(id, files));
  on('mod:list', ({ id }) => mr.moduleList(id));
  on('mod:set', args => mr.setModule(args, dec));
  on('mr:search', a => mr.search(a));
  on('mr:cats', ({ type }) => mr.categories(type));
  on('mr:install', a => withPresence(async () => { const files = await mr.installProject(a, operationEmit); const label = a.type === 'resourcepack' ? 'Paquete de recursos instalado' : a.type === 'shader' ? 'Shader instalado' : 'Mods instalados'; notifications.add({ title: label, body: files.length + ' archivo(s) agregado(s) al perfil.', type: 'download', action: { view: 'modules' } }); return files.length; }));
  on('mr:pack', ({ id, title }) => withPresence(async () => { const result = await mr.installPackProject(id, title, operationEmit); notifications.add({ title: 'Modpack instalado', body: title || 'El perfil del modpack está preparado.', type: 'download', action: { view: 'profiles' } }); return result; }));
  on('server:list', () => servers.list());
  on('server:prepare', ({ serverId }) => withPresence(async () => {
    if (serverId !== 'featured-sarexsafio-1') throw new Error('La instalación automática solo está configurada para Sarexsafio 1.');
    if (game.isPlaying()) throw new Error('Cierra Minecraft antes de preparar el pack de Sarexsafio.');
    const descriptor = servers.eventPack(serverId);
    if (!descriptor) throw new Error('El pack automático de Sarexsafio aún no está disponible.');
    const existing = profiles.list().find(profile => profile.eventServerId === serverId && profile.eventPackVersion === descriptor.version && profile.eventPackSha256 === descriptor.sha256);
    if (existing) {
      settings.set({ activeProfile: existing.id });
      operationEmit('task', { label: 'El pack de Sarexsafio ya está instalado; preparando el juego…' });
      return { profileId: existing.id, reused: true, version: descriptor.version };
    }
    const key = `${serverId}:${descriptor.version}:${descriptor.sha256}`;
    if (eventPackJobs.has(key)) return eventPackJobs.get(key);
    const job = (async () => {
      const result = await mr.installPackUrl({ ...descriptor, serverId }, operationEmit);
      settings.set({ activeProfile: result.profile.id });
      notifications.add({ title: 'Sarexsafio listo', body: 'El modpack del evento se instaló y Ruby lo dejó seleccionado.', type: 'download', action: { view: 'home' } });
      return { profileId: result.profile.id, reused: false, version: descriptor.version, importSummary: result.importSummary };
    })();
    eventPackJobs.set(key, job);
    try { return await job; }
    finally { if (eventPackJobs.get(key) === job) eventPackJobs.delete(key); }
  }));
  on('server:add', args => servers.add(args));
  on('server:remove', ({ id }) => servers.remove(id));
  on('server:ping', ({ id }) => servers.ping(id));
  on('server:refresh', () => servers.refresh());
  on('ads:list', () => promotions.list());
  on('ads:open', ({ id }) => promotions.open(id));
  on('screenshot:list', () => screenshots.list());
  on('screenshot:remove', ({ id }) => screenshots.remove(id));
  on('screenshot:reveal', ({ id }) => screenshots.reveal(id));
  on('screenshot:folder', () => screenshots.openFolder());
  on('server:banner:set', ({ id, data }) => servers.setBanner(id, data));
  on('server:banner:pick', async ({ id }) => { const f = await platform.dialog.openFile({ title: 'Imagen del servidor', filters: [{ name: 'Imagen', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] }); if (!f) return null; const st = fs.statSync(f); if (st.size > 550 * 1024) throw new Error('La imagen debe pesar menos de 550 KB.'); const ext = path.extname(f).toLowerCase(), mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg', data = fs.readFileSync(f); const valid = mime === 'image/png' ? data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : mime === 'image/jpeg' ? data[0] === 255 && data[1] === 216 : data.subarray(0,4).toString() === 'RIFF' && data.subarray(8,12).toString() === 'WEBP'; if (!valid) throw new Error('El archivo no parece ser una imagen válida.'); return servers.setBanner(id, `data:${mime};base64,${data.toString('base64')}`); });
  on('pack:import', () => withPresence(async () => {
    const f = await platform.dialog.openFile({ title: 'Importar modpack de Modrinth', filters: [{ name: 'Modpack de Modrinth', extensions: ['mrpack'] }] });
    if (!f) return null;
    const ext = path.extname(f).toLowerCase(), name = path.basename(f, ext);
    let profile, importSummary = null;
    if (ext === '.mrpack') ({ profile, importSummary } = await mr.importPack(f, name, operationEmit));
    else throw new Error('Elige un archivo .mrpack exportado desde Modrinth.');
    const missing = importSummary?.missing || [];
    const body = importSummary
      ? `${importSummary.installed} mods instalados${importSummary.files != null ? ` · ${importSummary.files} archivos` : ''}${importSummary.optional ? ` · ${importSummary.optional} opcionales omitidos` : ''}${importSummary.duplicates ? ` · ${importSummary.duplicates} duplicados omitidos` : ''}${missing.length ? ` · ${missing.length} sin equivalente automático` : ''}.`
      : name;
    notifications.add({ title: 'Modpack importado', body, type: missing.length ? 'info' : 'download', action: { view: 'profiles' } });
    return { ...profile, importSummary };
  }));
  on('worlds:check', async ({ id }) => {
    const migratedLegacyWorldMode = profiles.migrateLegacyWorldMode(id);
    const profile = profiles.get(id), result = await worlds.check(profile);
    return { ...result, migratedLegacyWorldMode };
  });
  on('play', async ({ id, serverId, allowRecentLock }) => { profiles.migrateLegacyWorldMode(id); const p = profiles.get(id), server = serverId ? servers.forJoin(serverId) : null; discord.setGame({ preparing: true, profile: p.name, mc: p.mc }); try { return await game.play(id, notifyEvent, server, { allowRecentLock: !!allowRecentLock }); } catch (e) { discord.setGame({ preparing: false }); throw e; } });
  on('game:stop', ({ force }) => game.stop({ force: !!force }));
  on('play:state', () => game.isPlaying());
  on('game:log:tail', ({ count } = {}) => game.readLogTail(count));
  on('diagnostics:run', () => diagnostics.run());
  on('profile:resources:repair', ({ id }) => profiles.repairResources(id));
  on('mail:status', () => mail.status());
  on('mail:list', () => mail.list());
  on('mail:sync', () => mail.sync({ force: true }));
  on('mail:read', ({ id }) => mail.markRead(id));
  on('mail:remove', ({ id }) => mail.remove(id));
  on('mail:adminLogin', args => mail.adminLogin(args));
  on('mail:adminLogout', () => mail.adminLogout());
  on('mail:send', args => mail.send(args));
  on('mail:history', () => mail.history());
  on('mail:adminDelete', ({ id }) => mail.deleteSent(id));
  on('notification:list', () => notifications.list());
  on('notification:read', ({ id }) => notifications.markRead(id));
  on('notification:markAllRead', () => notifications.markAllRead());
  on('notification:remove', ({ id }) => notifications.remove(id));
  on('notification:clearRead', () => notifications.clearRead());
  on('discord:page', ({ page }) => discord.setPage(page));
  on('discord:enabled', ({ enabled }) => discord.setEnabled(enabled));
  on('discord:appId', ({ appId }) => discord.setAppId(appId));
  on('discord:status', () => discord.status());
  on('log:tail', () => log.tail(400));
  on('logs:session', () => ({ launcherFile: log.file(), launcherLines: log.tail(1200), game: game.readLogTail(1500), gameStatus: game.stats() }));
  on('logs:export', async () => {
    if (!platform.dialog.saveFile) throw new Error('La exportación de registros no está disponible en esta plataforma.');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const target = await platform.dialog.saveFile({ title: 'Exportar registros de Ruby Client', defaultPath: path.join(platform.app.downloadsDir || paths.base, `Ruby-registros-${stamp}.txt`), filters: [{ name: 'Registro de texto', extensions: ['txt'] }] });
    if (!target) return { canceled: true };
    const lines = log.tail(2000);
    fs.writeFileSync(target, [`Ruby Client ${platform.app.version}`, `Archivo de origen: ${log.file()}`, 'Registros del launcher (tokens de acceso redactados):', '', ...lines].join('\n'), { encoding: 'utf8', mode: 0o600 });
    return { canceled: false, path: target };
  });
  on('log:clear', () => { log.clear(); return true; });

  async function invoke(ch, arg) {
    if (!H[ch]) return { ok: false, error: 'Acción desconocida: ' + ch };
    try { return { ok: true, data: await H[ch](arg || {}) }; }
    catch (e) { log.error(`${ch}: ${e.stack || e.message}`); if (['java:install', 'profile:loader', 'mr:install', 'mr:pack', 'pack:import', 'server:prepare'].includes(ch)) notifications.add({ title: 'No se pudo completar la operación', body: e.message, type: 'error', action: { view: ch === 'java:install' ? 'settings' : ch === 'server:prepare' ? 'home' : 'modules' } }); return { ok: false, error: e.message, code: e.code, log: e.log || null, diagnosis: e.diagnosis || null }; }
  }
  return { invoke, channels: Object.keys(H), services: { paths, log, settings, java, accounts, versions, profiles, worlds, mr, servers, screenshots, promotions, game, diagnostics, mail, notifications, discord, shutdown: () => { mail.stopPolling(); discord.stop(); } } };
};
