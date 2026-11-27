const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
module.exports = function makeNotifications(paths, emit = () => {}) {
  const file = paths.notifications || path.join(paths.base, 'notifications.json');
  let items = [];
  try { const data = JSON.parse(fs.readFileSync(file, 'utf8')); items = Array.isArray(data) ? data : []; } catch {}
  const save = () => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(items.slice(0, 250), null, 2)); fs.renameSync(tmp, file); } catch { /* Notification persistence must never interrupt game/session events. */ } };
  function add({ title, body = '', type = 'info', important = false, action = null } = {}) {
    const item = { id: crypto.randomUUID(), title: String(title || 'Aviso').slice(0, 140), body: String(body).slice(0, 1200), type: ['mail', 'download', 'update', 'error', 'game', 'info'].includes(type) ? type : 'info', important: !!important, action, createdAt: new Date().toISOString(), readAt: null };
    items.unshift(item); items = items.slice(0, 250); save(); emit('notification:new', item); return item;
  }
  function list() { return [...items]; }
  function markRead(id) { const n = items.find(x => x.id === String(id)); if (!n) return false; n.readAt ||= new Date().toISOString(); save(); return true; }
  function remove(id) { const length = items.length; items = items.filter(x => x.id !== String(id)); if (length !== items.length) save(); return length !== items.length; }
  function clearRead() { const length = items.length; items = items.filter(x => !x.readAt); if (length !== items.length) save(); return length - items.length; }
  function markAllRead() { const now = new Date().toISOString(); let count = 0; for (const n of items) if (!n.readAt) { n.readAt = now; count++; } if (count) save(); return count; }
  return { add, list, markRead, markAllRead, remove, clearRead, unread: () => items.filter(x => !x.readAt).length };
};
