const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile, execFileSync } = require('child_process');
let zipArchiveClassPromise;
function getZipArchiveClass() {
  if (!zipArchiveClassPromise) zipArchiveClassPromise = import('archiver').then(module => module.ZipArchive).catch(error => {
    zipArchiveClassPromise = null;
    throw error;
  });
  return zipArchiveClassPromise;
}

function makeWorlds({ paths, log }) {
  const locks = new Map();
  const mergedWorldNotices = new Map();
  const defaultMinecraft = process.platform === 'win32'
    ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), '.minecraft')
    : process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support', 'minecraft')
      : path.join(os.homedir(), '.minecraft');
  const officialMinecraft = () => paths.officialMinecraft || defaultMinecraft;
  const officialSaves = () => paths.officialSaves || path.join(officialMinecraft(), 'saves');
  const profileDir = id => paths.profileDir(id);
  const profileSaves = id => path.join(profileDir(id), 'saves');

  function mkdirSafe(target) {
    try {
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) {
        if (!fs.statSync(target).isDirectory()) throw new Error('La carpeta de mundos no apunta a un directorio: ' + target);
      } else if (!stat.isDirectory()) throw new Error('La ruta de mundos no es una carpeta: ' + target);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      fs.mkdirSync(target, { recursive: true });
    }
  }
  function real(target) {
    try { return fs.realpathSync.native ? fs.realpathSync.native(target) : fs.realpathSync(target); }
    catch { return path.resolve(target); }
  }
  function samePath(a, b) {
    const left = path.normalize(real(a)), right = path.normalize(real(b));
    return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
  }
  function isLink(stat) { return stat.isSymbolicLink(); }
  function removeLink(target) { if (process.platform === 'win32') fs.rmdirSync(target); else fs.unlinkSync(target); }
  function entries(folder) {
    try { return fs.readdirSync(folder, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  function assertNoActiveGame(targetSaves) {
    const targets = Array.isArray(targetSaves) ? targetSaves : [targetSaves];
    const scan = javaProcesses();
    for (const entry of scan.items) {
      const gameDir = gameDirectoryFromCommand(entry.command);
      if (!gameDir) continue;
      const candidate = path.join(gameDir, 'saves');
      if (targets.some(target => samePath(candidate, target))) {
        const error = new Error('Los mundos están en uso por otra instancia de Minecraft. Ciérrala por completo antes de abrir esta versión para evitar daños en los mundos.');
        error.code = 'WORLDS_IN_USE';
        error.processId = entry.pid;
        throw error;
      }
    }
    return scan;
  }
  function javaProcesses() {
    try {
      if (process.platform === 'win32') {
        const script = "$ErrorActionPreference='Stop'; $items=Get-CimInstance Win32_Process -Filter \"Name='java.exe' OR Name='javaw.exe'\" | Select-Object ProcessId,CommandLine; ConvertTo-Json -InputObject @($items) -Compress";
        const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 1800, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        const values = raw ? JSON.parse(raw) : [];
        return { available: true, items: (Array.isArray(values) ? values : [values]).filter(x => x && x.CommandLine).map(x => ({ pid: Number(x.ProcessId), command: String(x.CommandLine) })) };
      }
      const raw = execFileSync('ps', ['-axo', 'pid=,args='], { encoding: 'utf8', timeout: 1200, stdio: ['ignore', 'pipe', 'ignore'] });
      return { available: true, items: raw.split(/\r?\n/).map(line => {
        const match = /^\s*(\d+)\s+(.+)$/.exec(line);
        return match ? { pid: Number(match[1]), command: match[2] } : null;
      }).filter(x => x && /(?:^|[\\/])javaw?(?:\.exe)?(?:\s|$)/i.test(x.command)) };
    } catch (error) {
      log.warn('No se pudo consultar si Minecraft externo está usando los mundos: ' + error.message);
      return { available: false, items: [] };
    }
  }
  function javaProcessesAsync() {
    return new Promise(resolve => {
      const failed = error => {
        log.warn('No se pudo consultar si Minecraft externo está usando los mundos: ' + error.message);
        resolve({ available: false, items: [] });
      };
      if (process.platform === 'win32') {
        const script = "$ErrorActionPreference='Stop'; $items=Get-CimInstance Win32_Process -Filter \"Name='java.exe' OR Name='javaw.exe'\" | Select-Object ProcessId,CommandLine; ConvertTo-Json -InputObject @($items) -Compress";
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 2500, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
          if (error) return failed(error);
          try {
            const raw = String(stdout || '').trim(), values = raw ? JSON.parse(raw) : [];
            resolve({ available: true, items: (Array.isArray(values) ? values : [values]).filter(x => x && x.CommandLine).map(x => ({ pid: Number(x.ProcessId), command: String(x.CommandLine) })) });
          } catch (parseError) { failed(parseError); }
        });
        return;
      }
      execFile('ps', ['-axo', 'pid=,args='], { encoding: 'utf8', timeout: 1500, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
        if (error) return failed(error);
        const items = String(stdout || '').split(/\r?\n/).map(line => {
          const match = /^\s*(\d+)\s+(.+)$/.exec(line);
          return match ? { pid: Number(match[1]), command: match[2] } : null;
        }).filter(x => x && /(?:^|[\\/])javaw?(?:\.exe)?(?:\s|$)/i.test(x.command));
        resolve({ available: true, items });
      });
    });
  }
  async function assertNoActiveGameAsync(targetSaves) {
    const targets = Array.isArray(targetSaves) ? targetSaves : [targetSaves];
    const scan = await javaProcessesAsync();
    for (const entry of scan.items) {
      const gameDir = gameDirectoryFromCommand(entry.command);
      if (!gameDir) continue;
      const candidate = path.join(gameDir, 'saves');
      if (targets.some(target => samePath(candidate, target))) {
        const error = new Error('Los mundos están en uso por otra instancia de Minecraft. Ciérrala por completo antes de abrir esta versión para evitar daños en los mundos.');
        error.code = 'WORLDS_IN_USE';
        error.processId = entry.pid;
        throw error;
      }
    }
    return scan;
  }
  function gameDirectoryFromCommand(command) {
    if (!/(?:net\.minecraft\.client\.main\.Main|net\.minecraft\.launchwrapper\.Launch|net\.minecraft\.client\.Minecraft|KnotClient|BootstrapLauncher|MinecraftClient)/i.test(command)) return null;
    const match = /--gameDir(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s"]+))/i.exec(command);
    return match ? path.resolve(match[1] || match[2] || match[3]) : null;
  }

  function moveEntry(source, destination) {
    if (fs.existsSync(destination)) throw new Error('Ya existe un archivo o mundo en el destino: ' + destination);
    try { fs.renameSync(source, destination); }
    catch (error) {
      if (!['EXDEV', 'EPERM', 'EACCES'].includes(error.code)) throw error;
      const stat = fs.lstatSync(source);
      if (stat.isSymbolicLink()) throw new Error('No se migran enlaces dentro de saves por seguridad: ' + source);
      fs.cpSync(source, destination, { recursive: true, errorOnExist: true, force: false, dereference: false });
      fs.rmSync(source, { recursive: true, force: true });
    }
  }
  const worldNameKey = name => process.platform === 'win32' ? String(name).toLocaleLowerCase('en-US') : String(name);
  function conflictWorldName(name, id, occupied) {
    const marker = ` (Ruby ${String(id).slice(-4)})`, base = String(name).slice(0, Math.max(1, 120 - marker.length));
    let candidate = base + marker, suffix = 2;
    while (occupied.has(worldNameKey(candidate)) || fs.existsSync(path.join(officialSaves(), candidate))) candidate = `${base.slice(0, Math.max(1, 116 - String(suffix).length))} (Ruby ${String(id).slice(-4)} ${suffix++})`;
    return candidate;
  }
  function ensureShared(id) {
    const local = profileSaves(id), shared = officialSaves();
    mkdirSafe(profileDir(id)); mkdirSafe(path.dirname(shared)); mkdirSafe(shared);
    let localStat;
    try { localStat = fs.lstatSync(local); }
    catch (error) { if (error.code !== 'ENOENT') throw error; localStat = null; }
    if (localStat && isLink(localStat)) {
      if (!fs.statSync(local).isDirectory()) throw new Error('La carpeta saves de esta instancia no es válida.');
      if (!samePath(local, shared)) throw new Error('La carpeta saves de esta instancia apunta a una ruta desconocida. Ruby no la modificó.');
      return shared;
    }
    if (localStat && !localStat.isDirectory()) throw new Error('La ruta saves de esta instancia no es una carpeta normal; Ruby no la modificó.');
    const items = localStat ? entries(local) : [];
    for (const entry of items) {
      if (entry.isSymbolicLink()) throw new Error('La carpeta saves local contiene un enlace (' + entry.name + '). Muévelo manualmente antes de compartir mundos.');
    }
    const occupied = new Set(entries(shared).map(entry => worldNameKey(entry.name))), destinations = new Map(), collisions = [];
    for (const entry of items) {
      let name = entry.name;
      if (occupied.has(worldNameKey(name))) { name = conflictWorldName(name, id, occupied); collisions.push({ original: entry.name, movedTo: name }); }
      occupied.add(worldNameKey(name)); destinations.set(entry.name, name);
    }
    const moved = [];
    try {
      for (const entry of items) {
        const from = path.join(local, entry.name), to = path.join(shared, destinations.get(entry.name));
        moveEntry(from, to); moved.push({ from, to });
      }
      if (localStat) fs.rmdirSync(local);
      fs.symlinkSync(shared, local, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
      try { if (fs.lstatSync(local).isSymbolicLink()) removeLink(local); } catch {}
      try { mkdirSafe(local); } catch {}
      for (const item of moved.reverse()) {
        try { if (fs.existsSync(item.to) && !fs.existsSync(item.from)) moveEntry(item.to, item.from); } catch (restoreError) { log.error('No se pudo revertir la migración de ' + item.to + ': ' + restoreError.message); }
      }
      throw error;
    }
    if (collisions.length) {
      mergedWorldNotices.set(id, collisions);
      log.warn(`Mundos del perfil ${id} vinculados a ${shared}; ${collisions.length} nombre(s) duplicado(s) se conservaron con sufijo Ruby.`);
    }
    log.info(`Mundos del perfil ${id} vinculados a ${shared}`);
    return shared;
  }
  function copyTreeWithoutLinks(source, destination) {
    fs.mkdirSync(destination, { recursive: false });
    for (const entry of entries(source)) {
      if (entry.isSymbolicLink()) continue;
      const from = path.join(source, entry.name), to = path.join(destination, entry.name);
      if (entry.isDirectory()) copyTreeWithoutLinks(from, to);
      else if (entry.isFile()) fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    }
  }
  function ensureIsolated(id) {
    const local = profileSaves(id), shared = officialSaves();
    mkdirSafe(profileDir(id)); mkdirSafe(path.dirname(shared)); mkdirSafe(shared);
    let stat;
    try { stat = fs.lstatSync(local); }
    catch (error) { if (error.code !== 'ENOENT') throw error; fs.mkdirSync(local); return local; }
    if (!isLink(stat)) {
      if (!stat.isDirectory()) throw new Error('La ruta saves de esta instancia no es segura.');
      return local;
    }
    if (!samePath(local, shared)) throw new Error('La carpeta saves apunta a una ruta desconocida. Ruby no la modificó.');
    assertNoActiveGame(shared);
    const stamp = crypto.randomBytes(5).toString('hex'), temp = path.join(profileDir(id), `.saves-copy-${stamp}`);
    try {
      copyTreeWithoutLinks(shared, temp);
      removeLink(local);
      fs.renameSync(temp, local);
    } catch (error) {
      try { fs.rmSync(temp, { recursive: true, force: true }); } catch {}
      throw new Error('No se pudo crear la copia aislada de los mundos. La configuración anterior se conserva: ' + error.message);
    }
    log.info(`Mundos compartidos copiados a la instancia aislada ${id}`);
    return local;
  }
  function ensureSaves(id, share = true) { return share ? ensureShared(id) : ensureIsolated(id); }

  function timestamp(date = new Date()) {
    const pad = value => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}`;
  }
  function backupDir(profile) {
    const home = profile.shareSaves === false ? profileDir(profile.id) : officialMinecraft();
    return path.join(home, 'backups', 'ruby-client');
  }
  function hasWorlds(folder) { return entries(folder).some(entry => entry.isDirectory() && !entry.isSymbolicLink()); }
  async function makeBackup(folder, profile, onProgress = () => {}) {
    if (!hasWorlds(folder)) return null;
    const ZipArchive = await getZipArchiveClass();
    const targetDir = backupDir(profile); mkdirSafe(path.dirname(targetDir)); mkdirSafe(targetDir);
    const base = timestamp(), target = path.join(targetDir, base + '.zip');
    let unique = target, suffix = 2;
    while (fs.existsSync(unique)) unique = path.join(targetDir, `${base}_${String(suffix++).padStart(2, '0')}.zip`);
    return new Promise((resolve, reject) => {
      const output = fs.createWriteStream(unique, { flags: 'wx', mode: 0o600 });
      const archive = new ZipArchive({ zlib: { level: 4 } });
      let settled = false;
      const fail = error => {
        if (settled) return; settled = true;
        try { output.destroy(); } catch {}
        try { fs.rmSync(unique, { force: true }); } catch {}
        reject(error);
      };
      output.on('close', () => {
        if (settled) return;
        settled = true;
        try {
          const files = fs.readdirSync(targetDir).filter(name => /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}(?:_\d+)?\.zip$/i.test(name))
            .map(name => ({ name, time: fs.statSync(path.join(targetDir, name)).mtimeMs }))
            .sort((a, b) => b.time - a.time);
          try { for (const old of files.slice(5)) fs.rmSync(path.join(targetDir, old.name), { force: true }); }
          catch (error) { log.warn('Se creó el respaldo, pero no se pudo depurar un respaldo antiguo: ' + error.message); }
          log.info(`Respaldo preventivo de mundos: ${unique}`);
          resolve(unique);
        } catch (error) { reject(error); }
      });
      output.on('error', fail); archive.on('error', fail);
      archive.on('warning', fail);
      let lastProgressAt = 0;
      archive.on('progress', progress => {
        const now = Date.now();
        if (now - lastProgressAt < 750) return;
        lastProgressAt = now;
        onProgress({ entries: progress.entries && progress.entries.processed || 0, bytes: progress.fs && progress.fs.processedBytes || 0 });
      });
      archive.pipe(output);
      try {
        for (const entry of entries(folder)) {
          if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
          const world = path.join(folder, entry.name), stat = fs.lstatSync(world);
          if (stat.isDirectory() && !stat.isSymbolicLink()) archive.directory(world, entry.name);
        }
        Promise.resolve(archive.finalize()).catch(fail);
      } catch (error) { fail(error); }
    });
  }
  function recentSessionLocks(folder) {
    const threshold = Date.now() - 2 * 60 * 1000, found = [];
    for (const entry of entries(folder)) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const lock = path.join(folder, entry.name, 'session.lock');
      try {
        const stat = fs.lstatSync(lock);
        if (stat.isFile() && !stat.isSymbolicLink() && stat.mtimeMs >= threshold) found.push({ world: entry.name, modifiedAt: stat.mtimeMs });
      } catch {}
    }
    return found;
  }
  function lockPath(folder) {
    const key = process.platform === 'win32' ? real(folder).toLowerCase() : real(folder);
    const id = crypto.createHash('sha256').update(key).digest('hex').slice(0, 32);
    return { key, file: path.join(paths.base, 'world-locks', id + '.json') };
  }
  function pidAlive(pid) {
    if (!Number.isInteger(pid) || pid < 1) return false;
    try { process.kill(pid, 0); return true; }
    catch (error) { return error.code === 'EPERM'; }
  }
  function acquire(profile, folder) {
    const { key, file } = lockPath(folder);
    const reserved = locks.get(profile.id);
    if (reserved && reserved.key === key) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, profileId: profile.id, startedAt: Date.now() })); }
      finally { fs.closeSync(fd); }
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let current = null; try { current = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
      if (current && pidAlive(Number(current.pid))) {
        const busy = new Error('Otra instancia de Ruby Client ya está usando estos mundos. Cierra primero Minecraft en esa instancia.');
        busy.code = 'WORLDS_IN_USE'; throw busy;
      }
      try { fs.rmSync(file, { force: true }); }
      catch { const busy = new Error('Los mundos siguen bloqueados por otra ejecución de Ruby Client.'); busy.code = 'WORLDS_IN_USE'; throw busy; }
      return acquire(profile, folder);
    }
    locks.set(profile.id, { key, file });
  }
  function release(profileId) {
    const own = locks.get(profileId); if (!own) return;
    locks.delete(profileId);
    try {
      const current = JSON.parse(fs.readFileSync(own.file, 'utf8'));
      if (Number(current.pid) === process.pid && current.profileId === profileId) fs.rmSync(own.file, { force: true });
    } catch (error) { if (error.code !== 'ENOENT') log.warn('No se pudo liberar el bloqueo de mundos: ' + error.message); }
  }
  async function check(profile) {
    const local = profileSaves(profile.id), target = profile.shareSaves !== false ? officialSaves() : local;
    const scanStartedAt = Date.now();
    const scan = await assertNoActiveGameAsync([local, target]);
    log.info(`Comprobación asíncrona de procesos Java y mundos: ${Date.now() - scanStartedAt} ms.`);
    const folder = ensureSaves(profile.id, profile.shareSaves !== false);
    acquire(profile, folder);
    const sessionLocks = recentSessionLocks(folder);
    const migratedWorlds = mergedWorldNotices.get(profile.id) || [];
    mergedWorldNotices.delete(profile.id);
    return { shared: profile.shareSaves !== false, savesDir: folder, busy: false, migratedWorlds,
      sessionLocks: sessionLocks.map(({ world, modifiedAt }) => ({ world, modifiedAt })),
      lockScanAvailable: scan.available,
      warning: sessionLocks.length ? 'Un archivo session.lock se modificó hace menos de dos minutos. Puede ser una partida que sigue abierta; cierra Minecraft antes de continuar.' : !scan.available ? 'Ruby no pudo consultar los procesos Java de Windows. Comprueba que no haya otra instancia de Minecraft abierta antes de continuar.' : null };
  }
  async function prepareLaunch(profile, { allowRecentLock = false, onProgress = () => {} } = {}) {
    const folder = ensureSaves(profile.id, profile.shareSaves !== false);
    const reservation = locks.get(profile.id), expected = lockPath(folder);
    const scan = reservation && reservation.key === expected.key ? { available: true, items: [] } : await assertNoActiveGameAsync([profileSaves(profile.id), folder]);
    const sessionLocks = recentSessionLocks(folder);
    if (sessionLocks.length && !allowRecentLock) {
      const warning = new Error('Un mundo tiene un session.lock reciente. Comprueba que Minecraft y el Launcher oficial estén cerrados antes de iniciar; si ya los cerraste, puedes confirmar el aviso y volver a intentar.');
      warning.code = 'WORLD_LOCK_WARNING'; warning.sessionLocks = sessionLocks.map(item => item.world); throw warning;
    }
    if (!scan.available && !allowRecentLock) {
      const warning = new Error('No se pudo comprobar si Minecraft externo mantiene un mundo abierto. Cierra cualquier otra instancia antes de continuar.');
      warning.code = 'WORLD_LOCK_WARNING'; throw warning;
    }
    acquire(profile, folder);
    try {
      const versionChanged = profile.lastLaunchedMc !== profile.mc;
      const backup = versionChanged && hasWorlds(folder) ? await makeBackup(folder, profile, onProgress) : null;
      return { savesDir: folder, shared: profile.shareSaves !== false, backup, versionChanged };
    } catch (error) { release(profile.id); throw error; }
  }
  function setMode(id, share) {
    const shared = !!share;
    assertNoActiveGame([profileSaves(id), officialSaves()]);
    return ensureSaves(id, shared);
  }
  return { officialMinecraft, officialSaves, profileSaves, ensureSaves, setMode, check, prepareLaunch, release, cancel: release, hasWorlds };
}

module.exports = makeWorlds;
