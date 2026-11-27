const fs = require('fs'), path = require('path'), crypto = require('crypto');
const LOADERS = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
module.exports = function makeProfiles({ paths, settings, versions, java, worlds, log }) {
  let installFabricApi = null;
  const dir = id => paths.profileDir(id), mfile = id => path.join(dir(id), 'profile.json'), modCountCache = new Map();
  const read = id => { const f = mfile(id); try { const p = JSON.parse(fs.readFileSync(f, 'utf8')); delete p.icon; if (typeof p.shareSaves !== 'boolean') p.shareSaves = true; p.modpack = p.modpack === true; p.worldsModeExplicit = p.worldsModeExplicit === true; if (typeof p.optimizeChunks !== 'boolean') p.optimizeChunks = false; if (typeof p.lastLaunchedMc !== 'string') p.lastLaunchedMc = null; return p; } catch { throw new Error('Perfil no encontrado'); } };
  const write = p => fs.writeFileSync(mfile(p.id), JSON.stringify(p, null, 1));
  const mods = id => {
    const folder = path.join(dir(id), 'mods');
    try {
      const stamp = fs.statSync(folder).mtimeMs, cached = modCountCache.get(id);
      if (cached && cached.stamp === stamp) return cached.count;
      const count = fs.readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isFile() && /\.jar$/i.test(entry.name)).length;
      modCountCache.set(id, { stamp, count }); return count;
    } catch { modCountCache.delete(id); return 0; }
  };
  function mkdirChecked(target) {
    try {
      const st = fs.lstatSync(target);
      if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('La ruta del perfil contiene un enlace no seguro: ' + target);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      fs.mkdirSync(target);
    }
  }
  function ensureGameFolders(id, shareSaves = null) {
    fs.mkdirSync(paths.profiles, { recursive: true });
    const gameDir = dir(id); mkdirChecked(gameDir);
    for (const name of ['mods', 'config', 'resourcepacks', 'shaderpacks', 'logs', 'screenshots', 'server-resource-packs']) mkdirChecked(path.join(gameDir, name));
    const shared = shareSaves == null ? (fs.existsSync(mfile(id)) ? read(id).shareSaves !== false : true) : shareSaves !== false;
    if (worlds) worlds.ensureSaves(id, shared);
    else mkdirChecked(path.join(gameDir, 'saves'));
    return gameDir;
  }
  const chunkBackupFile = id => path.join(dir(id), '.ruby-chunk-options.json');
  function writeOptions(file, lines) {
    const temp = file + '.ruby-' + crypto.randomBytes(4).toString('hex') + '.tmp';
    try { fs.writeFileSync(temp, lines.filter(Boolean).join('\n') + '\n', 'utf8'); fs.renameSync(temp, file); }
    catch (error) { try { fs.rmSync(temp, { force: true }); } catch {} throw error; }
  }
  function applyChunkOptimization(id, enabled = true, mc = null) {
    const gameDir = dir(id), file = path.join(gameDir, 'options.txt'), backupFile = chunkBackupFile(id);
    let lines = [];
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('options.txt no es un archivo regular y seguro; no se modificó.');
      lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    let backup = null;
    try { backup = JSON.parse(fs.readFileSync(backupFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
    const keys = ['renderDistance'];
    const versionParts = String(mc || (fs.existsSync(mfile(id)) ? read(id).mc : '')).match(/^(\d+)\.(\d+)/);
    if (versionParts && (+versionParts[1] > 1 || (+versionParts[1] === 1 && +versionParts[2] >= 18))) keys.push('simulationDistance');
    const valueOf = key => { const line = lines.find(item => item.startsWith(key + ':')); return line == null ? null : line.slice(key.length + 1); };
    const set = (key, value) => { const at = lines.findIndex(item => item.startsWith(key + ':')); if (value == null) { if (at >= 0) lines.splice(at, 1); } else if (at < 0) lines.push(key + ':' + value); else lines[at] = key + ':' + value; };
    if (!enabled) {
      if (!backup || !backup.values || typeof backup.values !== 'object') return { enabled: false, changed: false };
      let changed = false;
      for (const key of Object.keys(backup.values)) {
        // Preserve a value the player changed manually after the last launch.
        if (valueOf(key) === String(backup.applied?.[key])) { set(key, backup.values[key]); changed = true; }
      }
      if (changed) writeOptions(file, lines);
      fs.rmSync(backupFile, { force: true });
      return { enabled: false, changed, restored: changed };
    }
    if (!backup || !backup.values || typeof backup.values !== 'object') {
      backup = { version: 1, createdAt: new Date().toISOString(), values: Object.fromEntries(keys.map(key => [key, valueOf(key)])), applied: {} };
      fs.writeFileSync(backupFile, JSON.stringify(backup, null, 1), 'utf8');
    }
    const targets = { renderDistance: '8', simulationDistance: '6' };
    let changed = false;
    for (const key of keys) {
      const current = valueOf(key), target = targets[key];
      if (current !== target) { set(key, target); changed = true; }
      backup.applied[key] = target;
    }
    if (changed) writeOptions(file, lines);
    fs.writeFileSync(backupFile, JSON.stringify(backup, null, 1), 'utf8');
    return { enabled: true, changed, renderDistance: 8, simulationDistance: keys.includes('simulationDistance') ? 6 : null };
  }
  function unlinkSavesLink(id) {
    const saves = path.join(dir(id), 'saves');
    try {
      if (fs.lstatSync(saves).isSymbolicLink()) {
        if (process.platform === 'win32') fs.rmdirSync(saves); else fs.unlinkSync(saves);
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  function repairResources(id, { safeGraphics = false } = {}) {
    const gameDir = ensureGameFolders(id), now = new Date().toISOString().replace(/[:.]/g, '-');
    const xtlDir = path.join(gameDir, '.xtl'); if (!fs.existsSync(xtlDir)) fs.mkdirSync(xtlDir); else mkdirChecked(xtlDir);
    const quarantineRoot = path.join(xtlDir, 'quarantine'); if (!fs.existsSync(quarantineRoot)) fs.mkdirSync(quarantineRoot); else mkdirChecked(quarantineRoot);
    const sources = ['resourcepacks', 'shaderpacks'].map(name => {
      const source = path.join(gameDir, name), st = fs.lstatSync(source);
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('La carpeta ' + name + ' no es una carpeta segura del perfil; no se modificó.');
      return { name, source, hasFiles: fs.readdirSync(source).length > 0 };
    });
    const options = path.join(gameDir, 'options.txt');
    let lines = [];
    if (fs.existsSync(options)) {
      const st = fs.lstatSync(options); if (!st.isFile() || st.isSymbolicLink()) throw new Error('options.txt no es un archivo seguro del perfil; no se modificó.');
      lines = fs.readFileSync(options, 'utf8').split(/\r?\n/).filter(Boolean);
    }
    const quarantine = path.join(quarantineRoot, 'resources-' + now + '-' + crypto.randomBytes(3).toString('hex')); fs.mkdirSync(quarantine);
    const moved = [], backup = path.join(quarantine, 'options.txt');
    let temp = null;
    try {
      if (fs.existsSync(options)) fs.copyFileSync(options, backup);
      for (const { name, source, hasFiles } of sources) {
        if (!hasFiles) continue;
        const destination = path.join(quarantine, name);
        fs.renameSync(source, destination); moved.push({ name, source, destination }); fs.mkdirSync(source);
      }
      const safe = { resourcePacks: '["vanilla"]', incompatibleResourcePacks: '[]', shaderPack: 'OFF' };
      if (safeGraphics) Object.assign(safe, { fullscreen: 'false', exclusiveFullscreen: 'false', maxFps: '240', enableVsync: 'false', renderDistance: '8', simulationDistance: '5', mipmapLevels: '0', clouds: 'off', graphics: 'fast' });
      for (const [key, value] of Object.entries(safe)) {
        const i = lines.findIndex(line => line.startsWith(key + ':'));
        if (i < 0) lines.push(key + ':' + value); else lines[i] = key + ':' + value;
      }
      temp = options + '.xtl-' + crypto.randomBytes(4).toString('hex') + '.tmp';
      fs.writeFileSync(temp, lines.join('\n') + '\n', 'utf8');
      fs.renameSync(temp, options); temp = null;
    } catch (error) {
      if (temp) try { fs.rmSync(temp, { force: true }); } catch {}
      let rollbackFailed = false;
      for (const entry of moved.reverse()) {
        try { fs.rmSync(entry.source, { recursive: true, force: true }); fs.renameSync(entry.destination, entry.source); }
        catch { rollbackFailed = true; }
      }
      if (!rollbackFailed) try { fs.rmSync(quarantine, { recursive: true, force: true }); } catch {}
      else error.message += ' Los archivos que no se pudieron restaurar siguen protegidos en ' + quarantine;
      throw error;
    }
    return { profileId: id, moved: moved.map(entry => entry.name), backup: fs.existsSync(backup) ? backup : null, quarantine: moved.length || fs.existsSync(backup) ? quarantine : null, safeGraphics: !!safeGraphics };
  }
  const bad = m => { throw new Error(m); };
  function clean(o, base = {}) {
    const p = { ...base };
    if (o.name != null) { const n = String(o.name).trim().slice(0, 40); if (!n) bad('El perfil necesita un nombre'); p.name = n; }
    if (o.ram != null) { const v = Math.round(+o.ram); if (Number.isNaN(v) || (v !== 0 && (v < 512 || v > settings.get().maxRam))) bad('Memoria fuera de rango'); p.ram = v; }
    if (o.java != null) { const j = String(o.java); if (j.length > 500) bad('Java no válido'); p.java = j; }
    if (o.resW != null) p.resW = Math.max(0, Math.min(7680, Math.round(+o.resW) || 0));
    if (o.resH != null) p.resH = Math.max(0, Math.min(4320, Math.round(+o.resH) || 0));
    if (o.jvm != null) p.jvm = String(o.jvm).slice(0, 500);
    if (typeof o.shareSaves === 'boolean') p.shareSaves = o.shareSaves;
    if (typeof o.modpack === 'boolean') p.modpack = o.modpack;
    if (typeof o.optimizeChunks === 'boolean') p.optimizeChunks = o.optimizeChunks;
    if (typeof o.worldsModeExplicit === 'boolean') p.worldsModeExplicit = o.worldsModeExplicit;
    const eventServerId = o.eventServerId ?? p.eventServerId;
    if (eventServerId != null) {
      if (!/^featured-[a-z0-9-]{3,48}$/.test(String(eventServerId))) bad('Servidor del perfil de evento no válido');
      p.eventServerId = String(eventServerId);
    }
    const eventPackVersion = o.eventPackVersion ?? p.eventPackVersion;
    if (eventPackVersion != null) {
      if (!/^[A-Za-z0-9._-]{1,80}$/.test(String(eventPackVersion))) bad('Versión del pack de evento no válida');
      p.eventPackVersion = String(eventPackVersion);
    }
    const eventPackSha256 = o.eventPackSha256 ?? p.eventPackSha256;
    if (eventPackSha256 != null) {
      if (!/^[a-f\d]{64}$/i.test(String(eventPackSha256))) bad('Hash del pack de evento no válido');
      p.eventPackSha256 = String(eventPackSha256).toLowerCase();
    }
    if (typeof p.shareSaves !== 'boolean') p.shareSaves = true;
    if (typeof p.optimizeChunks !== 'boolean') p.optimizeChunks = false;
    if (typeof p.lastLaunchedMc !== 'string') p.lastLaunchedMc = null;
    delete p.icon;
    return p;
  }
  const pub = p => ({ ...p, mods: mods(p.id) });
  const get = id => read(id);
  const listAll = () => !fs.existsSync(paths.profiles) ? [] : fs.readdirSync(paths.profiles).filter(d => fs.existsSync(path.join(paths.profiles, d, 'profile.json'))).map(d => pub(read(d))).sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || a.name.localeCompare(b.name));
  async function create(o, emit) {
    const loader = o.loader || 'vanilla'; if (!LOADERS.includes(loader)) bad('Cargador no válido');
    if (!(await versions.has(o.mc))) bad('Versión de Minecraft no válida: ' + o.mc);
    const entry = await versions.entry(o.mc), id = 'p_' + crypto.randomBytes(4).toString('hex'), d = dir(id);
    const base = clean({ name: o.name || 'Mi perfil', ram: o.ram || 0, java: o.java || 'auto', resW: o.resW || 0, resH: o.resH || 0, jvm: o.jvm || '', eventServerId: o.eventServerId, eventPackVersion: o.eventPackVersion, eventPackSha256: o.eventPackSha256 },
      { id, mc: o.mc, vtype: entry.type, loader, loaderVersion: null, custom: null, created: Date.now(), lastPlayed: 0, shareSaves: o.shareSaves !== false, modpack: o.modpack === true, optimizeChunks: o.optimizeChunks === true, worldsModeExplicit: o.worldsModeExplicit === true || o.shareSaves === false, lastLaunchedMc: null });
    ensureGameFolders(id, base.shareSaves);
    let fabricApi = null;
    try {
      const javaPath = await java.resolve(await versions.javaMajor(o.mc), 'auto', emit);
      const r = await versions.installLoader({ mc: o.mc, loader, loaderVersion: o.loaderVersion, javaPath, emit });
      Object.assign(base, { custom: r.custom, loaderVersion: r.loaderVersion }); write(base);
      // The profile is already on disk so the Modrinth installer can validate
      // the exact Minecraft/loader pair. Imported modpacks own their dependency
      // list and must never get an extra copy of Fabric API.
      applyChunkOptimization(id, base.optimizeChunks, base.mc);
    } catch (e) { unlinkSavesLink(id); fs.rmSync(d, { recursive: true, force: true }); throw e; }
    if (loader === 'fabric' && !base.modpack) {
      try {
        const files = installFabricApi ? await installFabricApi(id, emit) : [];
        fabricApi = { installed: true, files };
      } catch (error) {
        fabricApi = { installed: false, error: String(error.message || error).slice(0, 300) };
        log.warn(`La instancia Fabric ${base.name} se creó, pero Fabric API no pudo instalarse automáticamente: ${fabricApi.error}`);
      }
    }
    if (!settings.get().activeProfile) settings.set({ activeProfile: id });
    log.info(`Perfil creado: ${base.name} (${o.mc} ${loader})`); return { ...pub(base), ...(fabricApi ? { fabricApi } : {}) };
  }
  const update = (id, patch) => {
    const before = read(id), p = clean(patch, before);
    if (p.shareSaves !== before.shareSaves && worlds) { worlds.setMode(id, p.shareSaves); p.worldsModeExplicit = true; }
    if (p.optimizeChunks !== before.optimizeChunks) applyChunkOptimization(id, p.optimizeChunks, p.mc);
    write(p); return pub(p);
  };
  function migrateLegacyWorldMode(id) {
    const profile = read(id);
    if (profile.shareSaves !== false || profile.modpack || profile.worldsModeExplicit) return false;
    if (worlds) worlds.setMode(id, true);
    profile.shareSaves = true; write(profile);
    log.info(`Se migró el perfil antiguo ${profile.name} a mundos compartidos para Minecraft ${profile.mc}, sin separar por cargador.`);
    return true;
  }
  function duplicate(id) {
    const p = read(id), nid = 'p_' + crypto.randomBytes(4).toString('hex');
    fs.cpSync(dir(id), dir(nid), { recursive: true, filter: source => p.shareSaves === false || path.resolve(source) !== path.resolve(path.join(dir(id), 'saves')) });
    const n = { ...p, id: nid, name: (p.name + ' (copia)').slice(0, 40), created: Date.now(), lastPlayed: 0, lastLaunchedMc: null };
    try { ensureGameFolders(nid, n.shareSaves); write(n); }
    catch (error) { unlinkSavesLink(nid); fs.rmSync(dir(nid), { recursive: true, force: true }); throw error; }
    return pub(n);
  }
  async function remove(id) {
    const profile = read(id), target = dir(id), parent = path.resolve(paths.profiles);
    let stat; try { stat = fs.lstatSync(target); } catch (error) { if (error.code === 'ENOENT') throw new Error('La carpeta de esta instancia ya no existe. Actualiza la lista de instancias.'); throw error; }
    if (!stat.isDirectory() || stat.isSymbolicLink() || !path.resolve(target).startsWith(parent + path.sep)) throw new Error('La carpeta de la instancia no es segura; Ruby no eliminó ningún archivo.');
    worlds?.release?.(id);
    unlinkSavesLink(id);
    try { await fs.promises.rm(target, { recursive: true, force: false, maxRetries: 10, retryDelay: 200 }); }
    catch (error) { throw new Error(`No se pudo borrar por completo la carpeta de la instancia. Cierra archivos o ventanas que estén usando sus datos y vuelve a intentarlo. Ruta: ${target}. ${error.message}`); }
    if (fs.existsSync(target)) throw new Error(`Quedaron archivos bloqueados en la instancia. Cierra cualquier programa que los esté usando y vuelve a intentar. Ruta: ${target}`);
    modCountCache.delete(id);
    let cleanupWarning = '';
    if (profile.custom && !listAll().some(other => other.custom === profile.custom)) {
      try { versions.removeCustomVersion?.(profile.custom, profile.loader); }
      catch (error) { cleanupWarning = `La instancia se borró, pero quedó un archivo compartido del cargador: ${error.message}`; log.warn(cleanupWarning); }
    }
    if (settings.get().activeProfile === id) settings.set({ activeProfile: (listAll()[0] || {}).id || '' });
    log.info(`Instancia eliminada: ${profile.name} (${target})`);
    return { removed: true, cleanupWarning };
  }
  async function setLoader(id, loader, emit) {
    if (!LOADERS.includes(loader)) bad('Cargador no válido'); const p = read(id);
    const javaPath = await java.resolve(await versions.javaMajor(p.mc), 'auto', emit);
    const r = await versions.installLoader({ mc: p.mc, loader, javaPath, emit }); Object.assign(p, { loader, custom: r.custom, loaderVersion: r.loaderVersion }); write(p); return pub(p);
  }
  const touch = (id, mc = null) => { const p = read(id); p.lastPlayed = Date.now(); if (mc) p.lastLaunchedMc = String(mc); write(p); };
  const setFabricApiInstaller = installer => { installFabricApi = typeof installer === 'function' ? installer : null; };
  return { list: listAll, get, create, update, duplicate, remove, setLoader, touch, dir, ensureGameFolders, applyChunkOptimization, setFabricApiInstaller, repairResources, migrateLegacyWorldMode, LOADERS };
};
