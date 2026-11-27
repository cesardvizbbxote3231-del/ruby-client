const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process'), readTail = require('./read-tail');
const { analyzeCrash, isNativeAccessViolation } = require('./crash-diagnosis');
const { libraryAllowed, platformInfo } = require('./versions');
// Keep the JVM launch flags small and broadly supported across Java 8–25.
const JVM_PRESET = ['-XX:+UseG1GC', '-XX:+ParallelRefProcEnabled', '-XX:MaxGCPauseMillis=200'];
const STEPS = ['account', 'profile', 'java', 'files', 'args', 'launch'];
const STARTUP_STABILITY_MS = 12000;
function installManifestRuleMatcher(client, features = {}, platform = platformInfo()) {
  const handler = client && client.handler;
  if (!handler || typeof handler.parseRule !== 'function') return false;
  // MCLC 3.18's parser mishandles multi-rule libraries and ignores `arch` and
  // `features`. Replace only this launcher's handler instance with Mojang's
  // ordered allow/disallow semantics; no global prototype or package patch.
  handler.parseRule = library => !libraryAllowed(library, features, platform);
  return true;
}
function isolateNativeDirectory(client, nativeDir) {
  const handler = client && client.handler;
  if (!handler || typeof handler.getNatives !== 'function') return false;
  const getNatives = handler.getNatives;
  // MCLC 3.18 uses cwd as the native path on some versions. Preserve its
  // archive extraction behavior, then return this launch's private directory
  // without changing the process working directory used by mods and logs.
  handler.getNatives = async function (...args) {
    await getNatives.apply(this, args);
    return path.resolve(nativeDir);
  };
  return true;
}
const QUICK_PLAY_FLAGS = new Set(['--quickPlayPath', '--quickPlaySingleplayer', '--quickPlayMultiplayer', '--quickPlayRealms']);
const QUICK_PLAY_TYPES = { singleplayer: '--quickPlaySingleplayer', multiplayer: '--quickPlayMultiplayer', realms: '--quickPlayRealms' };
function stripQuickPlayManifestEntry(value) {
  if (typeof value === 'string' && /\$\{quickPlay(?:Path|Singleplayer|Multiplayer|Realms)\}/i.test(value)) return true;
  const values = value && typeof value === 'object' ? (Array.isArray(value.value) ? value.value : [value.value]) : [value];
  return values.some(item => typeof item === 'string' && QUICK_PLAY_FLAGS.has(item)) || !!(value && typeof value === 'object' && value.rules && JSON.stringify(value.rules).includes('quick_play'));
}
function normalizeLaunchArguments(args, quickPlay = null) {
  const source = Array.isArray(args) ? args : [], clean = [];
  for (let i = 0; i < source.length; i++) {
    const arg = source[i];
    if (typeof arg === 'string' && QUICK_PLAY_FLAGS.has(arg)) { if (i + 1 < source.length && typeof source[i + 1] === 'string' && !source[i + 1].startsWith('--')) i++; continue; }
    if (stripQuickPlayManifestEntry(arg)) continue;
    if (typeof arg !== 'string') { if (arg != null) clean.push(arg); continue; }
    if (!arg.trim()) continue;
    clean.push(arg);
  }
  const type = quickPlay && QUICK_PLAY_TYPES[quickPlay.type], identifier = String(quickPlay?.identifier || '').trim();
  if (type && identifier && !identifier.startsWith('--')) clean.push(type, identifier);
  return clean;
}
function installQuickPlayGuard(client, quickPlay = null) {
  const handler = client && client.handler;
  if (!handler || typeof handler.getLaunchOptions !== 'function') return false;
  const getLaunchOptions = handler.getLaunchOptions;
  handler.getLaunchOptions = async function (...args) {
    return normalizeLaunchArguments(await getLaunchOptions.apply(this, args), quickPlay);
  };
  if (typeof client.startMinecraft === 'function') {
    const startMinecraft = client.startMinecraft;
    client.startMinecraft = function (args, ...rest) { return startMinecraft.call(this, normalizeLaunchArguments(args, quickPlay), ...rest); };
  }
  return true;
}
function withNativeAccess(javaMajor, args) {
  const list = Array.isArray(args) ? args : [];
  return Number(javaMajor) >= 21 && !list.some(x => String(x).startsWith('--enable-native-access'))
    ? ['--enable-native-access=ALL-UNNAMED', ...list] : list;
}
function withMinecraftRuntimeFix(mcVersion, javaMajor, args) {
  const list = Array.isArray(args) ? [...args] : [];
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(mcVersion || ''));
  const modern26 = !!match && (Number(match[1]) > 26 || (Number(match[1]) === 26 && Number(match[2]) >= 3));
  // Minecraft 26.3+ needs the larger JVM stack shadow area on Windows. Without
  // this Mojang launcher default, the JVM can access-violate while loading fonts
  // (often immediately after Unifont), before Minecraft can write a crash report.
  if (modern26 && Number(javaMajor) >= 25) {
    for (let i = list.length - 1; i >= 0; i--) if (/^-XX:StackShadowPages(?:=|$)/i.test(String(list[i]))) list.splice(i, 1);
    list.unshift('-XX:StackShadowPages=32');
  }
  return list;
}
function setWindowsDisplayPreferences(gameDir, gameLog, log) {
  if (process.platform !== 'win32') return false;
  const file = path.join(gameDir, 'options.txt');
  let raw = '';
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('options.txt no es un archivo normal');
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') { log.warn('No se cambiaron las opciones de pantalla: ' + error.message); return false; }
  }
  const newline = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw ? raw.split(/\r?\n/) : [];
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  // Keep the user's exclusive-fullscreen preference intact. VSync remains off
  // on Windows so the display refresh rate does not silently cap the FPS.
  const wanted = { enableVsync: 'false' };
  let changed = false;
  for (const [key, value] of Object.entries(wanted)) {
    const matches = [];
    for (let index = 0; index < lines.length; index++) if (lines[index].startsWith(key + ':')) matches.push(index);
    if (matches.length && matches.every(index => lines[index] === key + ':' + value)) continue;
    if (matches.length) for (const index of matches) lines[index] = key + ':' + value;
    else lines.push(key + ':' + value);
    changed = true;
  }
  if (!changed) return false;
  const temp = file + '.ruby-' + crypto.randomBytes(4).toString('hex') + '.tmp';
  try {
    fs.writeFileSync(temp, lines.join(newline) + newline, 'utf8');
    try { fs.renameSync(temp, file); }
    catch { fs.copyFileSync(temp, file); fs.rmSync(temp, { force: true }); }
    const note = `Ruby: en Windows se desactivo VSync para evitar limitar FPS al refresco del monitor; la preferencia de pantalla completa exclusiva y el limite manual del usuario se conservan.\n`;
    try { fs.appendFileSync(gameLog, note, 'utf8'); } catch {}
    log.info('Minecraft en Windows: VSync desactivado; la pantalla completa exclusiva y el limite manual de FPS se conservan.');
    return true;
  } catch (error) {
    try { fs.rmSync(temp, { force: true }); } catch {}
    log.warn('No se pudieron ajustar las opciones de pantalla; se conserva options.txt: ' + error.message);
    return false;
  }
}
function repairFlashbackEncoderConfig(gameDir, gameLog, log) {
  const file = path.join(gameDir, 'config', 'flashback', 'flashback.json');
  let stat, config, raw;
  try {
    stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) return null;
    raw = fs.readFileSync(file, 'utf8');
    config = JSON.parse(raw);
  } catch (error) {
    if (error.code !== 'ENOENT') log.warn('No se pudo revisar la configuración de Flashback: ' + error.message);
    return null;
  }
  const internalExport = config && typeof config === 'object' && !Array.isArray(config) ? config.internalExport : null;
  if (!internalExport || typeof internalExport !== 'object' || Array.isArray(internalExport) || !Array.isArray(internalExport.selectedVideoEncoder)) return null;

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = file + '.ruby-backup-' + stamp;
  const temp = file + '.ruby-' + crypto.randomBytes(4).toString('hex') + '.tmp';
  const newline = raw.includes('\r\n') ? '\r\n' : '\n';
  delete internalExport.selectedVideoEncoder;
  try {
    fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
    fs.writeFileSync(temp, JSON.stringify(config, null, 2) + newline, { encoding: 'utf8', flag: 'wx' });
    try { fs.renameSync(temp, file); }
    catch {
      // On filesystems that do not replace an existing file with rename, swap
      // through the recoverable backup and restore it if the final move fails.
      const parked = file + '.ruby-invalid-' + stamp;
      fs.renameSync(file, parked);
      try { fs.renameSync(temp, file); }
      catch (error) { try { fs.renameSync(parked, file); } catch { try { fs.copyFileSync(backup, file, fs.constants.COPYFILE_EXCL); } catch {} } throw error; }
      try { fs.rmSync(parked, { force: true }); } catch {}
    }
    const note = 'Ruby reparó Flashback: selectedVideoEncoder tenía un tipo JSON inválido; el ajuste se regenerará con el valor predeterminado. Copia anterior: ' + path.basename(backup) + '\n';
    try { fs.appendFileSync(gameLog, note, 'utf8'); } catch {}
    log.warn(note.trim());
    return backup;
  } catch (error) {
    try { fs.rmSync(temp, { force: true }); } catch {}
    log.warn('No se pudo reparar la configuración de Flashback; se conserva el original: ' + error.message);
    return null;
  }
}
function readGameVideoPreferences(gameDir) {
  try {
    const file = path.join(gameDir, 'options.txt'), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return { maxFps: null, vsync: null, fullscreen: false };
    const values = Object.create(null);
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^(maxFps|enableVsync|fullscreen):\s*(.*?)\s*$/i.exec(line);
      if (match) values[match[1].toLowerCase()] = match[2].toLowerCase();
    }
    const cap = Number(values.maxfps);
    return {
      maxFps: Number.isFinite(cap) && cap > 0 ? cap : values.maxfps === '0' ? 0 : null,
      vsync: values.enablevsync === 'true' ? true : values.enablevsync === 'false' ? false : null,
      fullscreen: values.fullscreen === 'true'
    };
  } catch { return { maxFps: null, vsync: null, fullscreen: false }; }
}
function inspectRenderMods(modsDir) {
  let names = [];
  try {
    const stat = fs.lstatSync(modsDir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return { renderers: [], conflict: null };
    names = fs.readdirSync(modsDir).filter(name => /\.jar$/i.test(name));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('No se pudo comprobar la compatibilidad de los mods gráficos: ' + error.message);
  }
  const patterns = {
    sodium: /^sodium-(?:(?:fabric|neoforge|forge)-)?(?:mc)?\d/i,
    iris: /^iris-(?:(?:fabric|neoforge|forge)-)?(?:mc)?\d/i,
    embeddium: /^embeddium-(?:(?:fabric|neoforge|forge)-)?(?:mc)?\d/i,
    rubidium: /^rubidium-(?:(?:fabric|neoforge|forge)-)?(?:mc)?\d/i,
    oculus: /^oculus-(?:(?:fabric|neoforge|forge)-)?(?:mc)?\d/i,
    optifine: /^optifine[_-](?:mc)?\d/i
  };
  const found = Object.fromEntries(Object.entries(patterns).map(([family, pattern]) => [family, names.filter(name => pattern.test(name))]));
  const conflicts = [];
  const addPair = (left, right) => {
    for (const a of found[left]) for (const b of found[right]) conflicts.push(`${a} + ${b}`);
  };
  for (const family of Object.keys(found)) if (found[family].length > 1) {
    for (let i = 1; i < found[family].length; i++) conflicts.push(`${found[family][0]} + ${found[family][i]}`);
  }
  addPair('sodium', 'embeddium'); addPair('sodium', 'rubidium'); addPair('sodium', 'oculus');
  addPair('embeddium', 'rubidium'); addPair('iris', 'oculus');
  for (const family of ['sodium', 'iris', 'embeddium', 'rubidium', 'oculus']) addPair('optifine', family);
  const renderers = Object.entries(found).filter(([, files]) => files.length).map(([family]) => family);
  return { renderers, conflict: conflicts.length ? [...new Set(conflicts)] : null };
}
function createVerifiedFileCache(root, cacheDir, log) {
  const rootPath = path.resolve(root), file = path.join(cacheDir, 'ruby-verified-files-v1.json'), records = new Map();
  const maxRecords = 50000, maxAge = 30 * 24 * 60 * 60 * 1000;
  let loaded = null, dirty = false, saveTimer = null, saving = false;
  const keyFor = target => {
    const relative = path.relative(rootPath, path.resolve(target));
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return null;
    return relative.split(path.sep).join('/');
  };
  async function load() {
    if (!loaded) loaded = (async () => {
      try {
        const stat = await fs.promises.stat(file);
        if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return;
        const parsed = JSON.parse(await fs.promises.readFile(file, 'utf8'));
        if (parsed?.version !== 1 || !parsed.files || typeof parsed.files !== 'object') return;
        const now = Date.now();
        for (const [key, value] of Object.entries(parsed.files)) {
          if (records.size >= maxRecords) break;
          if (!/^[a-f0-9]{40}$/i.test(value?.hash || '') || !Number.isFinite(value.size) || !Number.isFinite(value.mtime) || !Number.isFinite(value.checked) || now - value.checked > maxAge) continue;
          if (key.startsWith('../') || path.isAbsolute(key)) continue;
          records.set(key, { hash: value.hash.toLowerCase(), size: value.size, mtime: value.mtime, checked: value.checked });
        }
      } catch {}
    })();
    return loaded;
  }
  async function save() {
    if (saving || !dirty) return;
    saving = true; dirty = false;
    try {
      await fs.promises.mkdir(cacheDir, { recursive: true });
      const now = Date.now();
      for (const [key, value] of records) if (now - value.checked > maxAge) records.delete(key);
      if (records.size > maxRecords) {
        const keep = [...records.entries()].sort((a, b) => b[1].checked - a[1].checked).slice(0, maxRecords);
        records.clear(); for (const [key, value] of keep) records.set(key, value);
      }
      const temp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
      const payload = JSON.stringify({ version: 1, files: Object.fromEntries(records) });
      await fs.promises.writeFile(temp, payload, 'utf8');
      try { await fs.promises.rename(temp, file); }
      catch { await fs.promises.writeFile(file, payload, 'utf8'); await fs.promises.rm(temp, { force: true }); }
    } catch (error) { log.warn('No se pudo guardar la caché de integridad de archivos de Minecraft: ' + error.message); }
    finally { saving = false; if (dirty) scheduleSave(); }
  }
  function scheduleSave() {
    dirty = true;
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; void save(); }, 2500);
    saveTimer.unref?.();
  }
  function attach(handler) {
    if (!handler || typeof handler.checkSum !== 'function') return false;
    const original = handler.checkSum.bind(handler);
    handler.checkSum = async (hash, target) => {
      const key = keyFor(target);
      if (!key) return original(hash, target);
      let stat;
      try { stat = await fs.promises.stat(target); } catch { return original(hash, target); }
      if (!stat.isFile()) return original(hash, target);
      await load();
      const expected = String(hash || '').toLowerCase(), record = records.get(key), now = Date.now();
      if (record && record.hash === expected && record.size === stat.size && record.mtime === stat.mtimeMs && now - record.checked <= maxAge) return true;
      const valid = await original(hash, target);
      if (valid && /^[a-f0-9]{40}$/i.test(expected)) { records.set(key, { hash: expected, size: stat.size, mtime: stat.mtimeMs, checked: now }); scheduleSave(); }
      else records.delete(key);
      return valid;
    };
    return true;
  }
  return { attach, flush: save };
}
module.exports = function makeGame({ paths, settings, accounts, profiles, versions, java, log, Client, modrinth, worlds, startupStabilityMs = STARTUP_STABILITY_MS }) {
  let playing = false;
  let runningProc = null, runningProfileId = null;
  let maintenanceTimer = null;
  const maintenanceQueue = [];
  const metrics = { profileId: null, javaPath: null, nativeDir: null, pid: null, launchingAt: null, gameStartedAt: null, lastStartupMs: null, lastError: null, lastDiagnosis: null };
  const verifiedFileCache = createVerifiedFileCache(paths.root, paths.cache, log);
  function runIdleMaintenance() {
    maintenanceTimer = null;
    if (playing) {
      maintenanceTimer = setTimeout(runIdleMaintenance, 30000);
      maintenanceTimer.unref?.();
      return;
    }
    const tasks = maintenanceQueue.splice(0);
    for (const pending of tasks) Promise.resolve().then(pending).catch(error => log.warn('No se pudo completar el mantenimiento posterior al juego: ' + error.message));
  }
  function scheduleIdleMaintenance(task) {
    maintenanceQueue.push(task);
    if (maintenanceTimer) clearTimeout(maintenanceTimer);
    maintenanceTimer = setTimeout(runIdleMaintenance, 30000);
    maintenanceTimer.unref?.();
  }
  async function pruneSessionLogs(activeLog) {
    try {
      const entries = await fs.promises.readdir(paths.logs, { withFileTypes: true });
      const logs = (await Promise.all(entries.filter(entry => entry.isFile() && /^game-run-.*\.log$/i.test(entry.name))
        .map(async entry => {
          const file = path.join(paths.logs, entry.name), stat = await fs.promises.stat(file);
          return { file, time: stat.mtimeMs };
        }))).sort((a, b) => b.time - a.time);
      const activePath = activeLog ? path.resolve(activeLog) : null;
      await Promise.all(logs.slice(50).filter(item => path.resolve(item.file) !== activePath).map(item =>
        fs.promises.rm(item.file, { force: true }).catch(error => log.warn('No se pudo depurar un registro anterior: ' + error.message))));
    } catch (error) { if (error.code !== 'ENOENT') log.warn('No se pudieron depurar registros anteriores: ' + error.message); }
  }
  const redact = value => String(value).replace(/(--accessToken(?:=|\s+))\S+/gi, '$1[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED JWT]')
    .replace(/((?:access[_-]?token|refresh[_-]?token)\s*[:=]\s*["']?)[^\s,"']+/gi, '$1[REDACTED]');
  function prepareNativeDirectory(profileId, versionId) {
    const profileDir = profiles.dir(profileId);
    const ensureOwnedDir = target => {
      try {
        const stat = fs.lstatSync(target);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('La ruta de nativos contiene un enlace o no es un directorio seguro: ' + target);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        fs.mkdirSync(target);
      }
    };
    ensureOwnedDir(profileDir);
    const xtlDir = path.join(profileDir, '.xtl'); ensureOwnedDir(xtlDir);
    const base = path.join(xtlDir, 'natives'); ensureOwnedDir(base);
    const safeVersion = String(versionId).replace(/[^a-z0-9._-]/gi, '_').slice(0, 90) || 'minecraft';
    const nonce = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const nativeDir = path.join(base, `xtl-native-${safeVersion}-${process.platform}-${process.arch}-${nonce}`);
    fs.mkdirSync(nativeDir, { recursive: false });
    // Keep setup on the launch path cheap. Old Ruby-owned native folders are
    // pruned asynchronously after this game exits, never while Minecraft boots.
    return nativeDir;
  }
  async function pruneNativeDirectories(base) {
    try {
      const entries = await fs.promises.readdir(base, { withFileTypes: true });
      const dirs = (await Promise.all(entries.filter(entry => /^xtl-native-/i.test(entry.name) && entry.isDirectory())
        .map(async entry => {
          const target = path.join(base, entry.name), stat = await fs.promises.lstat(target);
          return stat.isDirectory() && !stat.isSymbolicLink() ? { target, time: stat.mtimeMs } : null;
        }))).filter(Boolean).sort((a, b) => b.time - a.time);
      await Promise.all(dirs.slice(4).map(item => fs.promises.rm(item.target, { recursive: true, force: true }).catch(error => {
        log.warn('No se pudo limpiar un directorio nativo anterior: ' + error.message);
      })));
    } catch (error) { if (error.code !== 'ENOENT') log.warn('No se pudieron revisar los nativos anteriores: ' + error.message); }
  }
  function removeNativeDirectory(nativeDir) {
    if (!nativeDir) return;
    const base = path.dirname(nativeDir);
    void fs.promises.rm(nativeDir, { recursive: true, force: true }).catch(error => {
      log.warn('Los nativos de esta sesión quedaron pendientes de limpieza porque están en uso: ' + error.message);
    }).finally(() => { scheduleIdleMaintenance(() => pruneNativeDirectories(base)); });
  }
  function ensureSkinDirectory(target) {
    try {
      const stat = fs.lstatSync(target);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('La carpeta de skins offline no es segura: ' + target);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      fs.mkdirSync(target);
    }
  }
  function configureSkinLoader(gameDir, offline) {
    const root = path.join(gameDir, 'CustomSkinLoader');
    ensureSkinDirectory(root);
    const file = path.join(root, 'CustomSkinLoader.json');
    let config = { version: '15.1', buildNumber: 41, loadlist: [
      { name: 'GameProfile', type: 'GameProfile' },
      { name: 'Mojang', type: 'MojangAPI', apiRoot: 'https://api.mojang.com/', sessionRoot: 'https://sessionserver.mojang.com/' },
      { name: 'LocalSkin', type: 'Legacy', checkPNG: false, skin: 'LocalSkin/skins/{USERNAME}.png', model: 'auto', cape: 'LocalSkin/capes/{USERNAME}.png', elytra: 'LocalSkin/elytras/{USERNAME}.png' }
    ] };
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('La configuración de CustomSkinLoader no es un archivo seguro.');
      try { config = JSON.parse(fs.readFileSync(file, 'utf8')); }
      catch (error) {
        const backup = file + '.ruby-backup-' + Date.now();
        fs.copyFileSync(file, backup);
        log.warn('La configuración de CustomSkinLoader no era JSON válido; se guardó una copia en ' + backup + ' y se regeneró para priorizar la skin local.');
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!config || typeof config !== 'object' || Array.isArray(config)) config = { version: '15.1', buildNumber: 41, loadlist: [] };
    const source = Array.isArray(config.loadlist) ? config.loadlist.filter(item => item && typeof item === 'object' && !Array.isArray(item)) : [];
    const local = { name: 'LocalSkin', type: 'Legacy', checkPNG: false, skin: 'LocalSkin/skins/{USERNAME}.png', model: 'auto', cape: 'LocalSkin/capes/{USERNAME}.png', elytra: 'LocalSkin/elytras/{USERNAME}.png' };
    let loadlist = source.filter(item => String(item.name || '').toLowerCase() !== 'localskin');
    if (!loadlist.some(item => String(item.name || '').toLowerCase() === 'gameprofile')) loadlist.unshift({ name: 'GameProfile', type: 'GameProfile' });
    if (!loadlist.some(item => String(item.name || '').toLowerCase() === 'mojang')) loadlist.push({ name: 'Mojang', type: 'MojangAPI', apiRoot: 'https://api.mojang.com/', sessionRoot: 'https://sessionserver.mojang.com/' });
    // Mojang may return an unrelated premium account when an offline username
    // happens to exist. Prioritize the exact local PNG only for offline auth;
    // keep online providers ahead of LocalSkin for Microsoft accounts.
    loadlist = offline ? [local, ...loadlist] : [...loadlist, local];
    config.loadlist = loadlist;
    if (config.enableLocalProfileCache == null) config.enableLocalProfileCache = false;
    const temp = file + '.ruby-' + crypto.randomBytes(4).toString('hex') + '.tmp';
    try { fs.writeFileSync(temp, JSON.stringify(config, null, 2), { mode: 0o600 }); fs.renameSync(temp, file); }
    catch (error) { try { fs.rmSync(temp, { force: true }); } catch {} throw new Error('No se pudo priorizar la skin local en CustomSkinLoader: ' + error.message); }
  }
  async function prepareOfflineSkin(profileId, profile, account, gameDir, emit) {
    if (account.type !== 'offline') return null;
    const skin = await accounts.skin(account.id), root = path.join(gameDir, 'CustomSkinLoader');
    ensureSkinDirectory(root);
    configureSkinLoader(gameDir, true);
    const localRoot = path.join(root, 'LocalSkin'); ensureSkinDirectory(localRoot);
    const skinDir = path.join(localRoot, 'skins'); ensureSkinDirectory(skinDir);
    const marker = path.join(root, '.ruby-client-managed-skins.json');
    let managed = {};
    try { const value = JSON.parse(fs.readFileSync(marker, 'utf8')); if (value && typeof value === 'object' && !Array.isArray(value)) managed = value; } catch {}
    const previous = managed[account.id], username = String(account.name || '');
    if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) throw new Error('El nombre de la cuenta offline no es válido para sincronizar su skin.');
    const filename = username + '.png', dest = path.join(skinDir, filename);
    const removeManagedSkin = record => {
      if (!record || typeof record.file !== 'string' || path.basename(record.file) !== record.file || !/^[A-Za-z0-9_]{3,16}\.png$/.test(record.file)) return;
      const oldPath = path.join(skinDir, record.file);
      try { if (fs.existsSync(oldPath) && crypto.createHash('sha256').update(fs.readFileSync(oldPath)).digest('hex') === record.sha256) fs.unlinkSync(oldPath); } catch (error) { log.warn('No se pudo limpiar la skin offline anterior: ' + error.message); }
    };
    if (!skin?.data) {
      removeManagedSkin(previous); delete managed[account.id];
      try { fs.writeFileSync(marker, JSON.stringify(managed, null, 2)); } catch (error) { log.warn('No se pudo guardar el estado de la skin offline: ' + error.message); }
      return null;
    }
    const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(skin.data);
    if (!match) throw new Error('La skin offline guardada no es un PNG válido. Vuelve a seleccionarla en Ruby Client.');
    const bytes = Buffer.from(match[1], 'base64');
    if (bytes.length > 1024 * 1024 || bytes.length < 24 || bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' || bytes.readUInt32BE(16) !== 64 || ![32, 64].includes(bytes.readUInt32BE(20))) throw new Error('La skin offline no tiene un formato PNG compatible. Vuelve a importarla desde Ruby Client.');
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    if (previous && (previous.file !== filename || previous.sha256 !== hash)) removeManagedSkin(previous);
    const temp = dest + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    try { fs.writeFileSync(temp, bytes, { mode: 0o600 }); fs.renameSync(temp, dest); }
    catch (error) { try { fs.rmSync(temp, { force: true }); } catch {} throw new Error('No se pudo copiar la skin a la instancia: ' + error.message); }
    managed[account.id] = { file: filename, sha256: hash };
    try { fs.writeFileSync(marker, JSON.stringify(managed, null, 2), { mode: 0o600 }); } catch (error) { log.warn('No se pudo guardar el estado de la skin offline: ' + error.message); }
    if (profile.loader === 'vanilla') {
      log.warn(`La skin offline de ${username} quedó copiada, pero ${profile.mc} Vanilla no carga skins locales; usa una instancia con Fabric, Quilt, Forge o NeoForge.`);
      return { status: 'vanilla', filename };
    }
    const modsDir = path.join(gameDir, 'mods'); ensureSkinDirectory(modsDir);
    let installed = fs.readdirSync(modsDir).filter(name => /^customskinloader.*\.jar(?:\.disabled)?$/i.test(name));
    const hasEnabled = installed.some(name => /\.jar$/i.test(name));
    const disabled = hasEnabled ? null : installed.find(name => name.endsWith('.disabled'));
    if (disabled) { fs.renameSync(path.join(modsDir, disabled), path.join(modsDir, disabled.slice(0, -9))); installed = installed.filter(name => !name.endsWith('.disabled')); }
    if (!installed.length) {
      if (!modrinth) {
        log.warn(`La skin local de ${username} quedó copiada, pero el instalador de mods no está disponible; se inicia el juego sin el complemento de skins.`);
        return { status: 'support-unavailable', filename };
      }
      // This helper is optional. A failed download must not block an offline
      // account or leave half-installed jars that can break the next launch.
      const beforeInstall = new Set(fs.readdirSync(modsDir));
      const previouslyDisabledName = disabled ? disabled.slice(0, -9) : null;
      let reenabled = null;
      if (disabled) {
        reenabled = path.join(modsDir, disabled.slice(0, -9));
        try { fs.renameSync(path.join(modsDir, disabled), reenabled); }
        catch (error) { log.warn('No se pudo reactivar CustomSkinLoader: ' + error.message); reenabled = null; }
      }
      emit('task', { label: 'Preparando soporte de skins offline…' });
      try {
        await modrinth.installProject({ profile: profileId, id: 'customskinloader', type: 'mod' }, emit);
        installed = fs.readdirSync(modsDir).filter(name => /^customskinloader.*\.jar$/i.test(name));
        if (!installed.length) throw new Error('El soporte de skins offline no apareció en la carpeta mods de esta instancia.');
      } catch (error) {
        for (const name of fs.readdirSync(modsDir)) {
          if (!beforeInstall.has(name) && name !== previouslyDisabledName && /\.jar$/i.test(name)) {
            try { fs.rmSync(path.join(modsDir, name), { force: true }); }
            catch (cleanupError) { log.warn('No se pudo retirar un archivo parcial de skins: ' + cleanupError.message); }
          }
        }
        if (reenabled && fs.existsSync(reenabled)) {
          try { fs.renameSync(reenabled, path.join(modsDir, disabled)); }
          catch (restoreError) { log.warn('No se pudo restaurar el estado de CustomSkinLoader: ' + restoreError.message); }
        }
        log.warn('No se pudo preparar el soporte de skins offline; se continúa el inicio sin él: ' + error.message);
        return { status: 'support-unavailable', filename };
      }
    }
    log.info(`Skin offline sincronizada para ${username} en CustomSkinLoader/LocalSkin/skins/${filename}; soporte activo en ${profile.loader}.`);
    return { status: 'ready', filename, mod: installed[0] };
  }
  function applyRecoveryOptions(profileId, file) {
    const result = profiles.repairResources(profileId, { safeGraphics: true });
    fs.appendFileSync(file, '\nRuby SAFE START\nLa selección de paquetes se restableció a Vanilla; los resource packs y shaders externos se apartaron en una cuarentena reversible. Se respaldó options.txt y se aplicaron ajustes gráficos conservadores. Mods intactos.\nCarpeta de cuarentena: ' + (result.quarantine || 'sin contenido externo') + '\n');
    log.warn('Modo de recuperación gráfico aplicado al perfil ' + profileId + '; los mods se conservaron sin cambios.');
    return result;
  }
  function inferResourcePackRecovery(profileId, safeId, recoveryFile) {
    if (fs.existsSync(recoveryFile)) return null;
    try {
      const optionsFile = path.join(profiles.dir(profileId), 'options.txt');
      const optionsText = fs.readFileSync(optionsFile, 'utf8');
      const selection = /^resourcePacks:(.*)$/m.exec(optionsText)?.[1];
      const activePacks = selection ? JSON.parse(selection).filter(x => String(x).toLowerCase() !== 'vanilla') : [];
      if (!activePacks.length) return null;
      const prefix = `game-run-${safeId}-`;
      const previousRuns = fs.readdirSync(paths.logs).filter(name => name.startsWith(prefix) && name.endsWith('.log'))
        .map(name => ({ file: path.join(paths.logs, name), time: fs.statSync(path.join(paths.logs, name)).mtimeMs }))
        .sort((a, b) => b.time - a.time);
      for (const previous of previousRuns) {
        const lines = readTail(previous.file, 1800, 2 * 1024 * 1024);
        const exitLine = [...lines].reverse().find(line => /Proceso de Minecraft cerrado.*c[oó]digo:\s*-?\d+/i.test(line));
        const match = exitLine && /c[oó]digo:\s*(-?\d+)/i.exec(exitLine);
        if (!match) continue;
        const code = Number(match[1]), diagnosis = analyzeCrash(code, lines, process.platform);
        const reportedPacks = new Set((diagnosis?.resourcePacks || []).map(x => String(x).toLowerCase()));
        if (!isNativeAccessViolation(code) || !diagnosis?.resourceReload || !activePacks.some(x => reportedPacks.has(String(x).toLowerCase()))) return null;
        return { profileId, code, sourceLog: previous.file, skipQuickPlay: !!diagnosis.afterQuickPlay, resourcesPrepared: false, inferredResourcePackFailure: true, resourceRecoveryRetried: true, activePacks, createdAt: new Date().toISOString() };
      }
    } catch (error) { if (error.code !== 'ENOENT') log.warn('No se pudo preparar la recuperación del pack de recursos: ' + error.message); }
    return null;
  }
  function readLogTail(count = 500) {
    let target = metrics.lastLog;
    // A newly opened diagnostics window (or a restarted launcher) must still
    // be able to show the last session, even before another game is launched.
    if (!target || !fs.existsSync(target)) {
      try {
        const latest = fs.readdirSync(paths.logs)
          .filter(name => /^game-run-.*\.log$/i.test(name))
          .map(name => ({ file: path.join(paths.logs, name), time: fs.statSync(path.join(paths.logs, name)).mtimeMs }))
          .sort((a, b) => b.time - a.time)[0];
        target = latest && latest.file;
        if (target) metrics.lastLog = target;
      } catch {}
    }
    if (!target) return { file: null, lines: [] };
    return { file: target, lines: readTail(target, Math.max(1, Math.min(2000, count)), 2 * 1024 * 1024).map(redact) };
  }
  async function play(profileId, emit, server = null, { allowRecentLock = false } = {}) {
    if (playing) throw new Error('Ya hay una instancia de Minecraft abierta.');
    playing = true; let gameLog = null, gameLogStream = null, logClosePromise = null;
    const clockMs = () => Number(process.hrtime.bigint() / 1000000n);
    const tail = [], pendingGameLines = [];
    let gameLineTimer = null, progressTimer = null, pendingProgress = null;
    const appendGameLog = text => {
      if (gameLogStream && !gameLogStream.destroyed && !gameLogStream.writableEnded) { gameLogStream.write(String(text)); return; }
      if (gameLog) try { fs.appendFileSync(gameLog, String(text), 'utf8'); } catch {}
    };
    const closeGameLog = () => {
      if (!gameLogStream) return Promise.resolve();
      if (logClosePromise) return logClosePromise;
      logClosePromise = new Promise(resolve => {
        let settled = false;
        const finish = () => { if (settled) return; settled = true; resolve(); };
        gameLogStream.once('finish', finish); gameLogStream.once('close', finish); gameLogStream.once('error', finish);
        if (gameLogStream.writableFinished || gameLogStream.destroyed) finish();
        else if (!gameLogStream.writableEnded) gameLogStream.end();
      });
      return logClosePromise;
    };
    const flushGameLines = () => {
      if (gameLineTimer) { clearTimeout(gameLineTimer); gameLineTimer = null; }
      if (pendingGameLines.length) emit('game:log-lines', pendingGameLines.splice(0));
    };
    const queueGameLine = line => {
      pendingGameLines.push(line); tail.push(line); if (tail.length > 40) tail.shift();
      if (pendingGameLines.length >= 40) flushGameLines();
      else if (!gameLineTimer) gameLineTimer = setTimeout(flushGameLines, 80);
    };
    const flushProgress = () => {
      if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }
      if (pendingProgress) { emit('progress', pendingProgress); pendingProgress = null; }
    };
    const step = (s, label) => { emit('play:step', { step: s, label, index: STEPS.indexOf(s), total: STEPS.length }); log.info('JUGAR · ' + label); };
    try {
      const S = settings.get(), accId = S.activeAccount;
      Object.assign(metrics, { profileId, pid: null, launchingAt: Date.now(), gameStartedAt: null, lastError: null, lastDiagnosis: null, nativeDir: null });
      fs.mkdirSync(paths.logs, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-'), safeId = String(profileId || 'default').replace(/[^a-z0-9_-]/gi, '_');
      gameLog = path.join(paths.logs, `game-run-${safeId}-${stamp}.log`);
      metrics.lastLog = gameLog;
      const recoveryFile = path.join(paths.logs, `safe-start-${safeId}.json`);
      let recoveryState = null; try { recoveryState = JSON.parse(fs.readFileSync(recoveryFile, 'utf8')); } catch {}
      if (!recoveryState) {
        recoveryState = inferResourcePackRecovery(profileId, safeId, recoveryFile);
        if (recoveryState) {
          try { fs.writeFileSync(recoveryFile, JSON.stringify(recoveryState, null, 2)); log.warn('Se detectó un cierre 0xC0000005 durante una recarga de recursos con un pack seleccionado; se programó una sola apertura con Vanilla.'); }
          catch (error) { log.warn('No se pudo guardar la recuperación inferida: ' + error.message); recoveryState = null; }
        }
      }
      const recovery = !!(recoveryState && recoveryState.profileId === profileId);
      // Infer Quick Play from the prior run's log for safe-start markers made
      // by older Ruby builds, then bypass auto-join for this one recovery.
      if (recovery && !recoveryState.skipQuickPlay && recoveryState.sourceLog) {
        try {
          const oldLog = path.resolve(String(recoveryState.sourceLog));
          if (path.dirname(oldLog) === path.resolve(paths.logs) && /^game-run-.*\.log$/i.test(path.basename(oldLog)) && fs.existsSync(oldLog)) {
            const oldDiagnosis = analyzeCrash(recoveryState.code, readTail(oldLog, 1800, 2 * 1024 * 1024), process.platform);
            if (oldDiagnosis?.afterQuickPlay) { recoveryState.skipQuickPlay = true; fs.writeFileSync(recoveryFile, JSON.stringify(recoveryState, null, 2)); }
          }
        } catch (error) { log.warn('No se pudo clasificar el inicio seguro anterior: ' + error.message); }
      }
      const recoveryQuickPlaySkipped = !!(recovery && recoveryState.skipQuickPlay);
      const launchServer = recoveryQuickPlaySkipped ? null : server;
      fs.writeFileSync(gameLog, [
        'Ruby Client · registro de sesión de Minecraft',
        'Inicio del intento: ' + new Date().toISOString(),
        'ID de instancia: ' + safeId,
        'Servidor: ' + (launchServer ? launchServer.address : 'inicio normal'),
        'Quick Play: ' + (launchServer ? 'un destino multijugador' : 'desactivado' + (recoveryQuickPlaySkipped ? ' durante la recuperación segura' : '; no se seleccionó servidor')),
        ...(recoveryQuickPlaySkipped ? ['Recuperación: se omitió la conexión automática anterior para iniciar en el menú.'] : []),
        '─'.repeat(64), ''
      ].join('\n'), 'utf8');
      metrics.lastLog = gameLog;
      // Session-log maintenance is deferred until Minecraft exits to keep the
      // startup path free from directory scans and synchronous file deletion.
      fs.writeFileSync(path.join(paths.logs, `game-${safeId}.latest.txt`), path.basename(gameLog) + '\n', 'utf8');
      let recoveryResources = null;
      if (!accId) { const e = new Error('Agrega o selecciona un perfil local en Cuentas.'); e.code = 'NO_ACCOUNT'; throw e; }
      const selected = accounts.list().accounts.find(a => a.id === accId);
      if (!selected) { const e = new Error('El perfil local activo ya no existe.'); e.code = 'NO_ACCOUNT'; throw e; }
      step('account', 'Preparando el perfil local…');
      step('profile', 'Comprobando el perfil…');
      const p = profiles.get(profileId);
      // Account authorization and immutable version metadata are independent;
      // resolve them together so their network latency does not stack.
      let stageStartedAt = clockMs();
      const [authorization, requiredJava] = await Promise.all([
        accounts.authorization(accId),
        versions.javaMajor(p.mc).catch(error => {
          if (/versi[oó]n de minecraft desconocida/i.test(error.message)) throw new Error('La versión ' + p.mc + ' ya no existe en el catálogo de Mojang.');
          throw error;
        })
      ]);
      appendGameLog(`Tiempo de sesión y metadatos de versión: ${clockMs() - stageStartedAt} ms.\n`);
      const renderModCheck = inspectRenderMods(path.join(profiles.dir(p.id), 'mods'));
      if (renderModCheck.conflict) throw new Error('No se inició Minecraft porque hay mods de renderizado incompatibles en esta instancia:\n' + renderModCheck.conflict.map(pair => '• ' + pair).join('\n') + '\nQuita o desactiva una de las opciones en Mods y vuelve a iniciar. Ruby no modificó tus archivos.');
      // World safety checks/backups and Java resolution do not depend on each
      // other. Start both together so a large saves folder does not add its
      // entire scan/backup time in front of Java discovery or runtime install.
      const preflightStartedAt = clockMs();
      const worldPreparationPromise = worlds ? worlds.prepareLaunch(p, {
        allowRecentLock,
        onProgress: progress => emit('play:step', { step: 'profile', label: `Creando respaldo de mundos… ${progress.entries || 0} elementos` })
      }) : Promise.resolve(null);
      const javaResolveStartedAt = clockMs();
      const javaPathPromise = java.resolve(requiredJava, p.java !== 'auto' ? p.java : S.java, l => emit('play:step', { step: 'java', label: l.label, index: 2, total: STEPS.length }), { strictMajor: p.loader === 'vanilla', minimumMajor: true });
      const [worldResult, javaResult] = await Promise.allSettled([worldPreparationPromise, javaPathPromise]);
      if (worldResult.status === 'rejected') throw worldResult.reason;
      if (javaResult.status === 'rejected') throw javaResult.reason;
      const worldPreparation = worldResult.value, javaPath = javaResult.value;
      appendGameLog(`Tiempo de comprobación/respaldo de mundos y Java en paralelo: ${clockMs() - preflightStartedAt} ms.\n`);
      appendGameLog(`Tiempo de resolución de Java: ${clockMs() - javaResolveStartedAt} ms.\n`);
      fs.appendFileSync(gameLog, 'Instancia: ' + p.name + '\nMinecraft: ' + p.mc + ' · Loader: ' + (p.loader || 'vanilla') + (p.loaderVersion ? ' ' + p.loaderVersion : '') + '\n');
      if (worldPreparation) fs.appendFileSync(gameLog, `Mundos: ${worldPreparation.savesDir} · ${worldPreparation.shared ? 'compartidos con Minecraft' : 'aislados'}${worldPreparation.backup ? ' · respaldo: ' + worldPreparation.backup : ''}\n`);
      if (p.custom && !fs.existsSync(path.join(paths.root, 'versions', p.custom, p.custom + '.json'))) throw new Error('Falta el cargador instalado (' + p.loader + '). Reinstálalo en Módulos → Cargadores.');
      step('java', 'Preparando Java…');
      metrics.javaPath = javaPath;
      step('files', 'Descargando archivos del juego…');
      stageStartedAt = clockMs();
      const gameDir = profiles.ensureGameFolders(p.id, p.shareSaves), resW = p.resW || S.resW, resH = p.resH || S.resH;
      if (p.loader === 'fabric' && !p.modpack && typeof modrinth?.ensureFabricApi === 'function') {
        const modsDir = path.join(gameDir, 'mods');
        let hasFabricApi = false;
        try { hasFabricApi = fs.readdirSync(modsDir).some(name => /^fabric-api-[\w.+-]+\.jar$/i.test(name)); }
        catch (error) { if (error.code !== 'ENOENT') log.warn('No se pudo comprobar Fabric API: ' + error.message); }
        if (!hasFabricApi) {
          emit('play:step', { step: 'files', label: 'Comprobando Fabric API…' });
          try {
            const files = await modrinth.ensureFabricApi(p.id, (type, data) => {
              if (type === 'task' && data?.label) emit('play:step', { step: 'files', label: data.label });
            });
            appendGameLog(`Fabric API verificada para la instancia: ${files.join(', ') || 'ya registrada en el perfil'}.\n`);
          } catch (error) {
            const note = 'No se pudo reparar Fabric API automáticamente; Ruby continuará el inicio y los mods que la necesiten podrían no cargar: ' + error.message;
            log.warn(note); appendGameLog(note + '\n');
          }
        }
      }
      const chunkTuning = profiles.applyChunkOptimization(p.id, p.optimizeChunks !== false, p.mc);
      if (chunkTuning?.changed) appendGameLog(`Optimización de chunks: distancia de renderizado ${chunkTuning.enabled ? '8' : 'restaurada'}${chunkTuning.simulationDistance ? ' · simulación 6' : ''}; valores previos respaldados en .ruby-chunk-options.json.\n`);
      if (recovery && !recoveryState.resourcesPrepared) {
        recoveryResources = applyRecoveryOptions(p.id, gameLog);
        recoveryState.resourcesPrepared = true;
        try { fs.writeFileSync(recoveryFile, JSON.stringify(recoveryState, null, 2)); }
        catch (e) { log.warn('No se pudo guardar el estado del inicio seguro: ' + e.message); }
      }
      repairFlashbackEncoderConfig(gameDir, gameLog, log);
      setWindowsDisplayPreferences(gameDir, gameLog, log);
      const initialVideoPreferences = readGameVideoPreferences(gameDir);
      const fullscreenMode = initialVideoPreferences.fullscreen, useWindowResolution = !!(resW && resH && !fullscreenMode);
      const offlineSkin = await prepareOfflineSkin(p.id, p, selected, gameDir, emit);
      if (selected.type !== 'offline') {
        const modsDir = path.join(gameDir, 'mods');
        try { if (fs.readdirSync(modsDir).some(name => /^customskinloader.*\.jar$/i.test(name))) configureSkinLoader(gameDir, false); } catch (error) { if (error.code !== 'ENOENT') log.warn('No se pudo restaurar la prioridad de skins online: ' + error.message); }
      }
      const countEntries = (folder, filter) => { try { return fs.readdirSync(path.join(gameDir, folder), { withFileTypes: true }).filter(entry => (entry.isFile() || entry.isDirectory()) && filter(entry)).length; } catch { return 0; } };
      const profileInventory = {
        mods: countEntries('mods', entry => /\.jar$/i.test(entry.name)),
        renderers: renderModCheck.renderers,
        resourcepacks: countEntries('resourcepacks', entry => entry.isDirectory() || /\.(?:zip|mcpack)$/i.test(entry.name)),
        shaderpacks: countEntries('shaderpacks', entry => entry.isDirectory() || /\.(?:zip|jar)$/i.test(entry.name))
      };
      appendGameLog(`Tiempo de preparación local de archivos y ajustes: ${clockMs() - stageStartedAt} ms.\n`);
      const automaticRam = !Number(p.ram) && (S.ramAuto !== false || !Number(S.ram));
      const packRam = profileInventory.mods >= 60 ? 6144 : profileInventory.mods >= 30 ? 5120 : profileInventory.mods >= 15 ? 4096 : 3072;
      const systemBudget = Math.max(2048, Math.floor((Number(S.totalGB) || 8) * 1024 * 0.4 / 512) * 512);
      const ram = Number(p.ram) || (automaticRam ? Math.min(S.maxRam, packRam, systemBudget) : S.ramMb);
      const initialHeap = Math.min(ram, profileInventory.mods >= 30 ? 1536 : profileInventory.mods >= 12 ? 1280 : 1024);
      fs.appendFileSync(gameLog, 'Contenido activo del perfil: ' + JSON.stringify(profileInventory) + '\n');
      appendGameLog(`Ajustes de vídeo: límite ${initialVideoPreferences.maxFps === null ? 'predeterminado' : initialVideoPreferences.maxFps === 0 ? 'ilimitado' : initialVideoPreferences.maxFps + ' FPS'} · VSync ${initialVideoPreferences.vsync === null ? 'predeterminado' : initialVideoPreferences.vsync ? 'activo' : 'desactivado'} · pantalla completa ${initialVideoPreferences.fullscreen ? 'activa' : 'desactivada'}.\n`);
      if (renderModCheck.renderers.length) appendGameLog('Renderizadores detectados: ' + renderModCheck.renderers.join(', ') + '.\n');
      const nativeDir = prepareNativeDirectory(p.id, p.custom || p.mc); metrics.nativeDir = nativeDir;
      const requestedJvmArgs = [
        ...(S.jvmPreset ? JVM_PRESET : []),
        ...String(S.jvmExtra || '').split(/\s+/).filter(Boolean),
        ...String(p.jvm || '').split(/\s+/).filter(Boolean)
      ];
      const compatibleJvmArgs = withMinecraftRuntimeFix(p.mc, requiredJava, requestedJvmArgs);
      const extra = [
        ...withNativeAccess(requiredJava, compatibleJvmArgs),
        '-Djava.library.path=' + nativeDir,
        '-Dio.netty.native.workdir=' + nativeDir,
        // Modern LWJGL extracts bundled .dll/.so/.dylib files itself; java.library.path
        // alone does not redirect that extractor. Keep both LWJGL paths inside
        // this profile's unique, empty launch directory (the directory-name
        // property also isolates LWJGL releases that do not support ExtractPath).
        '-Dorg.lwjgl.system.SharedLibraryExtractPath=' + nativeDir,
        '-Dorg.lwjgl.system.SharedLibraryExtractDirectory=' + path.basename(nativeDir)
      ];
      const launchFeatures = { is_demo_user: !!(authorization.meta && authorization.meta.demo), has_custom_resolution: useWindowResolution, has_quick_plays_support: !!launchServer };
      // MCLC 3.18 treats an empty features array as "all feature rules match".
      // New Mojang manifests gate quick-play args behind individual features;
      // passing [] therefore adds singleplayer, multiplayer, realms and path at
      // once, crashing 26.x in Main.getQuickPlayVariant before a window exists.
      // MCLC already formats an explicit server quickPlay itself, so expose only
      // the feature switches that Ruby actually enables and omit an empty array.
      const mclcFeatures = [
        ...(launchFeatures.is_demo_user ? ['is_demo_user'] : []),
        ...(launchFeatures.has_custom_resolution ? ['has_custom_resolution'] : [])
      ];
      step('args', 'Preparando argumentos de ejecución…');
      const opts = { authorization, root: paths.root, javaPath, version: { number: p.mc, type: p.vtype || 'release', custom: p.custom || undefined },
        memory: { max: ram + 'M', min: initialHeap + 'M' }, customArgs: extra,
        features: mclcFeatures.length ? mclcFeatures : undefined,
        // MCLC uses cwd as the native extraction directory on newer metadata
        // formats and also as the OS process working directory. Minecraft still
        // receives the isolated gameDir separately via --gameDir.
        // A bounded pool of 12 connections speeds clean installs and version
        // changes while avoiding the connection burst from an unbounded pool.
        overrides: { gameDirectory: gameDir, natives: nativeDir, cwd: gameDir, maxSockets: 12 } };
      if (launchServer) opts.quickPlay = { type: 'multiplayer', identifier: launchServer.address };
      if (useWindowResolution) opts.window = { width: resW, height: resH };
      gameLogStream = fs.createWriteStream(gameLog, { flags: 'a', encoding: 'utf8' });
      gameLogStream.on('error', error => log.warn('No se pudo seguir escribiendo el registro de Minecraft: ' + error.message));
      const client = new Client();
      const mclcTiming = new Map();
      const sessionHeader = [
        'Java: ' + javaPath,
        'Memoria: ' + ram + ' MB' + (automaticRam ? ` (automática según ${profileInventory.mods} mods; heap inicial ${initialHeap} MB)` : ` (heap inicial ${initialHeap} MB)`) + ' · Resolución: ' + (fullscreenMode ? 'nativa de pantalla completa' : useWindowResolution ? resW + 'x' + resH : 'predeterminada'),
        'Servidor: ' + (launchServer ? launchServer.address : 'inicio normal'),
        'Argumentos JVM adicionales: ' + (extra.length ? extra.join(' ') : '(ninguno)'),
        'Modo de inicio: ' + (recovery ? 'recuperacion grafica' + (recoveryQuickPlaySkipped ? ' sin Quick Play' : '') : 'normal'),
        'Directorio de juego y trabajo: ' + gameDir,
        'Directorio nativo exclusivo: ' + nativeDir,
        'Características del manifiesto: ' + JSON.stringify(launchFeatures),
        'Características opcionales de MCLC: ' + (mclcFeatures.length ? mclcFeatures.join(', ') : '(omitidas para evitar reglas vacías)'),
        '─'.repeat(64), ''
      ].join('\n');
      appendGameLog(sessionHeader);
      let mclcLaunchFailure = '';
      const amdSodiumSignals = { detected: false, workaroundStarted: false, workaroundFailed: false, adapter: '' };
      client.on('progress', e => {
        pendingProgress = { label: e.type, cur: e.task, total: e.total };
        if (!progressTimer) progressTimer = setTimeout(flushProgress, 100);
      });
      client.on('debug', m => {
        const raw = String(m);
        if (/Attempting to download assets/i.test(raw)) mclcTiming.set('assets', clockMs());
        if (/Downloaded assets/i.test(raw) && mclcTiming.has('assets')) appendGameLog(`Tiempo MCLC comprobando/descargando assets: ${clockMs() - mclcTiming.get('assets')} ms.\n`);
        if (/Set launch options/i.test(raw)) mclcTiming.set('arguments', clockMs());
        if (/Launching with arguments/i.test(raw) && mclcTiming.has('arguments')) appendGameLog(`Tiempo MCLC preparando argumentos Java: ${clockMs() - mclcTiming.get('arguments')} ms.\n`);
        if (/\[(?:MCLC)\]: (?:Couldn't start Minecraft due to:|Failed to start due to )/i.test(raw)) mclcLaunchFailure = redact(raw).slice(0, 500);
        const launchingArgs = /Launching with arguments/i.test(String(m));
        log.info(launchingArgs ? '[MCLC] Se genero la linea de ejecucion de Java; argumentos y classpath omitidos.' : '[MCLC] ' + m);
        const detail = launchingArgs ? '[MCLC] Se genero la linea de ejecucion de Java; argumentos y classpath omitidos.' : redact('[MCLC] ' + m);
        appendGameLog(detail + '\n'); queueGameLine(detail);
      });
      step('launch', 'Iniciando Minecraft…');
      stageStartedAt = clockMs();
      await new Promise((resolve, reject) => {
        let started = false, settled = false, closed = false, timer = null;
        const clearStartupTimer = () => { if (timer) clearTimeout(timer); timer = null; };
        const fail = error => { if (settled) return; settled = true; clearStartupTimer(); reject(error); };
        let launchRequestedAt = null;
        const startupMilestones = new Set();
        const recordStartupMilestone = (key, label) => {
          if (startupMilestones.has(key)) return;
          startupMilestones.add(key);
          const elapsed = launchRequestedAt == null ? 0 : clockMs() - launchRequestedAt;
          appendGameLog(`Tiempo de inicio hasta ${label}: ${elapsed} ms.\n`);
        };
        const markStarted = () => {
          if (settled || closed) return;
          started = true; settled = true; clearStartupTimer();
          metrics.gameStartedAt = Date.now(); metrics.lastStartupMs = metrics.gameStartedAt - metrics.launchingAt;
          appendGameLog(`Tiempo hasta inicio estable de Minecraft: ${clockMs() - stageStartedAt} ms.\n`);
          resolve();
        };
        const findHsErr = () => {
          const found = [];
          for (const dir of [paths.root, paths.logs, profiles.dir(p.id)]) {
            try { for (const name of fs.readdirSync(dir)) if (/^hs_err_pid.*\.log$/i.test(name)) found.push(path.join(dir, name)); } catch {}
          }
          return found.slice(-3);
        };
        client.on('data', line => {
          const l = redact(String(line).trimEnd());
          if (/AMD_GAME_OPTIMIZATION_BROKEN/i.test(l)) amdSodiumSignals.detected = true;
          if (/Modifying process environment to apply workarounds for the AMD graphics driver/i.test(l)) amdSodiumSignals.workaroundStarted = true;
          if (/Failed to modify the process environment|workarounds for the AMD Graphics Driver did not apply correctly|may run into unexplained graphical issues/i.test(l)) amdSodiumSignals.workaroundFailed = true;
          if (/Found graphics adapter:|OpenGL Renderer:|OpenGL Version:/i.test(l) && /AMD|ATI/i.test(l)) amdSodiumSignals.adapter = l;
          appendGameLog(l + '\n'); queueGameLine(l);
          if (/Loading Minecraft .* with Fabric Loader/i.test(l)) recordStartupMilestone('fabric', 'Fabric Loader');
          if (/Reloading ResourceManager:/i.test(l)) recordStartupMilestone('resources', 'recarga de recursos');
          if (/OpenAL initialized|Sound engine started/i.test(l)) recordStartupMilestone('audio', 'motor de audio');
          if (/\bConnecting to\s+/i.test(l)) recordStartupMilestone('connect', 'conexión al servidor');
          // Reaching a Quick Play connection means the game initialized. A
          // native fault after this point is an unexpected close, not a failed
          // launch, and must not be diagnosed as an initial resource failure.
          if (!started && /\bConnecting to\s+[^\s,]+(?:,\s*\d+)?/i.test(l)) markStarted();
        });
        client.on('close', code => {
          closed = true; clearStartupTimer(); playing = false; metrics.pid = null; metrics.gameStartedAt = null;
          if (worlds) worlds.release(p.id);
          if (runningProfileId === p.id) { runningProfileId = null; runningProc = null; }
          flushGameLines(); flushProgress();
          void closeGameLog().then(() => {
          try { fs.appendFileSync(gameLog, '\nProceso de Minecraft cerrado · código: ' + code + ' · ' + new Date().toISOString() + '\n'); } catch {}
          scheduleIdleMaintenance(() => pruneSessionLogs(gameLog));
          const crashed = code !== 0 && code !== null;
          const nativeCrash = isNativeAccessViolation(code), safeModeFailed = !!(recovery && nativeCrash), recoveryQueued = !!(!recovery && nativeCrash);
          const diagnosis = analyzeCrash(code, readTail(gameLog, 1800, 2 * 1024 * 1024), process.platform);
          metrics.lastDiagnosis = diagnosis;
          if (diagnosis) {
            try { fs.appendFileSync(gameLog, '\nDIAGNÓSTICO Ruby · ' + diagnosis.code + '\n' + diagnosis.summary + '\n' + diagnosis.causes.map(c => '• ' + c).join('\n') + (diagnosis.graphics ? '\nAdaptador/driver observado: ' + diagnosis.graphics : '') + '\n'); } catch (e) { log.warn('No se pudo guardar el diagnóstico nativo: ' + e.message); }
          }
          removeNativeDirectory(nativeDir);
          metrics.nativeDir = null;
          if (recoveryQueued) {
            try { fs.writeFileSync(recoveryFile, JSON.stringify({ profileId, code, sourceLog: gameLog, skipQuickPlay: !!diagnosis?.afterQuickPlay, createdAt: new Date().toISOString() }, null, 2)); log.warn(diagnosis?.afterQuickPlay ? 'Se programó una recuperación única al menú, sin Quick Play, después de 0xC0000005.' : 'Se programó un único inicio gráfico de recuperación después de 0xC0000005.'); } catch (e) { log.error('No se pudo guardar el inicio de recuperación: ' + e.message); }
          } else if (safeModeFailed) log.error('El inicio seguro también terminó con 0xC0000005; se evita repetirlo. Revisar el controlador gráfico o la versión de Minecraft.');
          else if (!crashed) { try { fs.rmSync(recoveryFile, { force: true }); } catch {} }
          if (!started) {
            const hex = Number.isInteger(code) ? ' (0x' + (code >>> 0).toString(16).toUpperCase().padStart(8, '0') + ')' : '';
            const recoveryDetail = nativeCrash ? (safeModeFailed ? 'El intento seguro ya se probó y no se repetirá automáticamente.' : diagnosis?.afterQuickPlay ? 'En la próxima apertura, Ruby iniciará esta instancia en el menú sin conectarse automáticamente al servidor.' : 'Ruby programó un único inicio seguro para la próxima apertura.') : '';
            const detail = diagnosis ? [diagnosis.summary, ...diagnosis.causes.slice(0, 3), diagnosis.graphics || '', recoveryDetail].filter(Boolean).join('\n') : '';
            const hs = findHsErr();
            const hsDetails = hs.map(file => {
              try {
                const text = fs.readFileSync(file, 'utf8');
                const lines = text.split(/\r?\n/);
                const summary = lines.filter(line => /EXCEPTION_ACCESS_VIOLATION|Problematic frame|JRE version|Java VM|Internal Error|Native frames/i.test(line)).slice(0, 8);
                return 'Resumen de ' + file + ':\n' + summary.join('\n');
              } catch { return 'Registro JVM: ' + file; }
            });
            const recoveryHint = recoveryQueued ? [diagnosis?.resourceReload ? 'Ruby restablecerá una vez la selección de recursos a Vanilla y apartará los packs/shaders externos; tus mods se conservarán.' : 'Ruby aplicará una vez ajustes gráficos conservadores.', diagnosis?.afterQuickPlay ? 'También abrirá el menú sin repetir la conexión automática.' : ''].filter(Boolean).join(' ') : safeModeFailed ? (diagnosis?.safeVanillaProbe ? 'El inicio seguro ya se intentó sin packs ni shaders externos. En Inicio puedes probar la misma versión en un perfil Vanilla separado; no altera este perfil ni sus mods.' : 'La recuperación gráfica tampoco evitó el cierre; el registro señala el renderizado nativo/driver o la versión del juego.') : '';
            const error = new Error(['Minecraft se cerro durante el inicio (codigo ' + code + hex + ').', detail, recoveryHint, ...hsDetails, 'Registro del juego: ' + gameLog, tail.slice(-12).join('\n')].filter(Boolean).join('\n'));
            error.diagnosis = diagnosis;
            error.code = 'GAME_EXIT_' + String(code); fail(error);
          } else {
            const hsErr = findHsErr();
            if (crashed) {
              try {
                fs.appendFileSync(gameLog, '\nDIAGNÓSTICO DE CIERRE\nCódigo de salida: ' + code + (nativeCrash ? ' (0xC0000005: excepción nativa de Windows)' : '') + '\n');
                if (nativeCrash) fs.appendFileSync(gameLog, 'Diagnóstico Ruby: ' + (diagnosis ? diagnosis.summary : 'cierre nativo de Windows sin excepción Java capturable.') + ' ' + (safeModeFailed ? 'El inicio seguro también falló; no se repetirá automáticamente.' : 'Se preparó un intento seguro único.') + '\n');
                for (const file of hsErr) {
                  const text = fs.readFileSync(file, 'utf8'), summary = text.split(/\r?\n/).filter(line => /EXCEPTION_ACCESS_VIOLATION|Problematic frame|JRE version|Java VM|Internal Error|Native frames/i.test(line)).slice(0, 12);
                  fs.appendFileSync(gameLog, 'Resumen de ' + file + ':\n' + summary.join('\n') + '\n');
                }
              } catch (e) { log.warn('No se pudo agregar el diagnóstico del cierre: ' + e.message); }
            }
            log.info('Minecraft se cerro con codigo ' + code);
            emit('play:closed', { code, crashed, log: gameLog, hsErr, recoveryQueued, safeModeFailed, recoveryQuickPlaySkipped, diagnosis });
          }
          });
        });
        Promise.resolve().then(() => {
          launchRequestedAt = clockMs();
          const launch = client.launch(opts);
          if (verifiedFileCache.attach(client.handler)) appendGameLog('MCLC: verificación SHA-1 acelerada con caché local de archivos intactos.\n');
          if (installQuickPlayGuard(client, opts.quickPlay)) {
            log.info('MCLC: argumentos Quick Play del manifiesto filtrados; destino normalizado a ' + (opts.quickPlay ? opts.quickPlay.type : 'ninguno'));
            appendGameLog('MCLC: opciones Quick Play del manifiesto filtradas; destino único: ' + (opts.quickPlay ? opts.quickPlay.type : 'ninguno') + '.\n');
          } else log.warn('MCLC no expuso getLaunchOptions; no se pudo instalar el filtro final de Quick Play.');
          if (isolateNativeDirectory(client, nativeDir)) {
            log.info('MCLC: directorio de trabajo de instancia separado del directorio nativo.');
            appendGameLog('MCLC: directorio de trabajo de instancia separado del directorio nativo.\n');
          } else log.warn('MCLC no expuso un Handler compatible para fijar el directorio nativo de esta sesión.');
          if (installManifestRuleMatcher(client, launchFeatures)) {
            const platform = platformInfo();
            log.info(`MCLC: reglas de bibliotecas aplicadas para ${platform.name}/${platform.javaArch} con características ${JSON.stringify(launchFeatures)}`);
            appendGameLog(`MCLC: filtro de reglas Mojang activo (${platform.name}/${platform.javaArch}).\n`);
          } else log.warn('MCLC no expuso un Handler compatible; se mantiene su filtro de reglas integrado.');
          return launch;
        }).then(proc => {
          if (proc && Number.isInteger(proc.pid)) metrics.pid = proc.pid;
          if (!proc) {
            const cause = mclcLaunchFailure
              ? 'Minecraft Launcher Core: ' + mclcLaunchFailure.replace(/^\[MCLC\]:\s*/i, '')
              : 'Java o la preparación de Minecraft terminó antes de crear el proceso; el registro no incluyó una causa concreta.';
            fail(new Error(['No se pudo iniciar Minecraft: ' + cause, 'Registro: ' + gameLog].join('\n')));
            return;
          }
          runningProc = proc; runningProfileId = p.id;
          void verifiedFileCache.flush();
          // Do not consume a safe-start on auth/network/download failures.
          if (recovery) try { fs.rmSync(recoveryFile, { force: true }); }
          catch (e) { log.warn('No se pudo consumir el inicio seguro: ' + e.message); }
          if (closed) return;
          // A JVM output line does not prove Minecraft initialized; native crashes can follow immediately.
          timer = setTimeout(markStarted, startupStabilityMs);
          proc.on && proc.on('error', e => fail(new Error('No se pudo ejecutar Java: ' + e.message + '\nRegistro: ' + gameLog)));
        }).catch(error => { removeNativeDirectory(nativeDir); metrics.nativeDir = null; fail(error); });
      });
      const graphicsCompatibility = amdSodiumSignals.detected ? {
        status: amdSodiumSignals.workaroundFailed ? 'failed' : amdSodiumSignals.workaroundStarted ? 'protected' : 'unconfirmed',
        message: amdSodiumSignals.workaroundFailed
          ? 'Sodium detectó AMD, pero no pudo aplicar su protección gráfica. No desactives la protección; revisa la versión de Sodium y overlays que interfieran con OpenGL.'
          : amdSodiumSignals.workaroundStarted
            ? 'Sodium ejecutó su protección de compatibilidad AMD. El aviso no significa que el controlador esté desactualizado ni que sea la causa de una caída de FPS.'
            : 'Sodium detectó AMD, pero el registro no confirma que su protección se ejecutara.',
        adapter: amdSodiumSignals.adapter || null
      } : null;
      if (graphicsCompatibility) {
        const line = 'Ruby GPU: ' + graphicsCompatibility.message + (graphicsCompatibility.adapter ? ' · ' + graphicsCompatibility.adapter : '');
        appendGameLog(line + '\n'); queueGameLine(line);
      }
      profiles.touch(p.id, p.mc); versions.markInstalled(p.mc); flushGameLines(); flushProgress(); emit('play:running', { profile: p.id, safeMode: recovery, recoveryResources, recoveryQuickPlaySkipped, offlineSkin, graphicsCompatibility }); log.info('Minecraft en ejecución'); return { ok: true, log: gameLog };
    } catch (e) { flushGameLines(); flushProgress(); await closeGameLog(); if (worlds) worlds.release(profileId); if (runningProfileId === profileId) { runningProfileId = null; runningProc = null; } playing = false; metrics.pid = null; metrics.gameStartedAt = null; metrics.lastError = e.message; if (metrics.nativeDir) { removeNativeDirectory(metrics.nativeDir); metrics.nativeDir = null; } if (gameLog) try { fs.appendFileSync(gameLog, '\nERROR DE INICIO\n' + (e.stack || e.message) + '\n'); } catch {} e.log = gameLog; log.error('JUGAR falló: ' + e.message); emit('play:error', { message: e.message, code: e.code, log: gameLog, diagnosis: e.diagnosis || null }); throw e; }
  }
  function waitForProcessExit(proc, timeoutMs) {
    if (!proc || proc.exitCode != null || proc.signalCode != null) return Promise.resolve(true);
    return new Promise(resolve => {
      let settled = false;
      const finish = value => { if (settled) return; settled = true; clearTimeout(timer); proc.removeListener('close', onClose); resolve(value); };
      const onClose = () => finish(true), timer = setTimeout(() => finish(false), timeoutMs);
      proc.once('close', onClose);
    });
  }
  function requestWindowsWindowClose(pid) {
    return new Promise(resolve => {
      const source = 'using System; using System.Runtime.InteropServices; public static class RubyWindowCloser { public delegate bool EnumWindowsProc(IntPtr h, IntPtr p); [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc f, IntPtr p); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); public static bool Close(int pid) { bool found = false; EnumWindows((h,l) => { uint owner; GetWindowThreadProcessId(h, out owner); if (owner == pid) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); found = true; } return true; }, IntPtr.Zero); return found; } }';
      const script = `Add-Type -TypeDefinition '${source}'; if ([RubyWindowCloser]::Close(${Math.trunc(pid)})) { exit 0 } else { exit 3 }`;
      let child;
      try { child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: 'ignore' }); }
      catch { resolve(false); return; }
      const timer = setTimeout(() => { try { child.kill(); } catch {} resolve(false); }, 2500);
      child.once('error', () => { clearTimeout(timer); resolve(false); });
      child.once('close', code => { clearTimeout(timer); resolve(code === 0); });
    });
  }
  async function stop({ force = false } = {}) {
    const proc = runningProc;
    if (!proc || proc.exitCode != null || proc.signalCode != null) return { closed: !playing, forceAvailable: false };
    if (force) {
      try { proc.kill(); } catch {}
      return { closed: await waitForProcessExit(proc, 5000), forced: true, forceAvailable: false };
    }
    let requested = false;
    if (process.platform === 'win32') requested = await requestWindowsWindowClose(proc.pid);
    else { try { requested = proc.kill('SIGTERM'); } catch {} }
    const closed = await waitForProcessExit(proc, 20000);
    return { closed, requested, forceAvailable: !closed };
  }
  return { play, stop, isPlaying: () => playing, stats: () => ({ playing, ...metrics }), readLogTail, STEPS };
};
module.exports.installManifestRuleMatcher = installManifestRuleMatcher;
module.exports.isolateNativeDirectory = isolateNativeDirectory;
module.exports.normalizeLaunchArguments = normalizeLaunchArguments;
module.exports.installQuickPlayGuard = installQuickPlayGuard;
module.exports.withMinecraftRuntimeFix = withMinecraftRuntimeFix;
module.exports.withNativeAccess = withNativeAccess;
