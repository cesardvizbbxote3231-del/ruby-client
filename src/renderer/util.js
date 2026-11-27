const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const msg = e => String((e && e.message) || e);
const IC = {
  home: '<path d="M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
  skin: '<path d="M8 3 4 5 2.5 9l4 2V21h11V11l4-2L20 5l-4-2c-.5 2-1.8 3-4 3S8.5 5 8 3z"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/><path d="M3 17l9 5 9-5"/>',
  box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-1.8 1.8-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V20h-2.55v-.1a1.7 1.7 0 0 0-1.03-1.56 1.7 1.7 0 0 0-1.88.34l-.06.06-1.8-1.8.06-.06A1.7 1.7 0 0 0 8.1 15a1.7 1.7 0 0 0-1.56-1.03H6v-2.55h.1a1.7 1.7 0 0 0 1.56-1.03 1.7 1.7 0 0 0-.34-1.88l-.06-.06 1.8-1.8.06.06A1.7 1.7 0 0 0 11 6.37 1.7 1.7 0 0 0 12.03 4.8V4h2.55v.1a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.88-.34l.06-.06 1.8 1.8-.06.06A1.7 1.7 0 0 0 19 9a1.7 1.7 0 0 0 1.56 1.03h.1v2.55h-.1A1.7 1.7 0 0 0 19 13.6"/>',
  play: '<path d="M7 4l13 8-13 8z"/>', chev: '<path d="M15 6l-6 6 6 6"/>', search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>', plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="M5 12l5 5 9-10"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>', bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>', discord: '<path d="M8 8c2-1 6-1 8 0l1-2 3 2c2 3 2 7 1 10-2 2-4 3-6 3l-1-2h-4l-1 2c-2 0-4-1-6-3-1-3-1-7 1-10l3-2z"/><circle cx="9" cy="13" r="1"/><circle cx="15" cy="13" r="1"/>'
};
const ic = (n, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n] || ''}</svg>`;
function toast(text, kind = 'ok', ms = 4800) {
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = text; t.title = 'Clic para cerrar'; t.onclick = () => t.remove(); const box = $('#toasts'); box.appendChild(t); while (box.children.length > 3) box.firstChild.remove(); setTimeout(() => t.remove(), ms);
}
function askText({ title = 'Escribe un nombre', label = 'Nombre', value = '', placeholder = '', submitLabel = 'Guardar', maxLength = 80 } = {}) {
  return new Promise(resolve => {
    const modal = $('#modal');
    if (!modal) return resolve(null);
    let finished = false;
    const finish = result => {
      if (finished) return;
      finished = true;
      document.removeEventListener('keydown', onKeyDown);
      modal.removeEventListener('click', onBackdrop);
      modal.hidden = true;
      modal.replaceChildren();
      resolve(result);
    };
    const onKeyDown = event => { if (event.key === 'Escape') { event.preventDefault(); finish(null); } };
    const onBackdrop = event => { if (event.target === modal) finish(null); };
    modal.innerHTML = `<form class="dlg text-entry-dialog" role="dialog" aria-modal="true" aria-labelledby="text-entry-title"><h1 id="text-entry-title">${esc(title)}</h1><label class="lbl" for="text-entry-value">${esc(label)}</label><input id="text-entry-value" type="text" maxlength="${Math.max(1, Math.min(200, Number(maxLength) || 80))}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off"><div class="row" style="justify-content:flex-end;margin:14px 0 0"><button class="btn g" type="button" data-text-cancel>Cancelar</button><button class="btn" type="submit">${esc(submitLabel)}</button></div></form>`;
    modal.hidden = false;
    const form = $('#text-entry-value', modal)?.closest('form');
    const input = $('#text-entry-value', modal);
    form?.addEventListener('submit', event => { event.preventDefault(); const text = input.value.trim(); finish(text || null); });
    $('[data-text-cancel]', modal)?.addEventListener('click', () => finish(null));
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKeyDown);
    input?.focus();
    input?.select();
  });
}
function askConfirm({ message = '¿Quieres continuar?', title, confirmLabel, cancelLabel = 'Cancelar', danger } = {}) {
  return new Promise(resolve => {
    const modal = $('#modal');
    if (!modal) return resolve(false);
    const text = String(message), destructive = danger ?? /eliminar|quitar|borrar|limpiar|desinstalar/i.test(text);
    let finished = false;
    const finish = result => {
      if (finished) return;
      finished = true;
      document.removeEventListener('keydown', onKeyDown);
      modal.removeEventListener('click', onBackdrop);
      modal.hidden = true;
      modal.replaceChildren();
      resolve(result);
    };
    const onKeyDown = event => { if (event.key === 'Escape') { event.preventDefault(); finish(false); } };
    const onBackdrop = event => { if (event.target === modal) finish(false); };
    const action = confirmLabel || (destructive ? (/quitar/i.test(text) ? 'Quitar' : 'Eliminar') : 'Continuar');
    modal.innerHTML = `<article class="dlg ruby-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="ruby-confirm-title" aria-describedby="ruby-confirm-message"><div class="ruby-confirm-icon ${destructive ? 'danger' : ''}" aria-hidden="true">${destructive ? '!' : '?'}</div><div class="ruby-confirm-copy"><h2 id="ruby-confirm-title">${esc(title || (destructive ? 'Confirmar eliminación' : 'Confirmar acción'))}</h2><p id="ruby-confirm-message">${esc(text)}</p></div><div class="ruby-confirm-actions"><button class="btn g" type="button" data-confirm-cancel>${esc(cancelLabel)}</button><button class="btn ${destructive ? 'r' : ''}" type="button" data-confirm-accept>${esc(action)}</button></div></article>`;
    modal.hidden = false;
    modal.addEventListener('click', onBackdrop);
    $('[data-confirm-cancel]', modal)?.addEventListener('click', () => finish(false));
    $('[data-confirm-accept]', modal)?.addEventListener('click', () => finish(true));
    document.addEventListener('keydown', onKeyDown);
    $('[data-confirm-accept]', modal)?.focus();
  });
}
const when = ts => ts ? new Date(ts).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const mb = n => (n / 1024) + ' GB';
function debounce(fn, ms = 320) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
