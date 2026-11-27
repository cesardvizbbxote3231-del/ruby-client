const fs = require('fs'), path = require('path'), { execFile } = require('child_process');
const { download } = require('./net'), { extractZip } = require('./zip');
const WIN = process.platform === 'win32', EXE = WIN ? 'java.exe' : 'java';
const { hostArch, adoptiumArch, javaArch, isArchCompatible } = require('./java-runtime');
const parseMajor = t => { const m = /version "(\d+)(?:\.(\d+))?/.exec(t || ''); return m ? (+m[1] === 1 ? +m[2] : +m[1]) : 0; };
const parseProperties = text => Object.fromEntries([...String(text || '').matchAll(/^\s*([\w.]+)\s*=\s*(.*?)\s*$/gm)].map(m => [m[1], m[2]]));
function findJavaInPath(pathValue = process.env.PATH, pathExt = process.env.PATHEXT, platform = process.platform) {
  const executable = platform === 'win32' ? 'java.exe' : 'java';
  for (const folder of String(pathValue || '').split(path.delimiter).filter(Boolean)) {
    const candidate = path.resolve(folder, executable);
    try { if (fs.statSync(candidate).isFile()) return candidate; } catch {}
  }
  // Windows PATH can contain a Java wrapper with another PATHEXT suffix.
  if (platform === 'win32') {
    const suffixes = [...new Set(String(pathExt || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map(x => x.toLowerCase()))];
    for (const folder of String(pathValue || '').split(path.delimiter).filter(Boolean)) {
      for (const suffix of suffixes) {
        const candidate = path.resolve(folder, 'java' + suffix);
        try { if (fs.statSync(candidate).isFile()) return candidate; } catch {}
      }
    }
  }
  return null;
}
const probe = bin => new Promise(res => execFile(bin, ['-XshowSettings:properties', '-version'], { timeout: 8000, windowsHide: true }, (e, so, se) => {
  const output = String(se || '') + String(so || ''), major = parseMajor(output), properties = parseProperties(output), arch = javaArch(properties);
  res(major ? { path: bin, major, arch, bits: properties['sun.arch.data.model'] || null, compatible: isArchCompatible({ arch }) } : null);
}));
async function findCompatibleJava(candidates, major, probeJava = probe, batchSize = 4) {
  for (let i = 0; i < candidates.length; i += batchSize) {
    const batch = await Promise.all(candidates.slice(i, i + batchSize).map(candidate => Promise.resolve().then(() => probeJava(candidate)).catch(() => null)));
    const match = batch.find(info => info && info.major === Number(major) && info.compatible);
    if (match) return match;
  }
  return null;
}
function walkBin(dir, depth = 0) {
  if (depth > 6) return null;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  if (path.basename(dir).toLowerCase() === 'bin') {
    const binary = entries.find(entry => entry.isFile() && entry.name.toLowerCase() === EXE.toLowerCase());
    if (binary) return path.join(dir, binary.name);
  }
  // Temurin archives usually nest the runtime under one directory. Search for
  // its bin folder before walking large jmods/lib trees on a cold launch.
  const dirs = entries.filter(entry => entry.isDirectory());
  const bins = dirs.filter(entry => entry.name.toLowerCase() === 'bin');
  for (const entry of bins) {
    const found = walkBin(path.join(dir, entry.name), depth + 1);
    if (found) return found;
  }
  for (const entry of dirs) {
    if (entry.name.toLowerCase() === 'bin') continue;
    const found = walkBin(path.join(dir, entry.name), depth + 1);
    if (found) return found;
  }
  return null;
}
module.exports = function makeJava({ paths, log }) {
  const findManaged = v => walkBin(path.join(paths.java, String(v)));
  const resolvedCache = new Map();
  async function systemCandidates() {
    const c = [], add = p => { if (p && !c.includes(p)) c.push(p); }, H = process.env;
    if (H.JAVA_HOME) add(path.join(H.JAVA_HOME, 'bin', EXE));
    const roots = WIN ? ['Java', 'Eclipse Adoptium', 'Microsoft', 'Zulu', 'BellSoft', 'Amazon Corretto', 'Semeru'].flatMap(n => [H.ProgramFiles, H['ProgramFiles(x86)']].filter(Boolean).map(b => path.join(b, n)))
      : ['/usr/lib/jvm', '/Library/Java/JavaVirtualMachines', path.join(H.HOME || '', '.sdkman/candidates/java')];
    const entries = await Promise.all(roots.map(root => fs.promises.readdir(root).catch(() => [])));
    entries.forEach((names, index) => { for (const name of names) { add(path.join(roots[index], name, 'bin', EXE)); add(path.join(roots[index], name, 'Contents', 'Home', 'bin', EXE)); } });
    add(findJavaInPath());
    return c;
  }
  async function installManaged(v, emit) {
    const have = findManaged(v);
    if (have) { const info = await probe(have); if (info && info.major === +v && info.compatible) return have; }
    const expectedArch = hostArch();
    if (!expectedArch) throw new Error('No se pudo determinar la arquitectura de este equipo para instalar Java.');
    const dir = path.join(paths.java, String(v)); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const o = WIN ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux', a = adoptiumArch(expectedArch), f = path.join(dir, WIN ? 'java.zip' : 'java.tgz');
    if (!a) throw new Error('Eclipse Temurin no ofrece un runtime compatible con la arquitectura ' + expectedArch + '.');
    emit && emit('task', { label: `Descargando Java ${v} (Eclipse Temurin)…` }); log.info(`Descargando Temurin ${v} (${o}/${a})`);
    await download(`https://api.adoptium.net/v3/binary/latest/${v}/ga/${o}/${a}/jre/hotspot/normal/eclipse`, f, { onProgress: p => emit && emit('progress', { label: `Java ${v} · descarga`, cur: p.received, total: p.total }) });
    emit && emit('task', { label: `Instalando Java ${v}…` });
    try {
      if (WIN) extractZip(fs.readFileSync(f), dir); else await new Promise((res, rej) => execFile('tar', ['-xzf', f, '-C', dir], { windowsHide: true }, e => e ? rej(e) : res()));
      fs.rmSync(f, { force: true });
      const bin = findManaged(v), info = bin && await probe(bin);
      if (!info || info.major !== +v || !info.compatible) throw new Error('El runtime descargado no coincide con Java ' + v + ' y la arquitectura ' + expectedArch + '.');
      resolvedCache.set(`${v}|auto`, { path: bin, major: info.major, mtimeMs: fs.statSync(bin).mtimeMs, checkedAt: Date.now() });
      log.info('Java instalado: ' + bin + ' · ' + info.arch); return bin;
    } catch (error) { fs.rmSync(dir, { recursive: true, force: true }); throw error; }
  }
  async function detectSystem() {
    const c = await systemCandidates();
    const out = [], unique = new Set();
    // Probe a small bounded group in parallel instead of waiting on each
    // installed Java executable one by one.
    for (let i = 0; i < c.length; i += 4) {
      const batch = await Promise.all(c.slice(i, i + 4).map(async p => {
        try { return fs.existsSync(p) ? await probe(p) : null; } catch { return null; }
      }));
      for (const r of batch) {
        if (!r || !r.compatible) continue;
        let key = r.path;
        try { key = fs.realpathSync(r.path); } catch {}
        if (!unique.has(`${r.major}|${key}`)) { unique.add(`${r.major}|${key}`); out.push(r); }
      }
    }
    if (!out.length) { const r = await probe('java'); if (r && r.compatible) out.push(r); }
    return out;
  }
  async function list() {
    const managed = [];
    for (const major of [8, 16, 17, 21, 25]) {
      const candidate = findManaged(major), info = candidate && await probe(candidate);
      managed.push({ major, path: info && info.compatible && info.major === major ? candidate : null, managed: true, installed: !!(info && info.compatible && info.major === major) });
    }
    return { managed, system: (await detectSystem()).map(j => ({ ...j, managed: false, installed: true })) };
  }
  // 'auto' = Java gestionado (o uno del sistema con la misma versión); número = versión gestionada; ruta = Java del usuario
  async function resolve(required, pref, emit, { strictMajor = false, minimumMajor = false } = {}) {
    pref = pref == null ? 'auto' : String(pref);
    let cacheKey = `${required}|${pref}`;
    const cached = resolvedCache.get(cacheKey);
    if (cached && Date.now() - cached.checkedAt < 10 * 60 * 1000) {
      const majorMatches = strictMajor ? cached.major === Number(required) : !minimumMajor || cached.major >= Number(required);
      try { if (majorMatches && fs.existsSync(cached.path) && fs.statSync(cached.path).mtimeMs === cached.mtimeMs) return cached.path; } catch {}
      resolvedCache.delete(cacheKey);
    }
    if (pref !== 'auto' && !/^\d+$/.test(pref)) {
      const info = fs.existsSync(pref) && await probe(pref);
      const majorMismatch = !!info && (strictMajor ? info.major !== Number(required) : minimumMajor && info.major < Number(required));
      const issue = !info ? 'no existe o no se pudo ejecutar' : !info.compatible ? `tiene arquitectura ${info.arch || 'desconocida'} y este equipo necesita ${hostArch()}` : majorMismatch ? `es Java ${info.major} y Minecraft requiere Java ${strictMajor ? required : 'al menos ' + required}` : '';
      if (issue) {
        if (!strictMajor && !(minimumMajor && info && info.compatible && info.major < Number(required))) throw new Error(!info ? 'El Java elegido no es válido: ' + pref : !info.compatible ? `Java ${info.major} es de arquitectura ${info.arch || 'desconocida'}; este equipo necesita ${hostArch()}.` : `Java ${info.major} no coincide con Java ${required}, requerido por esta versión de Minecraft.`);
        log.warn(`Se omitió el Java manual porque ${issue}; se resolverá Java ${required} automáticamente.`);
        pref = 'auto';
        cacheKey = `${required}|auto`;
      } else {
        resolvedCache.set(cacheKey, { path: pref, major: info.major, mtimeMs: fs.statSync(pref).mtimeMs, checkedAt: Date.now() });
        return pref;
      }
    }
    if (/^\d+$/.test(pref) && (strictMajor ? +pref !== Number(required) : minimumMajor && +pref < Number(required))) {
      log.warn(`Se omitió la selección Java ${pref}; Minecraft requiere Java ${strictMajor ? required : 'al menos ' + required}.`);
      pref = 'auto';
      cacheKey = `${required}|auto`;
    }
    const want = pref === 'auto' ? required : +pref;
    if (want !== required) log.warn(`El perfil usa Java ${want} pero la versión pide Java ${required}`);
    const m = findManaged(want);
    if (m) { const info = await probe(m); if (info && info.major === want && info.compatible) { resolvedCache.set(cacheKey, { path: m, major: info.major, mtimeMs: fs.statSync(m).mtimeMs, checkedAt: Date.now() }); return m; } log.warn(`Se reparará el runtime Java ${want}: arquitectura o binario no válido.`); }
    if (pref === 'auto') {
      // Launch needs only the requested major. Stop probing later candidates as
      // soon as a compatible Java is found instead of starting every local JVM.
      const candidates = await systemCandidates();
      const match = await findCompatibleJava(candidates, want, candidate => {
        try { return fs.existsSync(candidate) ? probe(candidate) : null; } catch { return null; }
      });
      if (match) {
        log.info('Usando Java del sistema: ' + match.path);
        resolvedCache.set(cacheKey, { path: match.path, major: match.major, mtimeMs: fs.statSync(match.path).mtimeMs, checkedAt: Date.now() });
        return match.path;
      }
    }
    const installed = await installManaged(want, emit);
    try { const info = await probe(installed); if (info) resolvedCache.set(cacheKey, { path: installed, major: info.major, mtimeMs: fs.statSync(installed).mtimeMs, checkedAt: Date.now() }); } catch {}
    return installed;
  }
  return { findManaged, installManaged, detectSystem, list, resolve, probe, parseMajor, hostArch };
};
module.exports.findJavaInPath = findJavaInPath;
module.exports.findCompatibleJava = findCompatibleJava;
