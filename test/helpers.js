// Mundo simulado: Mojang, Fabric/Quilt/Forge, Adoptium, Modrinth, Microsoft/Xbox/Minecraft. Sin red real.
const crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process'), { EventEmitter } = require('events');
const sha1 = b => crypto.createHash('sha1').update(b).digest('hex');
const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p || 'xtl-'));
const PID = { notch: '069a79f444e94726a5befca90e38aaf5', alex: '853c80ef3c3749fdaa49938b674adae6' };
const NAMES = { [PID.notch]: 'Notch', [PID.alex]: 'AlexPro' };

function fakeJavaScript(extra = '') {   // un "java" de mentira: responde a -version y simula instaladores de Forge/NeoForge
  const arch = process.arch === 'arm64' ? 'aarch64' : process.arch === 'ia32' ? 'x86' : 'amd64', bits = arch === 'x86' ? '32' : '64';
  return `#!/bin/sh
if [ "$1" = "-XshowSettings:properties" ]; then echo '    os.arch = ${arch}' 1>&2; echo '    sun.arch.data.model = ${bits}' 1>&2; echo 'openjdk version "17.0.9" 2023-10-17' 1>&2; exit 0; fi
if [ "$1" = "-version" ]; then echo 'openjdk version "17.0.9" 2023-10-17' 1>&2; exit 0; fi
if [ "$1" = "-jar" ]; then ${extra} exit 0; fi
exit 0
`;
}
function makeJreTgz(dir, script) {   // paquete tar.gz estilo Adoptium: jdk-xx-jre/bin/java
  const root = path.join(dir, 'pkg', 'jdk-17.0.9+9-jre', 'bin'); fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'java'), script, { mode: 0o755 }); const out = path.join(dir, 'jre.tgz');
  execFileSync('tar', ['-czf', out, '-C', path.join(dir, 'pkg'), '.']); return fs.readFileSync(out);
}
function world() {
  const cfFiles = new Map();
  const w = { calls: [], files: new Map(), versionMetadata: {}, owns: true, invalidApp: false, xerr: 0, pending: 1, refreshBad: false, nextAcc: PID.notch, refreshN: 0, offline: false, skinPng: Buffer.from('89504e470d0a1a0a', 'hex'), sessionProfile: null, skinUploads: [], mrUpdates: {}, jre: null, forgeScript: null };
  const file = (name, content) => { const buf = Buffer.from(content); const url = `https://cdn.modrinth.com/data/${name}`; w.files.set(url, buf); return { url, filename: name, primary: true, hashes: { sha1: sha1(buf) }, size: buf.length }; };
  w.file = file;
  const ver = (id, project, num, name, deps = []) => ({ id, project_id: project, version_number: num, game_versions: ['1.20.1'], loaders: ['fabric'], version_type: 'release', files: [file(name, name + '@' + num)], dependencies: deps });
  w.mr = {   // proyectos de Modrinth simulados
    sodium: { id: 'AANobbMI', slug: 'sodium', title: 'Sodium', versions: [ver('v-sodium-2', 'AANobbMI', '0.5.8', 'sodium-0.5.8.jar')] },
    lithium: { id: 'gvQqBUqZ', slug: 'lithium', title: 'Lithium', versions: [ver('v-lith-1', 'gvQqBUqZ', '0.12.0', 'lithium-0.12.0.jar', [{ dependency_type: 'required', project_id: 'P7dR8mSH' }])] },
    'fabric-api': { id: 'P7dR8mSH', slug: 'fabric-api', title: 'Fabric API', versions: [ver('v-fapi-1', 'P7dR8mSH', '0.92.0', 'fabric-api-0.92.0.jar')] },
    modmenu: { id: 'mOgUt4GM', slug: 'modmenu', title: 'Mod Menu', versions: [ver('v-mm-1', 'mOgUt4GM', '7.2.2', 'modmenu-7.2.2.jar', [{ dependency_type: 'required', project_id: 'P7dR8mSH' }])] }
  };
  w.mr.old = ver('v-sodium-1', 'AANobbMI', '0.5.3', 'sodium-0.5.3.jar');   // versión antigua para probar actualizaciones
  w.pack = null; w.cfFiles = cfFiles; w.cfVersions = new Map(); w.cfSearchHits = [];
  w.profiles = { [PID.notch]: { id: PID.notch, name: 'Notch', skins: [{ id: 's1', state: 'ACTIVE', url: 'https://textures.minecraft.net/texture/abc123', variant: 'CLASSIC' }], capes: [] },
    [PID.alex]: { id: PID.alex, name: 'AlexPro', skins: [{ id: 's2', state: 'ACTIVE', url: 'https://textures.minecraft.net/texture/def456', variant: 'SLIM' }], capes: [] } };
  const body = init => { const b = init && init.body; if (!b) return {}; try { return JSON.parse(b); } catch { return Object.fromEntries(new URLSearchParams(String(b))); } };
  const manifest = { latest: { release: '1.21.1' }, versions: [
    { id: '1.21.1', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/a/1.21.1.json', releaseTime: '2024-08-08' },
    { id: '1.20.4', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/a/1.20.4.json', releaseTime: '2023-12-07' },
    { id: '1.20.1', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/a/1.20.1.json', releaseTime: '2023-06-12' },
    { id: '1.16.5', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/a/1.16.5.json', releaseTime: '2021-01-14' },
    { id: '24w14a', type: 'snapshot', url: 'https://piston-meta.mojang.com/v1/packages/a/24w14a.json', releaseTime: '2024-04-03' },
    { id: 'b1.7.3', type: 'old_beta', url: 'https://piston-meta.mojang.com/v1/packages/a/b1.7.3.json', releaseTime: '2011-07-07' }] };
  w.manifest = manifest;
  const javaOf = { '1.21.1': 21, '1.20.4': 17, '1.20.1': 17, '1.16.5': 8, '24w14a': 21 };
  w.fetch = async (url, init = {}) => {
    url = String(url); const u = new URL(url), m = (init.method || 'GET').toUpperCase(), b = body(init); w.calls.push({ url, m, b });
    if (w.offline) throw new TypeError('fetch failed (offline)');
    if (w.files.has(url)) return new Response(w.files.get(url));
    if (u.host === 'api.curseforge.com') {
      if (m === 'GET' && u.pathname === '/v1/games/432') return J({ data: { id: 432, name: 'Minecraft' } });
      if (m === 'POST' && u.pathname === '/v1/mods/files') return J({ data: b.fileIds.map(id => w.cfFiles.get(Number(id))).filter(Boolean) });
      if (m === 'GET' && u.pathname === '/v1/mods/search') return J({ data: w.cfSearchHits, pagination: { totalCount: w.cfSearchHits.length } });
      const cfVersionMatch = /^\/v1\/mods\/(\d+)\/files$/.exec(u.pathname);
      if (m === 'GET' && cfVersionMatch) return J({ data: w.cfVersions.get(Number(cfVersionMatch[1])) || [] });
    }
    if (url.endsWith('version_manifest_v2.json')) return J(manifest);
    let g; if ((g = /packages\/a\/(.+)\.json$/.exec(url))) return J(w.versionMetadata[g[1]] || (javaOf[g[1]] ? { id: g[1], javaVersion: { majorVersion: javaOf[g[1]] } } : { id: g[1] }));
    if (u.host === 'meta.fabricmc.net' || u.host === 'meta.quiltmc.org') {
      const kind = u.host.includes('fabric') ? 'fabric' : 'quilt', mc = u.pathname.split('/')[4];
      if (/\/profile\/json$/.test(u.pathname)) { const lv = u.pathname.split('/')[5]; return J({ id: `${kind}-loader-${lv}-${mc}`, inheritsFrom: mc, libraries: [] }); }
      return J([{ loader: { version: kind === 'fabric' ? '0.15.11' : '0.26.0', stable: true } }]);
    }
    if (u.host === 'api.adoptium.net') return new Response(w.jre);
    if (url.includes('promotions_slim.json')) return J({ promos: { '1.20.1-recommended': '47.2.0', '1.20.1-latest': '47.3.0' } });
    if (u.host === 'maven.neoforged.net' && u.pathname.includes('/api/maven/versions')) return J({ versions: ['21.1.0-beta', '21.1.50', '21.1.77', '20.4.100'] });
    if (u.host === 'maven.minecraftforge.net' || (u.host === 'maven.neoforged.net' && url.endsWith('.jar'))) return new Response('JAR');
    // ---- Modrinth ----
    if (u.host === 'api.modrinth.com') {
      const p = u.pathname.replace('/v2', '');
      if (p === '/search') { w.lastSearch = decodeURIComponent(u.search); const q = (u.searchParams.get('query') || '').toLowerCase(); const hits = Object.values(w.mr).filter(x => x.slug && (!q || x.title.toLowerCase().includes(q))).map(x => ({ project_id: x.id, slug: x.slug, title: x.title, description: 'Mod ' + x.title, downloads: 1234, author: 'tester', display_categories: ['optimization'], icon_url: null })); return J({ total_hits: hits.length, hits }); }
      if (p === '/tag/category') return J([{ name: 'optimization', project_type: 'mod', header: 'categories' }, { name: 'adventure', project_type: 'modpack', header: 'categories' }, { name: 'fabric', project_type: 'mod', header: 'loaders' }]);
      if ((g = /^\/project\/([^/]+)\/version$/.exec(p))) { const pr = w.mr[g[1]] || Object.values(w.mr).find(x => x.id === g[1]); if (!pr) return J({ error: 'not_found' }, 404);
        const want = u.searchParams.get('game_versions'); if (want && w.noCompat && w.noCompat.includes(pr.slug)) return J([]); return J(pr.versions); }
      if ((g = /^\/project\/([^/]+)$/.exec(p))) { const pr = w.mr[g[1]] || Object.values(w.mr).find(x => x.id === g[1]); return pr ? J({ id: pr.id, slug: pr.slug }) : J({ error: 'not_found' }, 404); }
      if (p === '/version_files') { const o = {}; for (const h of b.hashes) { const hit = Object.values(w.mr).flatMap(x => x.versions || []).concat([w.mr.old]).find(v => v.files[0].hashes.sha1 === h); if (hit) o[h] = hit; } return J(o); }
      if (p === '/version_files/update') { const o = {}; for (const h of b.hashes) { const hit = Object.values(w.mr).flatMap(x => x.versions || []).concat([w.mr.old]).find(v => v.files[0].hashes.sha1 === h); if (hit) o[h] = (w.mr[Object.values(w.mr).find(x => x.id === hit.project_id)?.slug] || { versions: [hit] }).versions[0]; } return J(o); }
      if (p === '/projects') return J(Object.values(w.mr).filter(x => x.slug).map(x => ({ id: x.id, title: x.title })));
      if ((g = /^\/version\/(.+)$/.exec(p))) { for (const x of Object.values(w.mr)) for (const v of x.versions || []) if (v.id === g[1]) return J(v); return J({}, 404); }
    }
    // ---- Microsoft / Xbox / Minecraft ----
    if (u.host === 'login.microsoftonline.com') {
      if (u.pathname.endsWith('/devicecode')) return J({ device_code: 'dc1', user_code: 'ABCD1234', verification_uri: 'https://www.microsoft.com/link', expires_in: 900, interval: 0 });
      if (b.grant_type === 'refresh_token') { if (w.refreshBad) return J({ error: 'invalid_grant', error_description: 'expired' }, 400); const id = b.refresh_token.split('|')[1]; return J({ access_token: 'ms|' + id, refresh_token: `rt|${id}|${++w.refreshN}`, expires_in: 3600 }); }
      if (w.pending > 0) { w.pending--; return J({ error: 'authorization_pending' }, 400); }
      return J({ access_token: 'ms|' + w.nextAcc, refresh_token: `rt|${w.nextAcc}|0`, expires_in: 3600 });
    }
    if (u.host === 'user.auth.xboxlive.com') return J({ Token: 'xbl|' + b.Properties.RpsTicket.slice(2), DisplayClaims: { xui: [{ uhs: 'uhs123' }] } });
    if (u.host === 'xsts.auth.xboxlive.com') return w.xerr ? J({ XErr: w.xerr }, 401) : J({ Token: 'xsts|' + b.Properties.UserTokens[0], DisplayClaims: { xui: [{ uhs: 'uhs123' }] } });
    if (url.endsWith('/login_with_xbox')) { if (w.invalidApp) return new Response('Invalid app registration', { status: 403 }); return J({ access_token: 'mc|' + b.identityToken.split('|').pop(), expires_in: w.mcTtl || 86400 }); }
    if (u.host === 'api.minecraftservices.com' && u.pathname === '/minecraft/profile/skins' && m === 'POST') {
      const authorization = new Headers(init.headers || {}).get('authorization') || '', id = authorization.split('|')[1], variant = init.body?.get?.('variant') || '', file = init.body?.get?.('file');
      const bytes = file?.arrayBuffer ? Buffer.from(await file.arrayBuffer()) : Buffer.alloc(0);
      w.skinUploads.push({ id, variant, bytes, authorization });
      const profile = w.profiles[id]; if (!profile) return J({ error: 'NOT_FOUND' }, 404);
      profile.skins = [{ id: 'uploaded-' + w.skinUploads.length, state: 'ACTIVE', url: 'https://textures.minecraft.net/texture/uploaded-' + w.skinUploads.length, variant: variant.toUpperCase() }];
      w.profiles[id] = profile;
      if (bytes.length) w.skinPng = bytes;
      if (w.sessionProfile) {
        const textures = { textures: { SKIN: { url: profile.skins[0].url, metadata: { model: variant } } } };
        w.sessionProfile = { ...w.sessionProfile, properties: [{ name: 'textures', value: Buffer.from(JSON.stringify(textures)).toString('base64') }] };
      }
      return J(profile);
    }
    if (u.host === 'api.minecraftservices.com' && u.pathname === '/minecraft/profile' && m === 'GET') {
      const authorization = new Headers(init.headers || {}).get('authorization') || '', id = authorization.split('|')[1];
      return w.profiles[id] ? J(w.profiles[id]) : J({ error: 'NOT_FOUND' }, 404);
    }
    if (u.host === 'sessionserver.mojang.com' && w.sessionProfile) return J(w.sessionProfile);
    if (url.endsWith('/minecraft/profile')) { const id = (init.headers.Authorization || '').split('|')[1]; if (!w.owns) return J({ error: 'NOT_FOUND' }, 404); return J(w.profiles[id]); }
    if (u.host === 'textures.minecraft.net') return new Response(w.skinPng);
    return new Response('no mock: ' + url, { status: 404 });
  };
  return w;
}
function fakePlatform(dialogQueue = []) {
  const store = {}; return {
    opened: [], paths: [],
    safeStorage: { available: () => true, encrypt: s => Buffer.from('ENC:' + s).toString('base64'), decrypt: s => Buffer.from(s, 'base64').toString().replace(/^ENC:/, '') },
    openExternal(u) { this.opened.push(u); }, openPath(p) { this.paths.push(p); return ''; },
    dialog: { openFile: async () => dialogQueue.shift() || null },
    app: { version: '1.0.0', packaged: false, checkUpdate: async () => ({ status: 'dev', message: 'Estás en modo desarrollo: las actualizaciones solo funcionan en la versión instalada.' }) }, store, dialogQueue
  };
}
class FakeClient extends EventEmitter {   // sustituye a minecraft-launcher-core
  static mode = 'ok'; static last = null;
  launch(opts) {
    if (FakeClient.mode === 'throw') throw new Error('fallo sincrono de spawn');
    FakeClient.last = { client: this, opts }; const proc = new EventEmitter();
    setTimeout(() => { this.emit('progress', { type: 'assets', task: 5, total: 10 });
      if (FakeClient.mode === 'ok') { this.emit('data', '[Render thread/INFO]: Setting user: ' + opts.authorization.name); }
      else if (FakeClient.mode === 'nativeCrash') { this.emit('data', '[Render thread/INFO]: Using graphics backend OpenGL, using drivers: 3.3.0 Core Profile Context 26.11.2.261112'); this.emit('data', '[Render thread/INFO]: Using graphics device: AMD Radeon RX 5700 XT'); this.emit('data', '[Render thread/INFO]: Reloading ResourceManager: vanilla, fabric-api'); this.emit('data', '[Worker-Main-1/INFO]: Found unifont_all_no_pua-17.0.01.hex, loading'); this.emit('close', 3221225477); }
      else if (FakeClient.mode === 'nativeCrashAfterQuickPlay') { this.emit('data', '[Render thread/INFO]: Using graphics backend OpenGL, using drivers: AMD Radeon RX 5700 XT'); this.emit('data', '[Render thread/INFO]: Using graphics device: AMD Radeon RX 5700 XT'); this.emit('data', '[Render thread/INFO]: Reloading ResourceManager: vanilla, vanilla'); this.emit('data', '[Worker-Main-1/INFO]: Found unifont_all_no_pua-17.0.01.hex, loading'); this.emit('data', '[Render thread/INFO]: Created: 2048x2048x4 minecraft:textures/atlas/blocks.png-atlas'); this.emit('data', '[Render thread/INFO]: Connecting to mc.hypixel.net, 25565'); setTimeout(() => this.emit('close', 3221225477), 25); }
      else if (FakeClient.mode === 'nativeCrashAfterResourceReload') { this.emit('data', '[Render thread/INFO]: Using graphics backend OpenGL, using drivers: AMD Radeon RX 5700 XT'); this.emit('data', '[Render thread/INFO]: Using graphics device: AMD Radeon RX 5700 XT'); this.emit('data', '[Render thread/INFO]: Connecting to mc.hypixel.net, 25565'); this.emit('data', '[Render thread/INFO]: Reloading ResourceManager: vanilla, server'); this.emit('data', '[Worker-Main-1/INFO]: Found unifont_all_no_pua-17.0.01.hex, loading'); setTimeout(() => this.emit('close', 3221225477), 25); }
      else if (FakeClient.mode === 'nativeCrashAfterProgrammerArt') { this.emit('data', '[Render thread/INFO]: Using graphics backend OpenGL, using drivers: AMD Radeon RX 5700 XT'); this.emit('data', '[Render thread/INFO]: Using graphics device: AMD Radeon RX 5700 XT'); this.emit('data', '[Render thread/INFO]: Connecting to nauticmc.net, 25565'); this.emit('data', '[Render thread/INFO]: Reloading ResourceManager: vanilla, programmer_art'); this.emit('data', '[Worker-Main-1/INFO]: Found unifont_all_no_pua-17.0.01.hex, loading'); setTimeout(() => this.emit('close', 3221225477), 25); }
      else if (FakeClient.mode === 'quickPlayCrash') { this.emit('data', 'Exception in thread "main" java.lang.IllegalArgumentException: Only one quick play option can be specified'); this.emit('close', 1); }
      else if (FakeClient.mode === 'processError') proc.emit('error', new Error('spawn EACCES'));
      else if (FakeClient.mode === 'crash') { this.emit('close', 1); }
      else if (FakeClient.mode === 'noproc') { } }, 5);
    return Promise.resolve(FakeClient.mode === 'noproc' ? null : proc);
  }
}
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'modules.json'), 'utf8'));
function makeTestJava({ paths, world: w }) {
  const hostArch = require('../src/main/java-runtime').hostArch();
  const binName = process.platform === 'win32' ? 'java.exe' : 'java';
  const make = (major, managed) => {
    const file = managed ? path.join(paths.java, String(major), 'bin', binName) : path.join(paths.root, '.test-system-java', 'bin', binName);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ major, arch: hostArch }));
    return file;
  };
  const read = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  const probe = async file => { const data = read(file); return data ? { path: file, major: data.major, arch: data.arch, compatible: data.arch === hostArch } : null; };
  const systemPath = make(21, false);
  const findManaged = major => { const file = path.join(paths.java, String(major), 'bin', binName); return fs.existsSync(file) ? file : null; };
  const installManaged = async major => {
    make(+major, true);
    w.calls.push({ url: `https://api.adoptium.net/v3/binary/latest/${major}/ga/test`, m: 'GET' });
    return findManaged(major);
  };
  const detectSystem = async () => [{ ...(await probe(systemPath)), managed: false }];
  const list = async () => ({
    managed: await Promise.all([8, 16, 17, 21, 25].map(async major => {
      const file = findManaged(major), info = file && await probe(file);
      return { major, path: info?.compatible && info.major === major ? file : null, managed: true, installed: !!(info?.compatible && info.major === major) };
    })),
    system: (await detectSystem()).map(j => ({ ...j, installed: true }))
  });
  const resolve = async (required, pref = 'auto') => {
    pref = String(pref == null ? 'auto' : pref);
    if (pref !== 'auto' && !/^\d+$/.test(pref)) {
      const info = await probe(pref);
      if (!info) throw new Error('El Java elegido no es válido: ' + pref);
      if (!info.compatible) throw new Error(`Java ${info.major} es de arquitectura ${info.arch}; este equipo necesita ${hostArch}.`);
      return pref;
    }
    const major = pref === 'auto' ? +required : +pref;
    if (pref === 'auto') { const sys = (await detectSystem()).find(j => j.major === major); if (sys) return sys.path; }
    const existing = findManaged(major);
    if (existing && (await probe(existing))?.compatible) return existing;
    return installManaged(major);
  };
  return { findManaged, installManaged, detectSystem, list, resolve, probe, parseMajor: text => { const m = /version "(\d+)(?:\.(\d+))?/.exec(String(text || '')); return m ? (+m[1] === 1 ? +m[2] : +m[1]) : 0; }, hostArch: () => hostArch };
}
function boot({ client = FakeClient, onEvent, installerVersions = [], javaServiceFactory = makeTestJava, microsoftAuthFactory, versionsPlatformInfo } = {}) {
  const w = world(), dir = tmp(), pf = fakePlatform(), events = [], origFetch = global.fetch; global.fetch = w.fetch;
  w.jre = makeJreTgz(tmp('jre-'), fakeJavaScript(w.forgeScript || ''));
  const createApp = require('../src/main/app');
  const app = createApp({ baseDir: dir, platform: pf, emit: (c, d) => { events.push([c, d]); if (onEvent) onEvent(c, d); }, Client: client, catalog, totalMem: () => 16 * 1073741824,
    microsoftAuthFactory,
    javaServiceFactory: opts => javaServiceFactory({ ...opts, world: w }),
    gameServiceFactory: opts => require('../src/main/game')({ ...opts, startupStabilityMs: 10 }),
    versionsServiceFactory: (opts) => require('../src/main/versions')({ ...opts, platformInfo: versionsPlatformInfo, runInstaller: async (_java, _args, cwd) => {
      const id = installerVersions.shift(); if (!id) return;
      const d = path.join(cwd, 'versions', id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, id + '.json'), JSON.stringify({ id }));
    } }) });
  // Unit tests must never attach a profile to the user's real .minecraft/saves.
  app.services.paths.officialMinecraft = path.join(dir, '.test-minecraft');
  app.services.paths.officialSaves = path.join(app.services.paths.officialMinecraft, 'saves');
  const call = async (ch, arg) => { const r = await app.invoke(ch, arg); if (!r.ok) { const e = new Error(r.error); e.code = r.code; e.log = r.log; e.diagnosis = r.diagnosis; throw e; } return r.data; };
  return { w, dir, pf, events, app, call, restore() { try { app.services.shutdown(); } catch {} global.fetch = origFetch; } };
}
module.exports = { sha1, J, tmp, PID, world, fakePlatform, FakeClient, boot, catalog, fakeJavaScript, makeJreTgz, makeTestJava };
