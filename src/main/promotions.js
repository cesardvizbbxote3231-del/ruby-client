const fs = require('fs'), path = require('path'), net = require('net');

const FEED_URL = 'https://raw.githubusercontent.com/cesardvizbbxote3231-del/ruby-client/main/ads/campaigns.json';
const IMAGE_PREFIX = 'https://raw.githubusercontent.com/cesardvizbbxote3231-del/ruby-client/main/ads/media/';
const CACHE_TTL = 30 * 60 * 1000;
const REQUEST_TIMEOUT = 4500;
const MAX_FEED_BYTES = 256 * 1024;
const LOCAL_HOSTS = new Set(['localhost', 'localhost.localdomain']);

function isPublicHttps(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    const host = url.hostname.toLowerCase(), address = host.replace(/^\[|\]$/g, '');
    if (!host || LOCAL_HOSTS.has(host) || host.endsWith('.local') || host.endsWith('.localhost') || net.isIP(address)) return false;
    return true;
  } catch { return false; }
}

function normalizeCampaigns(payload, now = Date.now()) {
  if (!payload || payload.version !== 1 || !Array.isArray(payload.campaigns)) return [];
  const seen = new Set();
  return payload.campaigns.slice(0, 12).flatMap(item => {
    if (!item || item.enabled !== true || !/^[a-z0-9][a-z0-9_-]{1,47}$/i.test(String(item.id || '')) || seen.has(String(item.id))) return [];
    const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
    const start = item.startsAt ? Date.parse(item.startsAt) : 0;
    const end = item.endsAt ? Date.parse(item.endsAt) : Number.MAX_SAFE_INTEGER;
    if ((item.startsAt && !Number.isFinite(start)) || (item.endsAt && !Number.isFinite(end)) || now < start || now > end) return [];
    const targetUrl = text(item.targetUrl, 2048);
    if (!isPublicHttps(targetUrl)) return [];
    const imageUrl = text(item.imageUrl, 2048);
    if (imageUrl && (!imageUrl.startsWith(IMAGE_PREFIX) || !isPublicHttps(imageUrl))) return [];
    const sponsor = text(item.sponsor, 64), title = text(item.title, 96), description = text(item.description, 180), cta = text(item.cta || 'Ver promoción', 32);
    if (!sponsor || !title || !description) return [];
    seen.add(String(item.id));
    return [{ id: String(item.id), sponsor, title, description, cta, targetUrl, imageUrl, startsAt: item.startsAt || null, endsAt: item.endsAt || null }];
  });
}

module.exports = function makePromotions({ paths, platform, log = { warn() {} }, fetchImpl = fetch, clock = Date.now }) {
  const cacheFile = path.join(paths.cache, 'sponsor-campaigns.json');
  let campaigns = [];
  let updatedAt = 0;
  let request = null;

  function persist(value) {
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      const tmp = cacheFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ savedAt: clock(), version: 1, campaigns: value }), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, cacheFile);
    } catch (error) { log.warn('No se pudo guardar la caché de anuncios: ' + error.message); }
  }

  function loadCache() {
    try {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const rows = normalizeCampaigns({ version: 1, campaigns: cached.campaigns }, clock());
      campaigns = rows;
      updatedAt = Number(cached.savedAt) || 0;
    } catch {}
  }

  async function refresh() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    timer.unref?.();
    try {
      const response = await fetchImpl(FEED_URL, { headers: { 'User-Agent': `ruby-client/${require('../../package.json').version}`, Accept: 'application/json' }, signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const advertisedSize = Number(response.headers.get('content-length')) || 0;
      if (advertisedSize > MAX_FEED_BYTES) throw new Error('El archivo de anuncios supera el tamaño permitido.');
      const body = await response.text();
      if (Buffer.byteLength(body, 'utf8') > MAX_FEED_BYTES) throw new Error('El archivo de anuncios supera el tamaño permitido.');
      const normalized = normalizeCampaigns(JSON.parse(body), clock());
      campaigns = normalized;
      updatedAt = clock();
      persist(normalized);
    } catch (error) {
      log.warn('No se pudieron actualizar los anuncios patrocinados: ' + error.message);
      updatedAt = clock();
    } finally { clearTimeout(timer); }
    return campaigns.slice(0, 2);
  }

  loadCache();
  return {
    list() {
      if (request) return request;
      if (updatedAt && clock() - updatedAt < CACHE_TTL) return Promise.resolve(campaigns.slice(0, 2));
      request = refresh().finally(() => { request = null; });
      return request;
    },
    async open(id) {
      const active = normalizeCampaigns({ version: 1, campaigns }, clock());
      const item = active.find(campaign => campaign.id === String(id));
      if (!item) throw new Error('Esta promoción ya no está disponible.');
      if (!isPublicHttps(item.targetUrl)) throw new Error('El enlace de la promoción no es seguro.');
      await platform.openExternal(item.targetUrl);
      return true;
    }
  };
};
