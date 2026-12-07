// Menú y navegación dinámicos: búsqueda rápida (Ctrl+K), atajos, menú contraíble, transiciones y aviso «Guardado».
(() => {
  const X = window.X, S = X.S, KEY = 'xtl.slim';
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  /* ---------- menú lateral contraíble (se recuerda entre sesiones) ---------- */
  let compact = true; const slim = () => compact;
  const applySlim = () => { document.body.classList.toggle('slim', slim()); const b = $('#collapse'); if (b) b.title = slim() ? 'Expandir menú (Ctrl+B)' : 'Contraer menú (Ctrl+B)'; $$('.nb').forEach(n => { n.title = slim() ? '' : n.dataset.label; }); setTimeout(() => X.moveInd && X.moveInd(), 280); };
  X.acts.toggleSide = () => { compact = !compact; applySlim(); };
  applySlim();

  // Reduce el trabajo de animación CSS al minimizar o cambiar de aplicación.
  const syncBackgroundMotion = () => document.documentElement.classList.toggle('ui-backgrounded', document.hidden);
  document.addEventListener('visibilitychange', syncBackgroundMotion, { passive: true });
  syncBackgroundMotion();

  /* ---------- aviso «Guardado» inmediato al cambiar ajustes ---------- */
  let st, savedFrame; X.flashSaved = () => { const e = $('#saved'); if (!e) return; e.hidden = false; e.classList.remove('flash'); if (savedFrame) cancelAnimationFrame(savedFrame); savedFrame = requestAnimationFrame(() => { savedFrame = 0; if (!e.hidden) e.classList.add('flash'); }); clearTimeout(st); st = setTimeout(() => { e.hidden = true; }, 1900); };

  /* ---------- transición escalonada al cambiar de sección ---------- */
  const go = X.go;
  X.go = v => { go(v); const s = $('#' + v); if (s) { s.classList.add('stg'); setTimeout(() => s.classList.remove('stg'), 260); } };

  /* ---------- paleta de búsqueda rápida ---------- */
  const qk = $('#qk'); let q = '', sel = 0, list = [];
  const items = () => {
    const L = [];
    X.NAV.forEach(([v, t, i]) => { const shortcut = X.HOTKEYS.indexOf(v) + 1; L.push({ g: 'Ir a', t, i, hint: shortcut ? 'Ctrl+' + shortcut : '', kw: v, run: () => X.go(v) }); });
    L.push({ g: 'Acciones', t: 'Administrar jugadores locales', i: 'user', kw: 'offline cuenta jugador local', run: () => X.go('accounts') }, { g: 'Acciones', t: 'Jugar', i: 'play', kw: 'iniciar minecraft play', run: () => X.acts.play() }, { g: 'Acciones', t: 'Nuevo perfil', i: 'plus', kw: 'crear perfil instancia', run: () => X.acts.newProfile() }, { g: 'Acciones', t: 'Buscar actualizaciones', i: 'check', kw: 'update version', run: () => { X.go('home'); X.acts.checkUpdate(); } }, { g: 'Acciones', t: 'Ver registros', i: 'sliders', kw: 'logs errores', run: () => X.acts.goLogs() }, { g: 'Acciones', t: slim() ? 'Expandir men? lateral' : 'Contraer men? lateral', i: 'chev', hint: 'Ctrl+B', kw: 'sidebar barra', run: () => X.acts.toggleSide() });
    S.profiles.forEach(p => L.push({ g: 'Perfiles', t: 'Usar perfil: ' + p.name, small: p.mc + ' · ' + p.loader, i: 'layers', kw: [p.name, p.mc, p.loader].join(' '), run: () => X.acts.useProfile({ dataset: { id: p.id } }) }));
    return L;
  };
  const paintQk = () => {
    let g = '', n = 0;
    const rows = list.map((it, k) => { const h = it.g !== g ? `<div class="qh">${esc(g = it.g)}</div>` : ''; n++;
      return `${h}<div class="q ${k === sel ? 'on' : ''}" data-qi="${k}">${ic(it.i, 18)}<span>${esc(it.t)}</span>${it.small ? `<small>${esc(it.small)}</small>` : ''}${it.hint ? `<small><kbd>${esc(it.hint)}</kbd></small>` : ''}</div>`; }).join('');
    $('#qkres').innerHTML = rows || '<div class="qh" style="padding:16px 12px">Sin resultados</div>';
    const on = $('#qkres .q.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  };
  const filter = () => { const w = norm(q).split(/\s+/).filter(Boolean); list = items().filter(it => { const h = norm(it.t + ' ' + it.kw + ' ' + (it.small || '')); return w.every(x => h.includes(x)); }); sel = Math.min(sel, Math.max(0, list.length - 1)); };
  const openQk = () => { q = ''; sel = 0; qk.hidden = false; qk.innerHTML = '<div class="box" role="dialog" aria-label="Búsqueda rápida"><input type="text" id="qkin" placeholder="Busca una sección, acción o perfil…" autocomplete="off" spellcheck="false"><div class="res" id="qkres"></div></div>'; filter(); paintQk(); $('#qkin').focus(); };
  const closeQk = () => { qk.hidden = true; qk.innerHTML = ''; };
  const runQk = k => { const it = list[k]; if (!it) return; closeQk(); Promise.resolve().then(it.run).catch(e => toast(msg(e), 'err', 8000)); };
  X.acts.openPalette = () => (qk.hidden ? openQk() : closeQk());
  const btn = $('#qkbtn'); if (btn) btn.innerHTML = ic('search', 16) + '<span>Buscar</span><kbd>Ctrl K</kbd>';
  qk.addEventListener('input', e => { if (e.target.id === 'qkin') { q = e.target.value; sel = 0; filter(); paintQk(); } });
  qk.addEventListener('click', e => { if (e.target === qk) return closeQk(); const r = e.target.closest('[data-qi]'); if (r) runQk(+r.dataset.qi); });
  qk.addEventListener('mousemove', e => { const r = e.target.closest('[data-qi]'); if (r && +r.dataset.qi !== sel) { sel = +r.dataset.qi; $$('#qkres .q').forEach((d, k) => d.classList.toggle('on', k === sel)); } });
  qk.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { sel = list.length ? (sel + 1) % list.length : 0; paintQk(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = list.length ? (sel - 1 + list.length) % list.length : 0; paintQk(); e.preventDefault(); }
    else if (e.key === 'Enter') { runQk(sel); e.preventDefault(); }
  });

  /* ---------- atajos de teclado ---------- */
  document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey, tag = (e.target.tagName || '').toLowerCase(), typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (e.key === 'Escape' && !qk.hidden) { closeQk(); e.preventDefault(); return; }
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { X.acts.openPalette(); e.preventDefault(); return; }
    if (!qk.hidden || S.editor) return;
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') { X.acts.toggleSide(); e.preventDefault(); return; }
    if (mod && /^[1-9]$/.test(e.key)) { const target = X.HOTKEYS[+e.key - 1]; if (target) { X.go(target); e.preventDefault(); return; } }
    if (e.key === '/' && !typing && !mod) { const i = $('main>section:not([hidden]) input[type=search]'); if (i) { i.focus(); e.preventDefault(); } }
  });

  // Show the first usable Home frame before local account/profile reads finish.
  X._shownView = null;
  X.go('home');
})();
