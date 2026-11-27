const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const { json, download, pool, safeJoin } = require('./net');
const { hostArch, javaMajorFallback } = require('./java-runtime');
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const META = { fabric: 'https://meta.fabricmc.net/v2', quilt: 'https://meta.quiltmc.org/v3' };
function getPlatformInfo(platform = process.platform, env = process.env, nodeArch = process.arch) {
  const name = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'osx' : 'linux';
  const arch = hostArch(platform, env, nodeArch);
  const javaArch = arch === 'x64' ? 'amd64' : arch === 'x86' ? 'x86' : arch === 'arm64' ? 'aarch64' : '';
  const classifierArch = arch === 'x64' ? '64' : arch === 'x86' ? '32' : arch === 'arm64' ? 'arm64' : '';
  return { name, arch, javaArch, classifierArch, release: os.release() };
}
function libraryAllowed(lib, features = {}, platform = getPlatformInfo()) {
  if (!lib.rules || !lib.rules.length) return true;
  let allowed = false;
  for (const rule of lib.rules) {
    const r = rule.os || {};
    let archMatch = true, versionMatch = true;
    try { if (r.arch) archMatch = new RegExp(r.arch).test(platform.javaArch); } catch { archMatch = false; }
    try { if (r.version) versionMatch = new RegExp(r.version).test(platform.release); } catch { versionMatch = false; }
    const osMatch = !r.name || r.name === platform.name;
    const featureMatch = Object.entries(rule.features || {}).every(([key, value]) => features[key] === value);
    if (osMatch && archMatch && versionMatch && featureMatch) allowed = rule.action === 'allow';
  }
  return allowed;
}
module.exports = function makeVersions({ paths, log, runInstaller: suppliedInstaller, platformInfo: suppliedPlatformInfo } = {}) {
  const resolvePlatformInfo = typeof suppliedPlatformInfo === 'function' ? suppliedPlatformInfo : getPlatformInfo;
  let man = null, manifestLoad = null, loaderIndexLoad = null; const installing = new Map();
  const cacheJson = async (file, url, validate = () => true) => {
    const f = path.join(paths.cache, file);
    try {
      const d = await json(url);
      if (!validate(d)) throw new Error('La respuesta oficial no tiene el formato esperado.');
      fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(d)); return d;
    } catch (e) {
      if (fs.existsSync(f)) {
        try {
          const cached = JSON.parse(fs.readFileSync(f, 'utf8'));
          if (validate(cached)) { log.warn('Sin conexión o respuesta inválida: usando caché de ' + file); return cached; }
        } catch {}
      }
      throw e;
    }
  };
  async function manifest({ refresh = false } = {}) {
    if (refresh) man = null;
    if (man) return man;
    if (!manifestLoad) manifestLoad = (async () => {
      try {
        const file = path.join(paths.cache, 'version_manifest_v2.json');
        if (!refresh) {
          try {
            const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (cached && Array.isArray(cached.versions) && cached.versions.every(v => v && typeof v.id === 'string' && typeof v.type === 'string')) {
              man = cached;
              // Entrega el catálogo guardado de inmediato y renueva la caché mientras se usa el launcher.
              setTimeout(() => { cacheJson('version_manifest_v2.json', MANIFEST, value => value && Array.isArray(value.versions) && value.versions.every(v => v && typeof v.id === 'string' && typeof v.type === 'string')).then(value => { man = value; }).catch(error => log.warn('No se pudo actualizar el manifiesto de versiones: ' + error.message)); }, 0);
              return cached;
            }
          } catch {}
        }
        const result = await cacheJson('version_manifest_v2.json', MANIFEST, value => value && Array.isArray(value.versions) && value.versions.every(v => v && typeof v.id === 'string' && typeof v.type === 'string'));
        man = result;
        return man;
      } catch (e) { throw new Error('No se pudo obtener la lista de versiones de Minecraft: ' + e.message); }
      finally { manifestLoad = null; }
    })();
    return manifestLoad;
  }
  const list = async options => (await manifest(options)).versions.map(v => ({ id: v.id, type: v.type, releaseTime: v.releaseTime }));
  const entry = async id => (await manifest()).versions.find(v => v.id === id);
  const has = async id => !!(await entry(id));
  async function javaMajor(id) {   // El JSON de una versión oficial es inmutable; usa caché local para abrir el detalle sin esperar a la red.
    const e = await entry(id); if (!e) throw new Error('Versión de Minecraft desconocida: ' + id);
    const file = path.join(paths.cache, 'versions', id + '.json');
    try { const cached = JSON.parse(fs.readFileSync(file, 'utf8')), major = Number(cached.javaVersion && cached.javaVersion.majorVersion); if (Number.isInteger(major) && major >= 8 && major <= 99) return major; } catch {}
    const v = await cacheJson(path.join('versions', id + '.json'), e.url), mv = Number(v.javaVersion && v.javaVersion.majorVersion) || javaMajorFallback(id); return mv;
  }
  const runJar = (java, args, cwd, emit) => new Promise((res, rej) => {
    let p;
    try { p = spawn(java, args, { cwd, windowsHide: true }); } catch (error) { rej(error); return; }
    const tail = [], on = d => { for (const l of String(d).split('\n')) if (l.trim()) { tail.push(l.trim()); if (tail.length > 20) tail.shift(); } if (emit && tail.length) emit('task', { label: tail[tail.length - 1].slice(0, 110) }); };
    p.stdout?.on('data', on); p.stderr?.on('data', on); p.once('error', rej);
    p.once('close', c => c === 0 ? res() : rej(new Error(`El instalador terminó con código ${c}: ${tail.slice(-3).join(' | ')}`)));
  });
  const runInstaller = suppliedInstaller || runJar;
  async function writeProfileJson(kind, mc, lv) {
    const prof = await json(`${META[kind]}/versions/loader/${encodeURIComponent(mc)}/${encodeURIComponent(lv)}/profile/json`);
    const d = path.join(paths.root, 'versions', prof.id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, prof.id + '.json'), JSON.stringify(prof)); return prof.id;
  }
  async function installLoader({ mc, loader, loaderVersion, javaPath, emit }) {
    if (loader === 'vanilla') return { custom: null, loaderVersion: null };
    if (loader === 'fabric' || loader === 'quilt') {
      let lv = loaderVersion;
      if (!lv) {
        const l = await json(`${META[loader]}/versions/loader/${encodeURIComponent(mc)}`);
        if (!l.length) throw new Error(`${loader} no está disponible para Minecraft ${mc}`);
        lv = (l.find(e => loader === 'fabric' ? e.loader.stable : !/alpha|beta|rc|pre/i.test(e.loader.version)) || l[0]).loader.version;
      }
      emit && emit('task', { label: `Instalando ${loader} ${lv}…` }); return { custom: await writeProfileJson(loader, mc, lv), loaderVersion: lv };
    }
    if (!['forge', 'neoforge'].includes(loader)) throw new Error('Cargador desconocido: ' + loader);
    let lv = loaderVersion, url;
    if (loader === 'forge') {
      if (!lv) { const p = (await json('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json')).promos; lv = p[mc + '-recommended'] || p[mc + '-latest']; if (!lv) throw new Error('No hay Forge para Minecraft ' + mc); }
      url = `https://maven.minecraftforge.net/net/minecraftforge/forge/${mc}-${lv}/forge-${mc}-${lv}-installer.jar`;
    } else {
      if (!lv) {
        const [, mi, pa] = mc.split('.'), pre = `${mi}.${pa || 0}.`;
        const vs = (await json('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge')).versions.filter(x => x.startsWith(pre) && !/alpha|beta/.test(x));
        if (!vs.length) throw new Error(`No hay NeoForge para Minecraft ${mc} (existe desde la 1.20.2)`); lv = vs[vs.length - 1];
      }
      url = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${lv}/neoforge-${lv}-installer.jar`;
    }
    const root = paths.root, vdir = path.join(root, 'versions'); fs.mkdirSync(vdir, { recursive: true });
    const lp = path.join(root, 'launcher_profiles.json'); if (!fs.existsSync(lp)) fs.writeFileSync(lp, JSON.stringify({ profiles: {} }));
    const jar = path.join(paths.cache, 'installers', `${loader}-${lv}-installer.jar`); emit && emit('task', { label: `Descargando instalador de ${loader} ${lv}…` });
    await download(url, jar);
    const before = new Set(fs.readdirSync(vdir)); emit && emit('task', { label: `Instalando ${loader} ${lv} (puede tardar unos minutos)…` });
    await runInstaller(javaPath, ['-jar', jar, '--installClient', root], root, emit);
    const isMine = d => d.includes(lv) && (loader === 'neoforge' ? d.includes('neoforge') : d.includes('forge') && !d.includes('neoforge'));
    const id = fs.readdirSync(vdir).find(d => !before.has(d) && isMine(d)) || fs.readdirSync(vdir).find(isMine);
    if (!id) throw new Error('El instalador de ' + loader + ' terminó pero no se encontró la versión instalada'); return { custom: id, loaderVersion: lv };
  }
  function loaderIndex() {
    if (loaderIndexLoad) return loaderIndexLoad;
    loaderIndexLoad = (async () => {
    const file=path.join(paths.cache,'loader-compatibility.json'), now=Date.now(), ttl=7*24*60*60*1000;let cached=null;
    try{cached=JSON.parse(fs.readFileSync(file,'utf8'));}catch{}
    if(cached&&now-cached.updatedAt<ttl)return cached.data;
    const sources=await Promise.allSettled([
      json(META.fabric+'/versions/game'),
      json(META.quilt+'/versions/game'),
      json('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'),
      json('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge')
    ]);
    const data={vanilla:[],fabric:null,quilt:null,forge:null,neoforge:null};
    const hadFreshSource=sources.some(x=>x.status==='fulfilled');
    if(sources[0].status==='fulfilled')data.fabric=sources[0].value.map(x=>x.version).filter(Boolean);
    if(sources[1].status==='fulfilled')data.quilt=sources[1].value.map(x=>x.version).filter(Boolean);
    if(sources[2].status==='fulfilled')data.forge=[...new Set(Object.keys(sources[2].value.promos||{}).map(k=>k.replace(/-(?:recommended|latest)$/,'')).filter(x=>/^\d+\.\d+(?:\.\d+)?$/.test(x)))];
    if(sources[3].status==='fulfilled')data.neoforge=[...new Set((sources[3].value.versions||[]).map(x=>{const m=/^(\d+)\.(\d+)\./.exec(x);return m?'1.'+m[1]+'.'+m[2]:null;}).filter(Boolean))];
    if(cached)for(const key of ['fabric','quilt','forge','neoforge'])if(!data[key]&&Array.isArray(cached.data[key]))data[key]=cached.data[key];
    if(!hadFreshSource&&cached)return cached.data;
    if(!cached&&['fabric','quilt','forge','neoforge'].every(k=>!data[k]))throw new Error('No se pudo consultar compatibilidad de cargadores.');
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify({updatedAt:now,data}));return data;
    })().finally(() => { loaderIndexLoad = null; });
    return loaderIndexLoad;
  }
  async function loadersFor(mc) {
    const ix=await loaderIndex();return ['vanilla','fabric','quilt','forge','neoforge'].filter(l=>l==='vanilla'||Array.isArray(ix[l])&&ix[l].includes(String(mc)));
  }
  const installed = async id => {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(String(id))) return false;
    const dir = path.join(paths.root, 'versions', id), meta = path.join(dir, id + '.json'), jar = path.join(dir, id + '.jar'), marker = path.join(dir, '.xtl-installed.json');
    try { const [v,m]=[JSON.parse(fs.readFileSync(meta,'utf8')),JSON.parse(fs.readFileSync(marker,'utf8'))]; return v.id===id&&m.id===id&&fs.statSync(jar).size>0; } catch { return false; }
  };
  function markInstalled(id) {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(String(id))) return false;
    const dir=path.join(paths.root,'versions',id), meta=path.join(dir,id+'.json'), jar=path.join(dir,id+'.jar');
    try { const v=JSON.parse(fs.readFileSync(meta,'utf8')); if(v.id!==id||!fs.statSync(jar).size)return false; fs.writeFileSync(path.join(dir,'.xtl-installed.json'),JSON.stringify({id,installedAt:Date.now()})); return true; } catch { return false; }
  }
  async function installVanilla(id, emit, { features = {} } = {}) {
    id = String(id); if (!/^[A-Za-z0-9._-]{1,64}$/.test(id)) throw new Error('Identificador de versi??n no v??lido.'); if (await installed(id)) return { id, installed: true, files: 0, cached: true }; const e = await entry(id); if (!e) throw new Error('La versión no existe en el manifiesto oficial de Minecraft.');
    if (installing.has(id)) return installing.get(id);
    const job = (async () => {
      const root = paths.root, vdir = path.join(root, 'versions', id), vfile = path.join(vdir, id + '.json');
      fs.mkdirSync(vdir, { recursive: true });
      const v = await cacheJson(path.join('versions', id + '.json'), e.url);
      fs.writeFileSync(vfile, JSON.stringify(v));
      const platform = resolvePlatformInfo(), launchFeatures = { is_demo_user: false, has_custom_resolution: false, has_quick_plays_support: false, ...features };
      if (!v.downloads?.client?.url) throw new Error('Minecraft no public?? el archivo ejecutable para esta versi??n.');
      const jobs = [];
      const add = (url, dest, sha1) => { if (url && dest) jobs.push({ url, dest, sha1 }); };
      if (v.downloads?.client) add(v.downloads.client.url, path.join(vdir, id + '.jar'), v.downloads.client.sha1);
      for (const lib of v.libraries || []) {
        if (!libraryAllowed(lib, launchFeatures, platform)) continue;
        let a = lib.downloads?.artifact;
        // Some older Mojang metadata lists native classifiers only. Synthesizing
        // a plain artifact from `name` creates URLs that do not exist, e.g.
        // jinput-platform-2.0.5.jar (the real files are OS-specific classifiers).
        // Keep the Maven fallback only for legacy entries with no classifier data.
        if (!a && lib.name && !Object.keys(lib.downloads?.classifiers || {}).length) { const parts=lib.name.split(':'); if(parts.length>=3){const file=parts[1]+'-'+parts[2]+(parts[3]?'-'+parts[3]:'')+'.jar', rel=parts[0].replaceAll('.','/')+'/'+parts[1]+'/'+parts[2]+'/'+file; a={path:rel,url:(lib.url||'https://libraries.minecraft.net/').replace(/\/$/,'')+'/'+rel}; } }
        if (a?.path) add(a.url, safeJoin(path.join(root, 'libraries'), a.path), a.sha1);
        const nativeKey = lib.natives && lib.natives[platform.name];
        if (nativeKey) {
          const classifier = nativeKey.replaceAll('${arch}', platform.classifierArch), n = lib.downloads?.classifiers?.[classifier];
          if (n?.path) add(n.url, safeJoin(path.join(root, 'libraries'), n.path), n.sha1);
        }
      }
      if (v.logging?.client?.file?.url) add(v.logging.client.file.url, path.join(root, 'assets', 'log_configs', path.basename(v.logging.client.file.id || 'client.xml')), v.logging.client.file.sha1);
      let assets = [];
      if (v.assetIndex?.url) {
        const indexPath = path.join(root, 'assets', 'indexes', (v.assetIndex.id || id) + '.json');
        add(v.assetIndex.url, indexPath, v.assetIndex.sha1);
        await pool([{ url:v.assetIndex.url, dest:indexPath, sha1:v.assetIndex.sha1 }], f => download(f.url, f.dest, { sha1:f.sha1 }), 1);
        const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        assets = Object.values(index.objects || {}).map(o => ({ url:'https://resources.download.minecraft.net/' + o.hash.slice(0,2) + '/' + o.hash, dest:path.join(root,'assets','objects',o.hash.slice(0,2),o.hash), sha1:o.hash }));
        jobs.splice(jobs.findIndex(x => x.dest === indexPath), 1);
      }
      const uniqueFiles = [...new Map(jobs.concat(assets).map(f => [f.dest, f])).values()];
      const total = uniqueFiles.length; let done = 0;
      emit && emit('task', { label: 'Preparando Minecraft ' + id + ' (' + total + ' archivos)' });
      const run = async f => { await download(f.url, f.dest, { sha1:f.sha1 }); done++; if (emit) emit('progress', { label:'Minecraft ' + id, cur:done, total }); };
      await pool(uniqueFiles, run, 10);
      if (!markInstalled(id)) throw new Error('Los archivos de Minecraft ' + id + ' no superaron la verificación final.');
      log.info('Archivos oficiales instalados para Minecraft ' + id);
      emit && emit('task', { label: 'Minecraft ' + id + ' quedó instalado' });
      return { id, installed: true, files: total, profileJson: vfile };
    })();
    installing.set(id, job);
    try { return await job; } finally { installing.delete(id); }
  }
  const installedList = async () => { const dir = path.join(paths.root, 'versions'); let ids=[]; try { ids=fs.readdirSync(dir); } catch {} const out=[]; for (const id of ids) if (await installed(id)) out.push(id); return out; };
  function removeCustomVersion(id, loader) {
    const patterns = { fabric: /^fabric-loader-[a-z0-9._+-]+$/i, quilt: /^quilt-loader-[a-z0-9._+-]+$/i, forge: /^\d+(?:\.\d+){1,3}-forge-[a-z0-9._+-]+$/i, neoforge: /^\d+(?:\.\d+){1,3}-neoforge-[a-z0-9._+-]+$/i };
    const value = String(id || ''), base = path.resolve(paths.root, 'versions'), target = path.resolve(base, value);
    if (!patterns[loader]?.test(value) || !target.startsWith(base + path.sep)) return false;
    let stat; try { stat = fs.lstatSync(target); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('La versión del cargador no es una carpeta segura; no se eliminó: ' + value);
    fs.rmSync(target, { recursive: true, force: false, maxRetries: 8, retryDelay: 200 });
    return true;
  }
  return { list, has, entry, javaMajor, installLoader, installVanilla, installed, installedList, loadersFor, loaderIndex, markInstalled, manifest, removeCustomVersion };
};
module.exports.platformInfo = getPlatformInfo;
module.exports.libraryAllowed = libraryAllowed;
module.exports.javaMajorFallback = javaMajorFallback;
