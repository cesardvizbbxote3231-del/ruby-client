const fs = require('fs');
const path = require('path');

// Ruby Mail is a remote mailbox adapter. The local file is only a cache of
// messages returned by the configured server; it never pretends to send mail.
module.exports = function makeMail({ paths, settings, emit = () => {}, fetchImpl = global.fetch, getRecipient = () => '' }) {
  const file = paths.mail || path.join(paths.base, 'mail-cache.json');
  let cache = { messages: [], etag: '', syncedAt: 0, hiddenIds: [] };
  let timer = null, busy = false, adminToken = null, adminExpires = 0;
  try { cache = { ...cache, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch {}
  if (!Array.isArray(cache.hiddenIds)) cache.hiddenIds = [];

  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(cache, null, 2)); fs.renameSync(tmp, file);
  };
  const apiBase = () => {
    const raw = String(settings.get().mailApi || '').trim();
    if (!raw) throw new Error('Configura la URL HTTPS de Ruby Mail en Ajustes para conectar el buzon.');
    const u = new URL(raw);
    if (u.username || u.password || u.search || u.hash) throw new Error('La URL de Ruby Mail no puede incluir credenciales, query ni fragmentos.');
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) throw new Error('Ruby Mail solo acepta HTTPS (HTTP se permite en localhost para desarrollo).');
    return u.toString().replace(/\/$/, '');
  };
  async function request(route, { method = 'GET', body, token, headers = {} } = {}) {
    if (!fetchImpl) throw new Error('Este runtime no tiene fetch disponible para conectar Ruby Mail.');
    const response = await fetchImpl(apiBase() + route, { method, headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    if (response.status === 304) return { notModified: true };
    if (!response.ok) throw new Error(`Ruby Mail respondio ${response.status}. Revisa la configuracion del servidor.`);
    if (response.status === 204) return {};
    const length = Number(response.headers.get('content-length') || 0); if (length > 2 * 1024 * 1024) throw new Error('La respuesta de Ruby Mail supera el limite de 2 MB.');
    const text = await response.text(); if (Buffer.byteLength(text) > 2 * 1024 * 1024) throw new Error('La respuesta de Ruby Mail supera el limite de 2 MB.');
    let result; try { result = JSON.parse(text); } catch { throw new Error('El servidor Ruby Mail devolvio JSON no valido.'); }
    if (!result || typeof result !== 'object') throw new Error('El servidor Ruby Mail devolvio una respuesta inesperada.');
    if (!result.etag && response.headers.get('etag')) result.etag = response.headers.get('etag'); return result;
  }
  const list = () => [...cache.messages].sort((a, b) => new Date(b.publishedAt || b.createdAt || 0) - new Date(a.publishedAt || a.createdAt || 0));
  async function sync({ force = false } = {}) {
    if (busy) return { messages: list(), cached: true, syncedAt: cache.syncedAt };
    if (!force && Date.now() - cache.syncedAt < 5 * 60 * 1000) return { messages: list(), cached: true, syncedAt: cache.syncedAt };
    busy = true;
    try {
      const headers = { ...(cache.etag ? { 'If-None-Match': cache.etag } : {}) };
      if (settings.get().mailShareName) { const recipient = String(getRecipient() || '').trim().slice(0, 16); if (recipient) headers['X-XTL-Player'] = recipient; }
      const result = await request('/v1/mail/inbox', { headers });
      if (!result.notModified) {
        const incoming = Array.isArray(result.messages) ? result.messages.slice(0, 500) : [];
        const previousUnread = new Set(cache.messages.filter(m => !m.readAt).map(m => String(m.id)));
        cache.messages = incoming.filter(m => m && typeof m.id === 'string' && m.id.length <= 180 && !cache.hiddenIds.includes(m.id)).map(m => ({ id: m.id, title: String(m.title || m.subject || 'Sin asunto').slice(0, 140), body: String(m.body || m.content || '').slice(0, 10000), sender: String(m.sender || 'Ruby Client').slice(0, 100), type: String(m.type || 'news').slice(0, 32), important: !!m.important, publishedAt: m.publishedAt || m.createdAt || null, readAt: (cache.messages.find(old => old.id === m.id) || {}).readAt || null }));
        const fresh = cache.messages.filter(m => !m.readAt && !previousUnread.has(m.id));
        if (fresh.length) emit('mail:new', fresh.map(publicMessage));
      }
      cache.etag = result.etag || cache.etag; cache.syncedAt = Date.now(); save();
      return { messages: list(), cached: false, syncedAt: cache.syncedAt };
    } finally { busy = false; }
  }
  function publicMessage(m) { return { id: m.id, title: m.title || m.subject || 'Sin asunto', body: m.body || m.content || '', sender: m.sender || 'Ruby Client', type: m.type || 'news', important: !!m.important, publishedAt: m.publishedAt || m.createdAt || null, readAt: m.readAt || null }; }
  function markRead(id) { const m = cache.messages.find(x => x.id === String(id)); if (!m) return false; if (!m.readAt) { m.readAt = new Date().toISOString(); save(); } return true; }
  function remove(id) { const m = cache.messages.find(x => x.id === String(id)); if (!m) return false; cache.hiddenIds = [...new Set([...(cache.hiddenIds || []), m.id])].slice(-1000); cache.messages = cache.messages.filter(x => x.id !== m.id); save(); return true; }
  async function adminLogin({ username, password } = {}) {
    if (!username || !password) throw new Error('Escribe el usuario y la contrasena de administrador del servidor Ruby Mail.');
    const result = await request('/v1/admin/session', { method: 'POST', body: { username: String(username).slice(0, 120), password: String(password).slice(0, 500) } });
    if (!result.accessToken || typeof result.accessToken !== 'string') throw new Error('El servidor no devolvio una sesion administrativa valida.');
    const parsedExpiry = result.expiresAt ? new Date(result.expiresAt).getTime() : 0;
    adminToken = result.accessToken; adminExpires = Number.isFinite(parsedExpiry) && parsedExpiry > Date.now() ? Math.min(parsedExpiry, Date.now() + 8 * 60 * 60 * 1000) : Date.now() + 15 * 60 * 1000;
    return { ok: true, expiresAt: result.expiresAt || new Date(adminExpires).toISOString() };
  }
  async function adminLogout() { const token = currentAdmin(); adminToken = null; adminExpires = 0; if (token && settings.get().mailApi) { try { await request('/v1/admin/session/revoke', { method: 'POST', token }); } catch {} } return true; }
  const currentAdmin = () => { if (adminExpires && Date.now() >= adminExpires) { adminToken = null; adminExpires = 0; } return adminToken; };
  async function send(payload = {}) {
    if (!currentAdmin()) throw new Error('Inicia sesion en el panel administrativo primero.');
    const title = String(payload.title || '').trim(), body = String(payload.body || '').trim();
    if (!title || title.length > 140 || !body || body.length > 10000) throw new Error('El asunto debe tener hasta 140 caracteres y el mensaje hasta 10.000.');
    const type = ['news', 'update', 'maintenance', 'important', 'custom'].includes(payload.type) ? payload.type : 'news';
    const recipients = payload.recipients || { type: 'all' };
    if (!recipients || !['all', 'user'].includes(recipients.type) || (recipients.type === 'user' && (!String(recipients.id || '').trim() || String(recipients.id).length > 160))) throw new Error('El destinatario seleccionado no es válido.');
    const publishAt = payload.publishAt || null; if (publishAt && !Number.isFinite(new Date(publishAt).getTime())) throw new Error('La fecha de publicación no es válida.');
    return request('/v1/admin/messages', { method: 'POST', token: currentAdmin(), body: { title, body, type, important: !!payload.important, recipients, publishAt } });
  }
  async function history() { if (!currentAdmin()) throw new Error('Inicia sesion en el panel administrativo primero.'); return request('/v1/admin/messages?limit=100', { token: currentAdmin() }); }
  async function deleteSent(id) { if (!currentAdmin()) throw new Error('Inicia sesion en el panel administrativo primero.'); return request('/v1/admin/messages/' + encodeURIComponent(String(id)), { method: 'DELETE', token: currentAdmin() }); }
  function startPolling() {
    stopPolling();
    if (!settings.get().mailApi) return false;
    timer = setInterval(() => { sync().then(r => emit('mail:updated', { unread: r.messages.filter(m => !m.readAt).length })).catch(() => {}); }, 5 * 60 * 1000);
    timer.unref?.();
    return true;
  }
  function stopPolling() { if (timer) clearInterval(timer); timer = null; adminToken = null; adminExpires = 0; }
  return { list: () => list().map(publicMessage), sync, markRead, remove, adminLogin, adminLogout, send, history, deleteSent, status: () => ({ configured: !!settings.get().mailApi, syncedAt: cache.syncedAt, unread: cache.messages.filter(m => !m.readAt).length, adminAuthenticated: !!currentAdmin() }), startPolling, stopPolling };
};
