const fs = require('fs');
const path = require('path');
const net = require('net');
const dns = require('dns').promises;
const crypto = require('crypto');
const { domainToASCII } = require('url');

const BUILT_INS = [
  { id: 'featured-hypixel', name: 'Hypixel', address: 'mc.hypixel.net', category: 'Minijuegos', description: 'Bed Wars, SkyBlock, SkyWars y más.', banner: 'hypixel', official: 'support.hypixel.net' },
  { id: 'featured-sarexsafio-1', name: 'Sarexsafio 1', address: 'ads2.infection.fun', category: 'Comunidad', description: 'Servidor de Minecraft Sarexsafio 1.', banner: 'sarexsafio-1' },
  { id: 'featured-wynncraft', name: 'Wynncraft', address: 'play.wynncraft.com', category: 'RPG', description: 'Aventura MMORPG con clases, misiones y mazmorras.', banner: 'wynn', official: 'wynncraft.com' }
];
const EVENT_PACKS = {
  'featured-sarexsafio-1': {
    version: 'SAREXSAFIO4-XTL-1.21.1-v11',
    filename: 'Sarexsafio4-XTL-1.21.1-v11-completo-Qumara-4.2.7.mrpack.zip',
    title: 'Sarexsafio 4 · Pack completo Qumara 4.2.7',
    url: 'https://github.com/cesardvizbbxote3231-del/ruby-client/releases/download/sarexsafio-v11/Sarexsafio4-XTL-1.21.1-v11-completo-Qumara-4.2.7.mrpack.zip',
    sha256: '5dd449904af945aa7aa1a245231f3ad02005e63191b8f59b3bdbd377f5ddd8d5',
    size: 835449751,
    minecraft: '1.21.1',
    loader: 'fabric',
    loaderVersion: '0.20.1'
  }
};
const V = n => { let x = n >>> 0, out = []; while (x & 0xffffff80) { out.push((x & 0x7f) | 0x80); x >>>= 7; } out.push(x); return Buffer.from(out); };
function readV(buf, at = 0) { let n = 0, shift = 0; for (let i = at; i < Math.min(buf.length, at + 5); i++) { const b = buf[i]; n |= (b & 0x7f) << shift; if (!(b & 0x80)) return { value: n >>> 0, next: i + 1 }; shift += 7; } return null; }
function frame(data) { return Buffer.concat([V(data.length), data]); }
function packet(parts) { return frame(Buffer.concat(parts)); }
function parseAddress(raw) {
  let s = String(raw || '').trim().replace(/^minecraft:\/\//i, ''); if (!s || s.length > 270 || /[\s/@?#]/.test(s)) throw new Error('Escribe un servidor como ejemplo.net o ejemplo.net:25565.');
  let host, port = 25565, explicitPort = false;
  const ipv6 = s.match(/^\[([0-9a-f:]+)\](?::(\d{1,5}))?$/i);
  if (ipv6 && net.isIP(ipv6[1]) === 6) { host = ipv6[1]; if (ipv6[2]) { port = +ipv6[2]; explicitPort = true; } }
  else { const m = s.match(/^([^:]+)(?::(\d{1,5}))?$/); if (!m) throw new Error('La dirección del servidor no es válida.'); host = domainToASCII(m[1].replace(/\.$/, '').toLowerCase()); if (!host || host.length > 253 || net.isIP(host) === 6) throw new Error('El dominio/IP del servidor no es válido.'); if (net.isIP(host) !== 4 && !(host === 'localhost' || host.split('.').every(x => x.length && x.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(x)))) throw new Error('El dominio del servidor no es válido.'); if (m[2]) { port = +m[2]; explicitPort = true; } }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('El puerto debe estar entre 1 y 65535.');
  return { host, port, explicitPort, display: (net.isIP(host) === 6 ? `[${host}]` : host) + (explicitPort ? ':' + port : '') };
}
function plainText(x) { if (typeof x === 'string') return x; if (Array.isArray(x)) return x.map(plainText).join(''); if (x && typeof x === 'object') return String(x.text || x.translate || '') + plainText(x.extra || []); return ''; }

module.exports = function makeServers({ paths, log = { warn: () => {} } }) {
  const file = path.join(paths.base, 'servers.json'), statusCache = new Map(); let custom = [];
  try { const x = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(x)) custom = x.filter(s => s && /^custom_[a-f0-9]{12}$/.test(s.id)); } catch {}
  const save = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(custom, null, 2)); fs.renameSync(tmp, file); };
  const list = () => [...BUILT_INS, ...custom].map(s => ({ ...s, status: statusCache.get(s.id) || null }));
  const get = id => { const s = [...BUILT_INS, ...custom].find(x => x.id === String(id)); if (!s) throw new Error('Ese servidor ya no está en la lista.'); return s; };
  function add({ name, address, category = 'Personalizado', description = '' } = {}) {
    name = String(name || '').trim().slice(0, 48); if (name.length < 2) throw new Error('El servidor necesita un nombre.');
    const addr = parseAddress(address), id = 'custom_' + crypto.randomBytes(6).toString('hex');
    const entry = { id, name, address: addr.display, category: String(category || 'Personalizado').slice(0, 32), description: String(description || '').slice(0, 180), banner: 'custom', bannerData: '' };
    custom.push(entry); save(); return { ...entry, status: null };
  }
  function remove(id) { if (!String(id).startsWith('custom_')) throw new Error('Los servidores destacados no se pueden quitar.'); const before = custom.length; custom = custom.filter(s => s.id !== id); if (before === custom.length) throw new Error('Servidor personalizado no encontrado.'); statusCache.delete(id); save(); return true; }
  function setBanner(id, data) { const s = custom.find(x => x.id === String(id)); if (!s) throw new Error('Solo puedes cambiar la imagen de servidores propios.'); const val = String(data || ''); if (val && (!/^data:image\/(?:png|jpeg|webp);base64,/.test(val) || val.length > 750000)) throw new Error('La imagen debe ser PNG, JPG o WebP y pesar menos de 550 KB.'); s.bannerData = val; save(); return { ...s, status: statusCache.get(s.id) || null }; }
  async function targetFor(addr) {
    if (addr.explicitPort || net.isIP(addr.host) || addr.host === 'localhost') return { host: addr.host, port: addr.port };
    try { const rr = await dns.resolveSrv('_minecraft._tcp.' + addr.host); if (rr.length) { rr.sort((a, b) => a.priority - b.priority || b.weight - a.weight); return { host: rr[0].name.replace(/\.$/, ''), port: rr[0].port }; } } catch {}
    return { host: addr.host, port: addr.port };
  }
  async function pingOne(id) {
    const s = get(id), now = Date.now(), cached = statusCache.get(s.id); if (cached && now - cached.checkedAt < 30000) return cached;
    const addr = parseAddress(s.address), target = await targetFor(addr), started = Date.now();
    return new Promise(resolve => {
      let sock, buf = Buffer.alloc(0), finished = false;
      const end = result => { if (finished) return; finished = true; try { sock && sock.destroy(); } catch {} const out = { ...result, checkedAt: Date.now() }; statusCache.set(s.id, out); resolve(out); };
      const handshake = packet([V(0), V(767), V(Buffer.byteLength(addr.host)), Buffer.from(addr.host), Buffer.from([addr.port >> 8, addr.port & 255]), V(1)]);
      const request = packet([V(0)]);
      try { sock = net.createConnection({ host: target.host, port: target.port }); } catch (e) { end({ online: false, error: e.message }); return; }
      sock.setTimeout(3500);
      sock.once('connect', () => { try { sock.write(Buffer.concat([handshake, request])); } catch (e) { end({ online: false, error: e.message }); } });
      sock.on('timeout', () => end({ online: false, error: 'Tiempo de espera agotado.' }));
      sock.on('error', e => end({ online: false, error: e.code === 'ENOTFOUND' ? 'No se encontró el servidor.' : 'No se pudo conectar ahora.' }));
      sock.on('data', chunk => {
        buf = Buffer.concat([buf, chunk]); if (buf.length > 256 * 1024) return end({ online: false, error: 'Respuesta de estado demasiado grande.' });
        const length = readV(buf); if (!length || buf.length < length.next + length.value) return;
        const idPacket = readV(buf, length.next); if (!idPacket || idPacket.value !== 0) return end({ online: false, error: 'Respuesta de estado no válida.' });
        const strLen = readV(buf, idPacket.next); if (!strLen || buf.length < strLen.next + strLen.value) return;
        try {
          const data = JSON.parse(buf.subarray(strLen.next, strLen.next + strLen.value).toString('utf8'));
          const favicon = typeof data.favicon === 'string' && data.favicon.startsWith('data:image/png;base64,') && data.favicon.length < 100000 ? data.favicon : '';
          end({ online: true, latency: Date.now() - started, motd: plainText(data.description).slice(0, 180), players: { online: Math.max(0, +data.players?.online || 0), max: Math.max(0, +data.players?.max || 0) }, version: String(data.version?.name || '').slice(0, 64), favicon });
        } catch { end({ online: false, error: 'El servidor devolvió un estado no válido.' }); }
      });
    });
  }
  async function refresh() { const all = list(); let i = 0; await Promise.all(Array.from({ length: Math.min(4, all.length) }, async () => { while (i < all.length) { const s = all[i++]; try { await pingOne(s.id); } catch (e) { log.warn('Ping de servidor falló: ' + e.message); } } })); return list(); }
  function forJoin(id) { const s = get(id), a = parseAddress(s.address); return { id: s.id, name: s.name, host: a.host, port: a.port, address: a.display }; }
  const eventPack = id => EVENT_PACKS[String(id)] ? { ...EVENT_PACKS[String(id)] } : null;
  return { list, get, add, remove, setBanner, ping: pingOne, refresh, forJoin, eventPack, builtIns: BUILT_INS.map(s => ({ ...s })) };
};
