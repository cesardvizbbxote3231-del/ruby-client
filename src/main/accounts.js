const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createMicrosoftAuth, launchMicrosoftAuth, LEGACY_MINECRAFT_CLIENT_ID } = require('./minecraft-oauth');
const { isTransientAuthNetworkError, retryTransientAuth } = require('./auth-retry');
const { readZip } = require('./zip');

module.exports = function makeAccounts({ paths, settings, platform, log = { warn() {} }, emit = () => {}, microsoftAuthFactory = createMicrosoftAuth }) {
  const liveTokens = new Map();
  const secure = platform.safeStorage || { available: () => false, encrypt: () => null, decrypt: () => { throw new Error('safeStorage no disponible'); } };
  const read = () => {
    try { const d = JSON.parse(fs.readFileSync(paths.accounts, 'utf8')); return { list: Array.isArray(d.list) ? d.list : [] }; }
    catch { return { list: [] }; }
  };
  const write = d => { fs.mkdirSync(path.dirname(paths.accounts), { recursive: true }); fs.writeFileSync(paths.accounts, JSON.stringify(d, null, 2)); };
  const offlineUuid = name => {
    const b = crypto.createHash('md5').update('OfflinePlayer:' + name, 'utf8').digest();
    b[6] = (b[6] & 0x0f) | 0x30; b[8] = (b[8] & 0x3f) | 0x80;
    return b.toString('hex');
  };
  const safe = a => ({ id: a.id, name: a.name, type: a.type, status: a.type === 'offline' ? 'offline' : (liveTokens.has(a.id) || (a.enc && secure.available()) ? 'ok' : 'reauth'), persisted: !!a.enc || a.type === 'offline', skinUrl: (a.type === 'premium' ? 'premium:' + a.id : 'local:') + ':' + (a.type === 'offline' ? a.skinFile || '' : '') + ':cape:' + (a.type === 'premium' && a.capeMode !== 'none' ? 'official' : 'none'), skinModel: a.skinModel || 'CLASSIC', hasSkin: a.type === 'offline' && !!a.skinFile, addedAt: a.addedAt, active: a.id === settings.get().activeAccount });
  const list = () => { const d = read(); return { accounts: d.list.map(safe), active: settings.get().activeAccount || '' }; };
  const get = id => read().list.find(a => a.id === id);
  function saveToken(id, token) {
    liveTokens.set(id, token);
    const d = read(), a = d.list.find(x => x.id === id);
    if (a && secure.available()) { try { a.enc = secure.encrypt(token); write(d); } catch { delete a.enc; write(d); } }
  }
  function tokenFor(a) {
    const live = liveTokens.get(a.id); if (live) return live;
    if (a.enc && secure.available()) { try { return secure.decrypt(a.enc); } catch {} }
    const e = new Error('Vuelve a iniciar sesión con Microsoft para renovar esta cuenta.'); e.code = 'SESSION_REQUIRED'; throw e;
  }
  async function getMinecraftWithRetry(xbox) {
    try {
      return await retryTransientAuth(() => xbox.getMinecraft(), {
        attempts: 3, delayMs: 700,
        onRetry: (_error, attempt, max) => log.warn(`Autenticación Microsoft/Minecraft: corte TLS transitorio; reintento ${attempt}/${max - 1}.`)
      });
    } catch (error) {
      if (!isTransientAuthNetworkError(error)) throw error;
      const friendly = new Error('La conexión segura con los servicios de Minecraft se interrumpió tras 3 intentos. Revisa Internet, DNS, VPN, proxy o firewall y vuelve a iniciar; tu cuenta y tus mundos no se modificaron.');
      friendly.code = 'AUTH_NETWORK'; friendly.cause = error; throw friendly;
    }
  }
  async function loginPremium() {
    try {
      const auth = microsoftAuthFactory();
      const xbox = await launchMicrosoftAuth(auth);
      const mc = await getMinecraftWithRetry(xbox), profile = mc && mc.profile;
      if (!profile || !profile.id || !profile.name) throw new Error('La cuenta no tiene un perfil de Minecraft Java disponible.');
      const id = String(profile.id).replace(/-/g, '').toLowerCase();
      if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Microsoft devolvió un UUID de Minecraft no válido.');
      const d = read(); let a = d.list.find(x => x.id === id);
      if (!a) { a = { id, name: profile.name, type: 'premium', addedAt: Date.now(), skinFile: null }; d.list.push(a); }
      a.name = profile.name; a.type = 'premium'; a.authClientId = auth.token.client_id;
      const token = xbox.save(); liveTokens.set(id, token);
      if (secure.available()) { try { a.enc = secure.encrypt(token); } catch { delete a.enc; } }
      write(d); settings.set({ activeAccount: id }); return safe(a);
    } catch (error) {
      if (error && error.code) throw error;
      const e = new Error(error && /cancel/i.test(error.message || '') ? 'Se canceló el inicio de sesión de Microsoft.' : 'No se pudo iniciar sesión con Microsoft: ' + ((error && error.message) || 'comprueba la conexión e inténtalo de nuevo.'));
      e.code = 'MICROSOFT_LOGIN'; throw e;
    }
  }
  async function addOffline(raw) {
    const name = String(raw || '').trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Error('Usa un nombre de 3 a 16 caracteres: letras, numeros o _.');
    const d = read(), id = offlineUuid(name); let a = d.list.find(x => x.id === id);
    if (!a) { a = { id, name, type: 'offline', addedAt: Date.now(), skinFile: null, skinModel: 'CLASSIC' }; d.list.push(a); }
    else a.name = name;
    write(d); settings.set({ activeAccount: id }); return safe(a);
  }
  async function setActive(id) { if (!get(id)) throw new Error('No se encontró esa cuenta.'); settings.set({ activeAccount: id }); return list(); }
  function remove(id) {
    const d = read(), a = d.list.find(x => x.id === id); if (!a) return list();
    d.list = d.list.filter(x => x.id !== id); liveTokens.delete(id);
    try { for (const f of fs.readdirSync(paths.skins)) if (skinNameOk(id,f) || f.startsWith(id+'-') && f.endsWith('.json')) fs.unlinkSync(path.join(paths.skins,f)); } catch {}
    write(d); if (settings.get().activeAccount === id) settings.set({ activeAccount: d.list[0]?.id || '' }); return list();
  }
  const skinNameOk = (id, file) => /^[a-f0-9]{32}$/i.test(String(id)) && typeof file === 'string' && path.basename(file) === file && (file === id + '.png' || file.startsWith(id + '-') && file.endsWith('.png'));
  const pngBytes = (data, sizes, what) => {
    const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(data || ''));
    if (!match) throw new Error(`${what} debe ser un PNG válido.`);
    const buf = Buffer.from(match[1], 'base64');
    if (buf.length > 1024 * 1024 || buf.length < 24 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a' || buf.readUInt32BE(16) !== 64 || !sizes.includes(buf.readUInt32BE(20))) throw new Error(`${what} debe ser PNG de ${sizes.map(h => `64x${h}`).join(' o ')} y pesar hasta 1 MB.`);
    return buf;
  };
  const metaFor = file => { try { return JSON.parse(fs.readFileSync(path.join(paths.skins, file.replace(/\.png$/i, '.json')), 'utf8')); } catch { return {}; } };
  function normalizedSkinModel(png, model) {
    if (png?.length >= 24 && png.readUInt32BE(20) === 32) return 'CLASSIC';
    return model === 'SLIM' || model === 'slim' ? 'SLIM' : 'CLASSIC';
  }
  async function importCape(id) {
    if(!get(id))throw new Error('Selecciona una cuenta.');
    throw new Error('Ruby solo admite capas oficiales vinculadas a la cuenta de Minecraft.');
  }
  function skinInfo(file, id, fallbackModel) {
    const png = fs.readFileSync(path.join(paths.skins, file));
    if (png.length > 1024 * 1024 || png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a' || png.readUInt32BE(16) !== 64 || ![32,64].includes(png.readUInt32BE(20))) return null;
    const extra = metaFor(file); if (extra.kind === 'cape') return null;
    const stat = fs.statSync(path.join(paths.skins, file));
    return { id: file, name: extra.name || (file === id + '.png' ? 'Skin importada' : 'Skin ' + new Date(stat.mtimeMs).toLocaleDateString()), model: normalizedSkinModel(png, extra.model || fallbackModel), created: extra.created || stat.mtimeMs, favorite: !!extra.favorite, data: 'data:image/png;base64,' + png.toString('base64'), current: false };
  }
  async function importSkin(id, model) {
    const a = get(id); if (!a) throw new Error('Selecciona una cuenta.');
    const source = await platform.dialog.openFile({ title: 'Importar skin PNG local', filters: [{ name: 'Skin PNG', extensions: ['png'] }] }); if (!source) return null;
    const buf = fs.readFileSync(source);
    if (buf.length > 1024 * 1024 || buf.length < 24 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw new Error('El archivo debe ser un PNG valido de hasta 1 MB.');
    if (buf.readUInt32BE(16) !== 64 || ![32, 64].includes(buf.readUInt32BE(20))) throw new Error('La skin debe medir 64x64 o 64x32 pixeles.');
    const result = saveSkinAsset(id, 'data:image/png;base64,' + buf.toString('base64'), model, path.basename(source, '.png').slice(0, 48), false);
    return { ...result, file: result.id };
  }
  function saveSkinAsset(id, data, model, name, apply) {
    const account = get(id); if (!account || !/^[a-f0-9]{32}$/i.test(String(id))) throw new Error('Selecciona una cuenta válida.');
    const buf = pngBytes(data, [32, 64], 'La skin'); fs.mkdirSync(paths.skins, { recursive: true });
    const file = id + '-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex') + '.png', variant = normalizedSkinModel(buf, model), label = String(name || 'Skin local').slice(0, 48), created = Date.now();
    fs.writeFileSync(path.join(paths.skins, file), buf); fs.writeFileSync(path.join(paths.skins, file.replace(/\.png$/i, '.json')), JSON.stringify({ kind: 'skin', name: label, model: variant, created }));
    if (apply) { const d = read(), a = d.list.find(x => x.id === id); a.skinFile = file; a.skinModel = variant; write(d); }
    return { id: file, name: label, model: variant, created, data: String(data), current: !!apply };
  }
  function rememberSkinAsset(id, data, model, name, apply = false) {
    const account = get(id); if (!account) throw new Error('Selecciona una cuenta.');
    const png = pngBytes(data, [32, 64], 'La skin'), variant = normalizedSkinModel(png, model), created = Date.now();
    fs.mkdirSync(paths.skins, { recursive: true });
    let existing = null;
    for (const file of fs.readdirSync(paths.skins)) {
      if (!skinNameOk(id, file) || metaFor(file).kind === 'cape') continue;
      try { if (fs.readFileSync(path.join(paths.skins, file)).equals(png)) { existing = file; break; } } catch {}
    }
    if (!existing) return saveSkinAsset(id, data, variant, name || 'Skin guardada', apply);
    const label = String(name || metaFor(existing).name || 'Skin guardada').slice(0, 48);
    const metaPath = path.join(paths.skins, existing.replace(/\.png$/i, '.json'));
    const tempPath = metaPath + '.tmp';
    fs.writeFileSync(tempPath, JSON.stringify({ ...metaFor(existing), kind: 'skin', name: label, model: variant, created }));
    try { fs.renameSync(tempPath, metaPath); } catch { fs.copyFileSync(tempPath, metaPath); fs.rmSync(tempPath, { force: true }); }
    if (apply) { const latest = read(), rec = latest.list.find(x => x.id === id); if (rec) { rec.skinFile = existing; rec.skinModel = variant; write(latest); } }
    return { id: existing, name: label, model: variant, created, data: String(data), current: !!apply };
  }
  function storeSkin(id, data, model, name) { const account=get(id);if(!account)throw new Error('Selecciona una cuenta.');return rememberSkinAsset(id, data, model, name || 'Skin local', account.type==='offline'); }
  function clearCape(id) { return selectCape(id, 'none'); }
  async function selectCape(id, mode, file) {
    const d = read(), a = d.list.find(x => x.id === id);
    if (!a) throw new Error('Selecciona una cuenta.');
    const selected = String(mode || 'none').toLowerCase();
    if (!['none', 'official'].includes(selected)) throw new Error('Selecciona una capa oficial vinculada a la cuenta.');
    if (a.type !== 'premium') throw new Error('Las capas oficiales requieren una cuenta Microsoft de Minecraft Java.');

    const owned = await ownedCapes(id, true);
    const cached = readOfficialSkinCache(id) || {};
    let capeId = null;
    if (selected === 'official') {
      const requestedId = String(file || '').trim();
      const cape = (owned || []).find(item => requestedId && requestedId !== 'official' && item.id === requestedId)
        || (requestedId === 'official' ? (owned || []).find(item => item.active) || owned?.[0] : null);
      if (!cape) throw new Error('No se encontró esa capa entre las vinculadas a tu cuenta. Actualiza la lista e inténtalo de nuevo.');
      if (!cape.data) throw new Error('No se pudo cargar la textura de esa capa. Actualiza la lista e inténtalo de nuevo.');
      const session = await authorization(id);
      const response = await fetch('https://api.minecraftservices.com/minecraft/profile/capes/active', {
        method: 'PUT', headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ capeId: cape.id }), signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) throw new Error(`Minecraft no pudo activar la capa (HTTP ${response.status}).`);
      capeId = cape.id;
    } else {
      const active = (owned || []).some(item => item.active);
      if (active) {
        const session = await authorization(id);
        const response = await fetch('https://api.minecraftservices.com/minecraft/profile/capes/active', {
          method: 'DELETE', headers: { Authorization: 'Bearer ' + session.access_token }, signal: AbortSignal.timeout(15000)
        });
        if (!response.ok) throw new Error(`Minecraft no pudo desactivar la capa (HTTP ${response.status}).`);
      }
    }

    bumpOfficialSkinRevision(id);
    const latest = read(), account = latest.list.find(x => x.id === id);
    if (!account) throw new Error('El perfil de la cuenta ya no está disponible.');
    account.capeMode = selected; account.capeId = capeId; account.capeFile = null; write(latest);
    const capes = (cached.capes || owned || []).map(item => ({ ...item, active: selected === 'official' && item.id === capeId }));
    const activeCape = capes.find(item => item.active);
    persistOfficialSkinCache(id, { ...cached, capes, capeId, officialCape: activeCape?.data || null, capesFetchedAt: Date.now(), fetchedAt: Number(cached.fetchedAt) || Date.now() });
    return skin(id);
  }
  function readLooks(id) {
    if (!/^[a-f0-9]{32}$/i.test(String(id)) || !get(id)) return [];
    try { const value = JSON.parse(fs.readFileSync(path.join(paths.skins, id + '-looks.json'), 'utf8')); return Array.isArray(value) ? value.filter(x => skinNameOk(id, x.skinFile) && metaFor(x.skinFile).kind !== 'cape').slice(0, 12) : []; } catch { return []; }
  }
  function skinLooks(id) { return readLooks(id).map(x => { const png=fs.readFileSync(path.join(paths.skins,x.skinFile)),capeMode=x.capeMode==='official'&&get(id)?.type==='premium'?'official':'none'; return { ...x, model:normalizedSkinModel(png,x.model), capeFile:null, data:'data:image/png;base64,'+png.toString('base64'), cape:null, capeMode }; }); }
  function migrateSkinLooks(id, legacy) {
    if (!/^[a-f0-9]{32}$/i.test(String(id)) || !get(id)) throw new Error('Selecciona una cuenta válida.');
    if (readLooks(id).length) return skinLooks(id);
    const items = (Array.isArray(legacy) ? legacy : []).slice(0, 12).filter(x => x && skinNameOk(id, x.file) && fs.existsSync(path.join(paths.skins, x.file)) && metaFor(x.file).kind !== 'cape').map(x => ({ id: crypto.randomBytes(8).toString('hex'), name: String(x.name || metaFor(x.file).name || 'Mi look').slice(0, 48), skinFile: x.file, capeFile: null, model: normalizedSkinModel(fs.readFileSync(path.join(paths.skins,x.file)),x.model), created: Number(x.created) || Date.now() })).filter(x => skinInfo(x.skinFile, id, x.model));
    if (items.length) fs.writeFileSync(path.join(paths.skins, id + '-looks.json'), JSON.stringify(items, null, 2));
    return skinLooks(id);
  }
  function saveSkinLook(id, data, _cape, model, name) {
    const skin = saveSkinAsset(id, data, model, name, false), account = get(id);
    if (!account) throw new Error('Selecciona una cuenta válida.');
    const capeMode=account.capeMode!=='none'&&account.type==='premium'?'official':'none';
    const items = readLooks(id); items.unshift({ id: crypto.randomBytes(8).toString('hex'), name: skin.name, skinFile: skin.id, capeFile: null, capeMode, model: skin.model, created: skin.created });
    fs.writeFileSync(path.join(paths.skins, id + '-looks.json'), JSON.stringify(items.slice(0, 12), null, 2));
    return { ...skin, cape: null, capeMode, capeFile:null, lookId: items[0].id };
  }
  function applySkinLook(id, lookId) {
    const item = readLooks(id).find(x => x.id === lookId); if (!item) throw new Error('Ese look ya no está disponible.');
    const png=fs.readFileSync(path.join(paths.skins,item.skinFile)),model=normalizedSkinModel(png,item.model);
    const d = read(), a = d.list.find(x => x.id === id); if (!a) throw new Error('Selecciona una cuenta válida.');
    // Loading a saved look is only a preview for every account type. Keep the
    // selected skin unchanged until the user explicitly presses Apply.
    const capeMode = item.capeMode === 'official' && a.type === 'premium' ? 'official' : 'none';
    return { ...item, model, capeFile:null, data: 'data:image/png;base64,' + png.toString('base64'), cape:null, capeMode };
  }
  function deleteSkinLook(id, lookId) { if (!/^[a-f0-9]{32}$/i.test(String(id)) || !get(id)) throw new Error('Selecciona una cuenta válida.'); const items = readLooks(id), next = items.filter(x => x.id !== lookId); fs.writeFileSync(path.join(paths.skins, id + '-looks.json'), JSON.stringify(next, null, 2)); return next.length; }
  function setSkinModel(id, model) {
    const d=read(),a=d.list.find(x=>x.id===id);if(!a)throw new Error('Selecciona una cuenta.');
    let png=null;if(a.skinFile)try{png=fs.readFileSync(path.join(paths.skins,path.basename(a.skinFile)));}catch{}
    const selectedModel=normalizedSkinModel(png,model);
    if(a.type==='offline'){
      a.skinModel=selectedModel;
      if(a.skinFile){const meta=path.join(paths.skins,path.basename(a.skinFile).replace(/\.png$/i,'.json'));try{const v=JSON.parse(fs.readFileSync(meta,'utf8'));v.model=a.skinModel;fs.writeFileSync(meta,JSON.stringify(v));}catch{}}
      write(d);
    }
    return selectedModel;
  }
  function skinHistory(id) {
    if (!get(id) || !/^[a-f0-9]{32}$/i.test(String(id))) return [];
    fs.mkdirSync(paths.skins,{recursive:true}); const active=get(id), files=fs.readdirSync(paths.skins).filter(f=>skinNameOk(id,f) && metaFor(f).kind !== 'cape').sort((a,b)=>Number(metaFor(b).created||0)-Number(metaFor(a).created||0)||fs.statSync(path.join(paths.skins,b)).mtimeMs-fs.statSync(path.join(paths.skins,a)).mtimeMs).slice(0,24);
    return files.map(file=>{const item=skinInfo(file,id,active.skinModel);if(item)item.current=active.type==='offline'&&file===active.skinFile;return item;}).filter(Boolean);
  }
  function deleteSkinHistory(id, file) {
    const d=read(),a=d.list.find(x=>x.id===id); if(!a||!skinNameOk(id,file)||metaFor(file).kind==='cape') throw new Error('Skin no válida para esta cuenta.');
    for(const ext of ['.png','.json']) try{fs.unlinkSync(path.join(paths.skins,file.replace(/\.png$/i,ext)));}catch{}
    if(a.skinFile===file){a.skinFile=null;write(d);}
    const lookFile=path.join(paths.skins,id+'-looks.json');try{const items=JSON.parse(fs.readFileSync(lookFile,'utf8'));if(Array.isArray(items))fs.writeFileSync(lookFile,JSON.stringify(items.filter(x=>x.skinFile!==file),null,2));}catch{}
    return true;
  }
  function toggleSkinFavorite(id,file){
    if(!get(id)||!skinNameOk(id,file)||metaFor(file).kind==='cape'||!fs.existsSync(path.join(paths.skins,file)))throw new Error('Skin no válida para esta cuenta.');
    const current=metaFor(file),item=skinInfo(file,id,get(id).skinModel);if(!item)throw new Error('El PNG de la biblioteca está dañado.');
    const favorite=!current.favorite,meta={...current,name:current.name||item.name,model:current.model||item.model,created:current.created||item.created,favorite};
    fs.writeFileSync(path.join(paths.skins,file.replace(/\.png$/i,'.json')),JSON.stringify(meta,null,2));return {file,favorite};
  }
  function selectSkin(id,file) {
    const d=read(),a=d.list.find(x=>x.id===id);if(!a)throw new Error('Selecciona una cuenta.');if(!skinNameOk(id,file))throw new Error('Skin no valida para esta cuenta.');
    const item=skinInfo(file,id,a.skinModel);if(!item)throw new Error('El PNG de la biblioteca esta danado.');if(a.type==='offline'){a.skinFile=file;a.skinModel=item.model;write(d);}return item;
  }
  const officialSkinCachePath = id => path.join(paths.skins, id + '-official.json');
  const officialSkinCache = new Map();
  const officialSkinRefreshes = new Map();
  const officialSkinRefreshRevision = new Map();
  const officialSkinRevision = new Map();
  const officialCapeRefreshes = new Map();
  const officialCapeInventoryRefreshes = new Map();
  const bumpOfficialSkinRevision = id => { const revision = (officialSkinRevision.get(id) || 0) + 1; officialSkinRevision.set(id, revision); return revision; };
  function persistOfficialSkinCache(id, value) {
    fs.mkdirSync(paths.skins, { recursive: true });
    const cachePath = officialSkinCachePath(id), tempPath = cachePath + '.tmp';
    fs.writeFileSync(tempPath, JSON.stringify(value)); fs.renameSync(tempPath, cachePath);
    officialSkinCache.set(id, value);
  }
  function readOfficialSkinCache(id) {
    if (officialSkinCache.has(id)) return officialSkinCache.get(id);
    let value = null;
    try {
      if (/^[a-f0-9]{32}$/i.test(String(id))) {
        const parsed = JSON.parse(fs.readFileSync(officialSkinCachePath(id), 'utf8'));
        if (parsed && Number.isFinite(parsed.fetchedAt) && (!parsed.data || /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(parsed.data)) && (!parsed.officialCape || /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(parsed.officialCape)) && (!parsed.capes || Array.isArray(parsed.capes) && parsed.capes.length <= 40 && parsed.capes.every(cape => cape && typeof cape.id === 'string' && cape.id.length <= 80 && (!cape.data || /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(cape.data))))) value = parsed;
      }
    } catch {}
    officialSkinCache.set(id, value);
    return value;
  }
  function visibleOfficialSkin(cached, account) {
    if (!cached) return null;
    const capeMode = account.capeMode === 'none' ? 'none' : 'official';
    const selectedCape = (cached.capes || []).find(cape => cape.id === account.capeId) || (cached.capes || []).find(cape => cape.active);
    const officialCape = selectedCape?.data || cached.officialCape || null;
    return cached.data || officialCape ? { data: cached.data || null, model: cached.model || account.skinModel || 'CLASSIC', cape: capeMode === 'official' ? officialCape : null, officialCape, capeMode, capeId: selectedCape?.id || account.capeId || null } : null;
  }
  async function downloadCapeTexture(url) {
    try {
      const texture = new URL(String(url || ''));
      if (texture.hostname !== 'textures.minecraft.net') return null;
      texture.protocol = 'https:';
      const response = await fetch(texture, { signal: AbortSignal.timeout(8000) });
      if (!response.ok || new URL(response.url).hostname !== 'textures.minecraft.net' || Number(response.headers.get('content-length') || 0) > 1024 * 1024) return null;
      const png = Buffer.from(await response.arrayBuffer());
      if (png.length > 1024 * 1024 || png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a' || png.readUInt32BE(16) !== 64 || png.readUInt32BE(20) !== 32) return null;
      return 'data:image/png;base64,' + png.toString('base64');
    } catch { return null; }
  }
  async function ownedCapes(id, force = false) {
    const account = get(id);
    if (!account || account.type !== 'premium') return [];
    const cached = readOfficialSkinCache(id), ttl = 10 * 60 * 1000;
    if (!force && Array.isArray(cached?.capes) && Date.now() - Number(cached.capesFetchedAt || 0) < ttl) return cached.capes;
    if (officialCapeInventoryRefreshes.has(id)) return officialCapeInventoryRefreshes.get(id);
    const pending = (async () => {
      const session = await authorization(id);
      if (!session?.access_token) throw new Error('Vuelve a iniciar sesión con Microsoft para consultar las capas de tu cuenta.');
      const response = await fetch('https://api.minecraftservices.com/minecraft/profile', {
        headers: { Authorization: 'Bearer ' + session.access_token }, signal: AbortSignal.timeout(12000)
      });
      if (!response.ok) throw new Error(`Minecraft no pudo consultar las capas de esta cuenta (HTTP ${response.status}).`);
      const profile = await response.json();
      const source = Array.isArray(profile.capes) ? profile.capes.slice(0, 40) : [];
      const capes = await Promise.all(source.map(async item => {
        const capeId = String(item?.id || '').trim();
        if (!/^[a-f0-9-]{16,64}$/i.test(capeId)) return null;
        return {
          id: capeId,
          name: String(item.alias || item.name || 'Capa de Minecraft').slice(0, 48),
          data: await downloadCapeTexture(item.url),
          active: String(item.state || '').toUpperCase() === 'ACTIVE'
        };
      }));
      const available = capes.filter(Boolean), active = available.find(item => item.active) || null;
      const latest = read(), rec = latest.list.find(item => item.id === id);
      if (rec && (rec.capeId !== (active?.id || null) || rec.capeMode !== (active ? 'official' : 'none'))) {
        rec.capeId = active?.id || null; rec.capeMode = active ? 'official' : 'none'; write(latest);
      }
      const previous = readOfficialSkinCache(id) || {};
      persistOfficialSkinCache(id, { ...previous, capes: available, capeId: active?.id || null, officialCape: active?.data || null, capesFetchedAt: Date.now(), fetchedAt: Number(previous.fetchedAt) || Date.now() });
      return available;
    })().finally(() => officialCapeInventoryRefreshes.delete(id));
    officialCapeInventoryRefreshes.set(id, pending);
    try { return await pending; }
    catch (error) {
      if (Array.isArray(cached?.capes)) { log.warn('No se pudo actualizar el inventario de capas: ' + error.message); return cached.capes; }
      throw error;
    }
  }
  async function refreshOfficialSkin(id) {
    const revision = officialSkinRevision.get(id) || 0;
    if (officialSkinRefreshes.has(id) && officialSkinRefreshRevision.get(id) === revision) return officialSkinRefreshes.get(id);
    const pending = (async () => {
      const account = get(id);
      if (!account || account.type !== 'premium') return null;
      const timeout = ms => AbortSignal.timeout(ms);
      const response = await fetch('https://sessionserver.mojang.com/session/minecraft/profile/' + encodeURIComponent(id) + '?unsigned=false', { signal: timeout(5000) });
      if (!response.ok) throw new Error('No se pudo consultar el perfil de Minecraft (HTTP ' + response.status + ').');
      const profile = await response.json(), property = (profile.properties || []).find(x => x.name === 'textures');
      const textures = property ? JSON.parse(Buffer.from(property.value, 'base64').toString('utf8')).textures || {} : {};
      const getTexture = async (texture, heights) => {
        if (!texture?.url || new URL(texture.url).hostname !== 'textures.minecraft.net') return null;
        const image = await fetch(texture.url, { signal: timeout(5000) });
        if (!image.ok) return null;
        const png = Buffer.from(await image.arrayBuffer());
        if (png.length > 1024 * 1024 || png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a' || png.readUInt32BE(16) !== 64 || !heights.includes(png.readUInt32BE(20))) return null;
        return 'data:image/png;base64,' + png.toString('base64');
      };
      const previous = readOfficialSkinCache(id);
      const skinTexture = getTexture(textures.SKIN, [32, 64]).catch(() => null);
      const capeTexture = getTexture(textures.CAPE, [32]).catch(() => null);
      const data = await skinTexture;
      if ((officialSkinRevision.get(id) || 0) !== revision) return visibleOfficialSkin(readOfficialSkinCache(id), get(id) || account);
      const model = data ? normalizedSkinModel(Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'), textures.SKIN?.metadata?.model === 'slim' ? 'SLIM' : 'CLASSIC') : account.skinModel || 'CLASSIC';
      const latestCache = readOfficialSkinCache(id) || previous || {};
      const value = { ...latestCache, data, officialCape: latestCache.officialCape || null, capes: latestCache.capes || [], capesFetchedAt: latestCache.capesFetchedAt || 0, capeId: latestCache.capeId || null, model, fetchedAt: Date.now() };
      persistOfficialSkinCache(id, value);
      if (data) try { rememberSkinAsset(id, data, model, 'Skin de Minecraft'); }
      catch (error) { log.warn('No se pudo guardar la skin oficial en el historial: ' + error.message); }
      const d = read(), rec = d.list.find(x => x.id === id);
      if (rec && model !== rec.skinModel) { rec.skinModel = model; write(d); }
      emit('acc:skin:update', { id, skin: visibleOfficialSkin(value, rec || account) });
      // Cape retrieval never blocks the Home skin. It updates the same cache
      // and sends a second, small IPC event once the cape texture is ready.
      const capeUpdate = capeTexture.then(officialCape => {
        if ((officialSkinRevision.get(id) || 0) !== revision) return;
        const current = readOfficialSkinCache(id);
        if (!current || current.fetchedAt !== value.fetchedAt || current.officialCape === officialCape) return;
        const updated = { ...current, officialCape }; persistOfficialSkinCache(id, updated);
        const latest = get(id); if (latest) emit('acc:skin:update', { id, skin: visibleOfficialSkin(updated, latest) });
      }).catch(error => log.warn('No se pudo actualizar la capa oficial: ' + error.message)).finally(() => officialCapeRefreshes.delete(id));
      officialCapeRefreshes.set(id, capeUpdate);
      return visibleOfficialSkin(value, rec || account);
    })().finally(() => { if (officialSkinRefreshes.get(id) === pending) { officialSkinRefreshes.delete(id); officialSkinRefreshRevision.delete(id); } });
    officialSkinRefreshes.set(id, pending); officialSkinRefreshRevision.set(id, revision);
    return pending;
  }
  async function skin(id) {
    const a = get(id); if (!a) return null;
    let data = null, model = a.skinModel || 'CLASSIC', officialCape = null;
    if (a.type === 'offline' && a.skinFile) { const f = path.join(paths.skins, path.basename(a.skinFile)); if (skinNameOk(id, a.skinFile) && fs.existsSync(f)) { const png=fs.readFileSync(f);data='data:image/png;base64,'+png.toString('base64');model=normalizedSkinModel(png,model);if(model!==a.skinModel){const d=read(),rec=d.list.find(x=>x.id===id);if(rec){rec.skinModel=model;write(d);}} } }
    const capeMode=a.capeMode==='none'||a.type!=='premium'?'none':'official';
    if (a.type !== 'premium') return data ? { data, model, cape:null, officialCape:null, capeMode:'none' } : null;
    const cached = readOfficialSkinCache(id), freshFor = 6 * 60 * 60 * 1000;
    if (cached) {
      const cacheTtl = cached.data || cached.officialCape ? freshFor : 5 * 60 * 1000;
      if (Date.now() - cached.fetchedAt > cacheTtl) refreshOfficialSkin(id).catch(error => log.warn('No se pudo actualizar la skin oficial en segundo plano: ' + error.message));
      return visibleOfficialSkin(cached, a);
    }
    try { return await refreshOfficialSkin(id); }
    catch (error) { log.warn('No se pudo cargar la skin oficial: ' + error.message); return null; }
  }
  async function refreshSkin(id) {
    const account = get(id); if (!account) return null;
    if (account.type !== 'premium') return skin(id);
    try { return await refreshOfficialSkin(id); }
    catch (error) { log.warn('No se pudo actualizar la skin oficial: ' + error.message); return visibleOfficialSkin(readOfficialSkinCache(id), account); }
  }
  async function capeOptions(id, force = false) {
    const a = get(id); if (!a) return { mode: 'none', activeFile:null, options: [{ mode: 'none', id: '', name: 'Sin capa', data: null }] };
    let error = '', capes = [], inventoryLoaded = false;
    if (a.type === 'premium') {
      try { capes = await ownedCapes(id, force); inventoryLoaded = true; }
      catch (cause) { error = cause.message || 'No se pudieron consultar las capas de esta cuenta.'; }
    }
    const current = await skin(id).catch(() => null);
    if (!inventoryLoaded && !capes.length && current?.officialCape) capes = [{ id: current.capeId || 'official', name: 'Capa equipada', data: current.officialCape, active: true, selectable: false }];
    const options = [{ mode: 'none', id: '', name: 'Sin capa', data: null }];
    if (a.type === 'premium') options.push(...capes.map(cape => ({ mode: 'official', id: cape.id, name: cape.name, data: cape.data || null, active: !!cape.active, selectable: cape.selectable !== false && !!cape.data })));
    const account = get(id) || a, active = capes.find(cape => cape.id === account.capeId) || capes.find(cape => cape.active);
    const mode = account.capeMode !== 'none' && active ? 'official' : 'none';
    return { mode, activeFile: mode === 'official' ? active.id : null, options, error };
  }
  async function lookupSkin(username) {
    const name = String(username || '').trim(); if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Error('Escribe un nombre de Minecraft válido (3 a 16 caracteres).');
    const user = await fetch('https://api.mojang.com/users/profiles/minecraft/' + encodeURIComponent(name), { signal: AbortSignal.timeout(10000) });
    if (user.status === 404) throw new Error('No se encontró ese nombre de Minecraft.'); if (!user.ok) throw new Error('Mojang no pudo buscar ese jugador (HTTP ' + user.status + ').');
    const profile = await user.json(), id = String(profile.id || '').replace(/-/g, ''); if (!/^[a-f0-9]{32}$/i.test(id)) throw new Error('Mojang devolvió un perfil no válido.');
    const session = await fetch('https://sessionserver.mojang.com/session/minecraft/profile/' + encodeURIComponent(id) + '?unsigned=false', { signal: AbortSignal.timeout(10000) }); if (!session.ok) throw new Error('No se pudo obtener la skin pública de ese jugador.');
    const body = await session.json(), property = (body.properties || []).find(x => x.name === 'textures'); if (!property) throw new Error('Ese jugador no tiene una skin pública.');
    const textures = JSON.parse(Buffer.from(property.value, 'base64').toString('utf8')).textures || {}, texture = textures.SKIN; if (!texture?.url || new URL(texture.url).hostname !== 'textures.minecraft.net') throw new Error('Ese jugador no tiene una skin pública.');
    const image = await fetch(texture.url, { signal: AbortSignal.timeout(10000) }); if (!image.ok) throw new Error('No se pudo descargar la skin pública.'); const png = Buffer.from(await image.arrayBuffer());
    if (png.length > 1024 * 1024 || png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a' || png.readUInt32BE(16) !== 64 || ![32,64].includes(png.readUInt32BE(20))) throw new Error('La skin pública tiene un formato no compatible.');
    let cape = null; const capeTexture = textures.CAPE;
    if (capeTexture?.url && new URL(capeTexture.url).hostname === 'textures.minecraft.net') { try { const imageCape = await fetch(capeTexture.url, { signal: AbortSignal.timeout(8000) }); if (imageCape.ok) { const capePng = Buffer.from(await imageCape.arrayBuffer()); if (capePng.length <= 1024 * 1024 && capePng.length >= 24 && capePng.toString('hex', 0, 8) === '89504e470d0a1a0a' && capePng.readUInt32BE(16) === 64 && capePng.readUInt32BE(20) === 32) cape = 'data:image/png;base64,' + capePng.toString('base64'); } } catch {} }
    return { name: profile.name || name, data: 'data:image/png;base64,' + png.toString('base64'), model: normalizedSkinModel(png,texture.metadata?.model === 'slim' ? 'SLIM' : 'CLASSIC'), cape };
  }
  const DEFAULT_SKINS = [{name:'Steve',model:'CLASSIC'},{name:'Alex',model:'SLIM'},{name:'Zuri',model:'CLASSIC'},{name:'Sunny',model:'CLASSIC'},{name:'Noor',model:'SLIM'},{name:'Makena',model:'SLIM'},{name:'Kai',model:'CLASSIC'},{name:'Efe',model:'SLIM'},{name:'Ari',model:'CLASSIC'}];
  let defaultSkinCache;
  function defaultSkins() {
    if (defaultSkinCache) return defaultSkinCache;
    const versionsDir = path.join(paths.root, 'versions'), files = [];
    try { for (const version of fs.readdirSync(versionsDir)) { const jar = path.join(versionsDir, version, version + '.jar'); if (fs.existsSync(jar)) files.push({ jar, time: fs.statSync(jar).mtimeMs }); } } catch {}
    files.sort((a,b) => b.time-a.time); const textures = new Map(), wanted = new Map();
    for (const skin of DEFAULT_SKINS) for (const [folder, model] of [['wide','CLASSIC'],['slim','SLIM']]) wanted.set(`assets/minecraft/textures/entity/player/${folder}/${skin.name.toLowerCase()}.png`, `${skin.name.toLowerCase()}:${model}`);
    // Solo hace falta revisar unos pocos JAR recientes; recorrer toda la carpeta
    // de versiones en el primer acceso bloqueaba el proceso principal.
    for (const item of files.slice(0, 4)) {
      try {
        const entries = readZip(fs.readFileSync(item.jar));
        for (const entry of entries) { const key = wanted.get(entry.name); if (key && !textures.has(key)) textures.set(key, 'data:image/png;base64,' + entry.data().toString('base64')); }
      } catch {}
      if (textures.size >= DEFAULT_SKINS.length * 2) break;
    }
    defaultSkinCache = DEFAULT_SKINS.map(x => ({ ...x, data: textures.get(x.name.toLowerCase() + ':' + x.model) || textures.get(x.name.toLowerCase() + ':CLASSIC') || null }));
    return defaultSkinCache;
  }
  async function applySkin(id, data, model, name, existingFile) {
    const account = get(id); if (!account) throw new Error('Selecciona una cuenta.'); const buf = pngBytes(data, [32,64], 'La skin'), variant = normalizedSkinModel(buf,model).toLowerCase();
    if (account.type !== 'premium') { const item = storeSkin(id, data, variant, name || 'Skin local'); emit('acc:skin:update', { id, skin: { data: item.data, model: item.model, cape: null, officialCape: null, capeMode: 'none' } }); return { applied: 'local', item }; }
    const session = await authorization(id); if (!session?.access_token) throw new Error('Vuelve a iniciar sesión con Microsoft antes de aplicar una skin.');
    const form = new FormData(); form.append('variant', variant); form.append('file', new Blob([buf], { type: 'image/png' }), 'xtl-skin.png');
    const response = await fetch('https://api.minecraftservices.com/minecraft/profile/skins', { method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token }, body: form, signal: AbortSignal.timeout(30000) });
    if (!response.ok) { const text = (await response.text()).slice(0, 240); throw new Error(response.status === 401 ? 'Minecraft rechazó la sesión. Cierra sesión y vuelve a iniciar con Microsoft.' : response.status === 403 ? 'Microsoft rechazó el cambio. Confirma que esta cuenta tiene Minecraft Java y que la sesión pertenece al perfil correcto.' : response.status === 429 ? 'Minecraft limitó temporalmente los cambios de skin. Espera unos minutos y vuelve a intentarlo.' : `Minecraft no pudo aplicar la skin (HTTP ${response.status})${text ? ': ' + text : ''}`); }
    bumpOfficialSkinRevision(id);
    let officialProfile = null;
    try { officialProfile = await response.json(); } catch {}
    const confirmsUpload = profile => Array.isArray(profile?.skins) && profile.skins.some(s => String(s.state || '').toUpperCase() === 'ACTIVE' && String(s.variant || '').toLowerCase() === variant);
    if (!confirmsUpload(officialProfile)) {
      try {
        const check = await fetch('https://api.minecraftservices.com/minecraft/profile', { headers: { Authorization: 'Bearer ' + session.access_token }, signal: AbortSignal.timeout(12000) });
        if (check.ok) officialProfile = await check.json();
      } catch (error) { log.warn('La skin se envió a Minecraft, pero no se pudo confirmar el perfil todavía: ' + error.message); }
    }
    const confirmed = confirmsUpload(officialProfile);
    const d=read(), a=d.list.find(x=>x.id===id); a.skinFile=null; a.skinModel=variant.toUpperCase(); write(d);
    const existingPath=skinNameOk(id,existingFile)?path.join(paths.skins,existingFile):'';
    const hasHistory=!!existingPath&&metaFor(existingFile).kind!=='cape'&&fs.existsSync(existingPath)&&fs.readFileSync(existingPath).equals(buf);
    if(!hasHistory)try{rememberSkinAsset(id,data,variant,name||'Skin aplicada',false);}catch(error){log.warn('La skin se aplicó, pero no se pudo guardar en el historial: '+error.message);}
    const previous=readOfficialSkinCache(id)||{}, official={...previous,data:'data:image/png;base64,'+buf.toString('base64'),officialCape:previous.officialCape||null,capes:previous.capes||[],capesFetchedAt:previous.capesFetchedAt||0,capeId:previous.capeId||a.capeId||null,model:variant.toUpperCase(),fetchedAt:Date.now()};
    persistOfficialSkinCache(id,official);emit('acc:skin:update',{id,skin:visibleOfficialSkin(official,a)});
    return { applied:'official', confirmed, model:variant.toUpperCase(), profileName: officialProfile?.name || account.name };
  }
  async function resetSkin(id) {
    const account = get(id); if (!account) throw new Error('Selecciona una cuenta.');
    if (account.type === 'premium') { const session = await authorization(id); if (!session?.access_token) throw new Error('Vuelve a iniciar sesión con Microsoft antes de restablecer la skin.'); const response = await fetch('https://api.minecraftservices.com/minecraft/profile/skins/active', { method: 'DELETE', headers: { Authorization: 'Bearer ' + session.access_token }, signal: AbortSignal.timeout(20000) }); if (!response.ok) throw new Error(`Minecraft no pudo restablecer la skin (HTTP ${response.status}).`); }
    const d=read(), a=d.list.find(x=>x.id===id); a.skinFile=null; write(d);
    if(a.type==='premium'){
      bumpOfficialSkinRevision(id);
      officialSkinCache.delete(id);try{fs.unlinkSync(officialSkinCachePath(id));}catch{}
      refreshOfficialSkin(id).catch(error=>log.warn('No se pudo actualizar la skin después de restablecerla: '+error.message));
    }
    return true;
  }
  function clearSkin(id) { const d = read(), a = d.list.find(x => x.id === id); if (!a) return false; a.skinFile = null; write(d); return true; }
  async function authorization(id) {
    const a = get(id); if (!a) throw new Error('El perfil activo ya no existe.');
    // Match MCLC's offline authenticator: use the deterministic offline UUID
    // as both placeholder tokens. Empty values can break mods that inspect
    // launch auth fields, despite offline-mode servers accepting the player.
    if (a.type === 'offline') return { access_token: a.id, client_token: a.id, uuid: a.id, name: a.name, user_properties: '{}', meta: { type: 'offline' }, demo: false };
    // Refresh each account with the client ID that issued its refresh token.
    // Existing installations without this marker used MSMC's legacy ID.
    const xbox = await microsoftAuthFactory(a.authClientId || LEGACY_MINECRAFT_CLIENT_ID).refresh(tokenFor(a)), mc = await getMinecraftWithRetry(xbox);
    const latest = xbox.save(); saveToken(id, latest);
    if (mc.profile && mc.profile.name !== a.name) { const d = read(), rec = d.list.find(x => x.id === id); if (rec) { rec.name = mc.profile.name; write(d); } }
    return mc.mclc();
  }
  return { list, loginPremium, addOffline, setActive, remove, get, skin, refreshSkin, capeOptions, selectCape, lookupSkin, defaultSkins, applySkin, resetSkin, importSkin, importCape, clearCape, clearSkin, skinHistory, deleteSkinHistory, toggleSkinFavorite, skinLooks, migrateSkinLooks, applySkinLook, deleteSkinLook, selectSkin, storeSkin, saveSkinLook, setSkinModel, authorization, offlineUuid };
};

