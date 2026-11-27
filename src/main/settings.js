const fs = require('fs');
const DEF = { ram: 0, ramAuto: true, java: 'auto', jvmPreset: true, jvmExtra: '', resW: 1280, resH: 720, lite: false, accent: '#e53950', motion: true, activeProfile: '', activeAccount: '', mailApi: '', mailShareName: false, discordEnabled: true, discordAppId: '1575289250537148497', discordPresenceConfigured: false };
module.exports = function makeSettings(paths, sys) {
  let cur = null;
  const load = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(paths.settings, 'utf8'));
      cur = { ...DEF, ...saved };
      let migrated = false;
      // Preconfigure Ruby's public Discord Application ID for existing installs.
      if (!String(cur.discordAppId || '').trim()) cur.discordAppId = DEF.discordAppId;
      // Enable the first built-in Rich Presence for every install unless the user has changed it.
      if (!cur.discordPresenceConfigured) { cur.discordEnabled = true; cur.discordPresenceConfigured = true; }
      // Migra el color azul anterior al nuevo tema; los acentos personalizados se conservan.
      if (saved.accent === '#6ea8ff') { cur.accent = DEF.accent; migrated = true; }
      // Reemplaza el antiguo valor 0 × 0 (ventana normal) por la resolución
      // predeterminada solicitada, sin tocar tamaños que el usuario eligió.
      if ((Number(saved.resW) || 0) === 0 && (Number(saved.resH) || 0) === 0) { cur.resW = DEF.resW; cur.resH = DEF.resH; migrated = true; }
      if (migrated) try { fs.writeFileSync(paths.settings, JSON.stringify(cur, null, 1)); } catch {}
    } catch { cur = { ...DEF }; }
    return cur;
  };
  const maxRam = () => Math.max(2048, Math.floor(sys.totalMem() / 1048576 * 0.75 / 512) * 512);
  // A conservative 2–4 GB default avoids committing excessive heap on vanilla
  // and keeps room for Windows, the GPU driver, and the launcher. Modded profiles
  // can still choose a higher value explicitly.
  const recommended = () => { const t = sys.totalMem() / 1073741824; return Math.min(maxRam(), (t <= 4 ? 2 : t <= 8 ? 3 : 4) * 1024); };
  const bad = m => { throw new Error(m); };
  const VAL = {
    ram: v => { v = Math.round(+v); if (Number.isNaN(v) || (v !== 0 && (v < 512 || v > maxRam()))) bad('Memoria fuera de rango'); return v; },
    ramAuto: v => !!v,
    java: v => { v = String(v); if (v.length > 500) bad('Java no válido'); return v; },
    jvmPreset: v => !!v, lite: v => !!v, motion: v => !!v,
    jvmExtra: v => String(v).slice(0, 500),
    resW: v => Math.max(640, Math.min(7680, Math.round(+v) || 1280)), resH: v => Math.max(480, Math.min(4320, Math.round(+v) || 720)),
    accent: v => /^#[0-9a-fA-F]{6}$/.test(v) ? v : bad('Color no válido'),
    activeProfile: v => String(v).slice(0, 40), activeAccount: v => String(v).slice(0, 64),
    versionFavorites: v => Array.isArray(v) ? [...new Set(v.map(String).filter(x => /^[A-Za-z0-9._-]{1,64}$/.test(x)))].slice(0, 1000) : bad('Invalid favorites list'),
    mailApi: v => { v = String(v || '').trim().slice(0, 500); if (!v) return ''; let u; try { u = new URL(v); } catch { bad('URL de Ruby Mail no válida'); } if (u.username || u.password || u.search || u.hash) bad('La URL no debe incluir credenciales, query ni fragmentos'); if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) bad('Ruby Mail requiere HTTPS (HTTP solo se permite en localhost)'); return u.toString().replace(/\/$/, ''); },
    mailShareName: v => !!v,
    discordEnabled: v => !!v,
    discordPresenceConfigured: v => !!v,
    discordAppId: v => { v = String(v || '').trim(); if (v && !/^\d{17,22}$/.test(v)) bad('El Application ID de Discord debe ser numérico'); return v; }
  };
  const get = () => { if (!cur) load(); return { ...cur, ramMb: cur.ramAuto ? recommended() : cur.ram || recommended(), maxRam: maxRam(), recRam: recommended(), totalGB: Math.round(sys.totalMem() / 1073741824) }; };
  const set = patch => {
    if (!cur) load();
    for (const [k, v] of Object.entries(patch || {})) if (k in VAL) cur[k] = VAL[k](v);
    if (patch && Object.hasOwn(patch, 'discordEnabled')) cur.discordPresenceConfigured = true;
    fs.mkdirSync(require('path').dirname(paths.settings), { recursive: true }); fs.writeFileSync(paths.settings, JSON.stringify(cur, null, 1)); return get();
  };
  return { get, set };
};
