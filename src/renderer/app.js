// Núcleo del renderer: estado, navegación, menú de cuenta, Inicio, Cuentas y Instancias.
(() => {
  const api = window.api, call = (ch, a) => api.invoke(ch, a).then(r => { if (ch === 'settings:set' && X.flashSaved && Object.keys(a || {}).some(k => !k.startsWith('active'))) X.flashSaved(); return r; });
  const S = { settings: {}, accounts: [], active: '', profiles: [], versions: [], skins: {}, view: 'home', menu: false, clientMenu: false, selAcc: '', login: null, loginErr: null, accountBusy: false, profLoaderFilter: 'all',
    play: { phase: 'idle', step: -1, label: '', pct: 0, error: null }, editor: null, info: {}, java: null, updateMsg: '', modUpdates: {}, mailUnread: 0, notificationUnread: 0, packBusy: false, packProgress: { label: '', pct: 0 } }; 
  const X = window.X = { S, call, acts: {}, chg: {}, inp: {}, views: {} };
  const NAV = [['home', 'Inicio', 'home'], ['servers', 'Servidores', 'server'], ['versions', 'Versiones', 'layers'], ['accounts', 'Cuentas', 'user'], ['profiles', 'Instancias', 'layers'], ['modules', 'Mods', 'box'], ['skins', 'Skins', 'skin'], ['screenshots', 'Capturas', 'image'], ['explore', 'Explorar', 'search'], ['settings', 'Ajustes', 'sliders']];
  const HOTKEYS = ['home', 'servers', 'versions', 'accounts', 'profiles', 'modules', 'skins', 'explore', 'settings'];
  const TITLES = Object.fromEntries(NAV.map(n => [n[0], n[1]])); TITLES.mail = 'Buzón'; TITLES.notifications = 'Notificaciones'; X.NAV = NAV; X.HOTKEYS = HOTKEYS;
  const STEPS = ['Cuenta', 'Perfil', 'Java', 'Archivos', 'Argumentos', 'Inicio'];
  const activeAcc = () => S.accounts.find(a => a.id === S.active) || null;
  const curProfile = () => S.profiles.find(p => p.id === S.settings.activeProfile) || S.profiles[0] || null;
  const status = a => a.type === 'offline' ? ['warn', 'Offline - sin autenticación'] : a.status === 'reauth' ? ['err', 'Vuelve a iniciar sesión'] : ['ok', 'Microsoft - Minecraft Java'];
  Object.assign(X, { activeAcc, curProfile, status });
  const avatar = (a, cls = '') => { const k = a && S.skins[a.id]; return k && k.head ? `<img class="av ${cls}" alt="" src="${k.head}">` : `<span class="av ${cls}">${esc(((a && a.name) || '?')[0].toUpperCase())}</span>`; };
  Object.assign(X, { avatar });

  /* ---------- carga de datos ---------- */
  const skinLoads = new Map();
  async function skinFor(a) {
    const c = S.skins[a.id]; if (c && c.url === a.skinUrl) return;
    const generation = (skinLoads.get(a.id) || 0) + 1; skinLoads.set(a.id, generation);
    const current = () => skinLoads.get(a.id) === generation;
    S.skins[a.id] = { url: a.skinUrl, loading: true, png: null, head: null, cape: null };
    const repaint = () => {
      if (!S.booted || !current()) return;
      if (S.view === 'home') X.render();
      else if (S.view === 'accounts') X.views.accounts();
      else if (S.view === 'skins' && S.skinAccount === a.id) X.views.skins();
      else paintTop();
    };
    const fallbackTimer = setTimeout(() => {
      if (!current() || !S.skins[a.id]?.loading) return;
      S.skins[a.id] = { ...S.skins[a.id], loading: false, error: true };
      repaint();
    }, 8000);
    try {
      const skin = await call('acc:skin', { id: a.id }); if (!current()) return;
      if (!skin) { S.skins[a.id] = { url: a.skinUrl, loading: false, png: null, head: null, cape: null }; repaint(); return; }
      a.skinModel = skin.model || a.skinModel || 'CLASSIC';
      const png = skin.data || null, head = png ? await Skin.head(png, 64).catch(() => null) : null; if (!current()) return;
      S.skins[a.id] = { url: a.skinUrl, loading: false, png, model: a.skinModel, head, cape: skin.cape || null, officialCape: skin.officialCape || null, capeMode: skin.capeMode || 'none', capeId: skin.capeId || null };
      repaint();
    } catch {
      if (!current()) return;
      S.skins[a.id] = { url: a.skinUrl, loading: false, error: true, png: null, head: null, cape: null };
      repaint();
    } finally { clearTimeout(fallbackTimer); }
  }
  X.skinFor = skinFor;
  let accountsRequestGeneration = 0;
  X.reloadAccounts = async () => {
    const generation = ++accountsRequestGeneration;
    const ac = await call('acc:list');
    if (generation !== accountsRequestGeneration) return S.accounts;
    S.accounts = Array.isArray(ac?.accounts) ? ac.accounts : [];
    S.active = String(ac?.active || '');
    const active = S.accounts.find(a => a.id === S.active);
    if (active) skinFor(active);
    return S.accounts;
  };
  const withAccountMutation = async task => {
    if (S.accountBusy || S.login) return;
    S.accountBusy = true;
    document.querySelectorAll('[data-act="switchAcc"],[data-act="logoutActive"],[data-act="useAcc"],[data-act="logoutAcc"],[data-act="offlineAcc"]').forEach(button => { button.disabled = true; });
    try { return await task(); }
    finally { S.accountBusy = false; if (S.view === 'accounts') X.render(); paintTop(); }
  };
  X.reloadProfiles = async () => { S.profiles = await call('profile:list'); };
  X.reloadSettings = async () => { S.settings = await call('settings:get'); applySettings(); };
  let versionsRequest = null, versionsGeneration = 0;
  X.ensureVersions = async ({ refresh = false } = {}) => {
    if (refresh) { S.versions = []; versionsGeneration++; versionsRequest = null; }
    if (S.versions.length) return S.versions;
    const generation = versionsGeneration;
    if (!versionsRequest) versionsRequest = call('versions:list', { refresh }).then(rows => {
      if (!Array.isArray(rows) || rows.some(v => !v || typeof v.id !== 'string' || typeof v.type !== 'string')) throw new Error('El catálogo de Minecraft no tiene un formato válido.');
      if (generation === versionsGeneration) S.versions = rows;
      return rows;
    }).finally(() => { if (generation === versionsGeneration) versionsRequest = null; });
    return versionsRequest;
  };
  X.ensureVersiones = options => X.ensureVersions(options);
  let javaRequest = null;
  X.ensureJava = async (force) => {
    if (force) S.java = null;
    if (S.java) return S.java;
    if (!javaRequest) javaRequest = call('java:list').then(value => (S.java = value)).finally(() => { javaRequest = null; });
    return javaRequest;
  };
  function applySettings() { document.documentElement.style.setProperty('--acc', S.settings.accent || '#e53950'); document.documentElement.dataset.motion = S.settings.motion === false ? 'off' : 'on'; }

  /* ---------- navegación y barra superior ---------- */
  // Insignias del menú: avisan de lo que necesita atención sin abrir cada sección.
  const badges = () => { const a = activeAcc(), ups = Object.values(S.modUpdates || {}).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0);
    return { home: S.play.phase === 'running' ? ['ok', ''] : S.play.phase === 'starting' ? ['acc', ''] : S.play.phase === 'error' ? ['err', '!'] : null,
      accounts: !a ? ['warn', '!'] : null,
      profiles: S.profiles.length ? ['n', String(S.profiles.length)] : ['warn', '+'], modules: ups ? ['acc', String(ups)] : null, explore: null, settings: S.updateAvail ? ['acc', ''] : null }; };
  function moveInd() { const i = $('#navind'), b = $('#nav .nb.on'); if (!i || !b) return; i.style.transform = `translateY(${b.offsetTop}px)`; i.style.height = b.offsetHeight + 'px'; i.style.opacity = 1; }
  X.moveInd = moveInd; window.addEventListener('resize', moveInd);
  function paintNav() {
    const nav = $('#nav'), B = badges();
    if (!nav.dataset.built) { nav.innerHTML = '<i id="navind"></i>' + NAV.map(([v, t, i]) => { const shortcut = HOTKEYS.indexOf(v) + 1; return `<button class="nb" data-act="nav" data-v="${v}" data-label="${t}" title="${t}${shortcut ? ' (Ctrl+' + shortcut + ')' : ''}" aria-label="${t}">${ic(i, 19)}<span>${t}</span><em class="bd" hidden></em></button>`; }).join(''); nav.dataset.built = '1'; }
    $$('.nb', nav).forEach(b => { b.title = document.body.classList.contains('slim') ? '' : b.dataset.label; });
    $$('.nb', nav).forEach(b => { const v = b.dataset.v, on = S.view === v, bd = $('.bd', b), x = B[v]; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      if (x) { bd.hidden = false; bd.className = 'bd ' + x[0]; bd.textContent = x[1]; } else bd.hidden = true; });
    moveInd();
  }
  function paintTop() {
    $('#pt').textContent = TITLES[S.view];
    const brandButton = $('#top-brand'), clientMenu = $('#client-menu');
    if (brandButton) brandButton.setAttribute('aria-expanded', String(!!S.clientMenu));
    if (clientMenu) clientMenu.hidden = !S.clientMenu;
    const back = $('#top-back'), forward = $('#top-forward');
    if (back) back.disabled = routeIndex <= 0;
    if (forward) forward.disabled = routeIndex < 0 || routeIndex >= routeTrail.length - 1;
    const a = activeAcc(), w = $('#accwrap');
    if (!a) { w.innerHTML = `<button class="btn s" data-act="goAccounts">${ic('user', 16)} Iniciar sesión</button>`; return; }
    const [cls, txt] = status(a);
    w.innerHTML = `<div class="accbtn" data-act="toggleMenu">${avatar(a)}<span>${esc(a.name)}</span><span class="pill ${cls}" style="padding:1px 8px"><i class="dot"></i></span></div>` + (S.menu ? `
     <div class="menu"><div class="me">${avatar(a, 'l')}<div class="col" style="gap:2px"><b>${esc(a.name)}</b><span class="tag">${a.type === 'offline' ? 'Cuenta local offline' : 'Cuenta Microsoft - Premium'}</span><span class="pill ${cls}"><i class="dot"></i>${txt}</span></div></div>
      ${S.accounts.filter(x => x.id !== a.id).map(x => `<button class="mi" data-act="switchAcc" data-id="${esc(x.id)}" ${S.accountBusy || S.login ? 'disabled' : ''}>${avatar(x)}<span>${esc(x.name)}</span><span class="tag" style="margin-left:auto">Cambiar</span></button>`).join('')}
      <button class="mi" data-act="addAccount" ${S.accountBusy || S.login ? 'disabled' : ''}>${ic('plus')}<span>Agregar cuenta Microsoft</span></button><button class="mi" data-act="goAccounts">${ic('user')}<span>Administrar jugadores</span></button>
      <button class="mi" data-act="logoutActive" style="color:var(--red)" ${S.accountBusy || S.login ? 'disabled' : ''}><span>Cerrar sesión</span></button></div>` : '');
  }
  let routeTrail = [], routeIndex = -1, followingRoute = false;
  X._shownView = null;
  let pageAnimationFrame = 0;
  X.go = v => {
    if (!TITLES[v] || X._shownView === v) return;
    if (!followingRoute) {
      routeTrail = routeTrail.slice(0, routeIndex + 1);
      routeTrail.push(v); routeIndex = routeTrail.length - 1;
    }
    X._shownView = v; S.view = v; S.menu = false; S.clientMenu = false;
    $$('main>section').forEach(s => { const on = s.id === v; s.hidden = !on; if (on) s.classList.remove('in'); });
    // Restart the lightweight enter effect on the next paint instead of
    // forcing a synchronous layout read (offsetWidth) during every navigation.
    if (pageAnimationFrame) cancelAnimationFrame(pageAnimationFrame);
    pageAnimationFrame = requestAnimationFrame(() => {
      pageAnimationFrame = 0;
      const section = $('#' + CSS.escape(v));
      if (section && !section.hidden && S.view === v) section.classList.add('in');
    });
    X.render();
  };
  X.render = () => { paintNav(); paintTop(); const f = X.views[S.view]; if (f) Promise.resolve().then(f).catch(e => toast(msg(e), 'err')); X.paintPlay(); };
  const closeClientDialog = () => { const modal = $('#modal'); if (!modal) return; modal.hidden = true; modal.replaceChildren(); modal.onclick = null; };
  function showClientDialog(kind, licenseRows = []) {
    const info = S.info || {}, modal = $('#modal'); if (!modal) return;
    const runtime = info.runtime || {}, directories = info.directories || {};
    let title = 'Acerca de Ruby Client', content = '';
    if (kind === 'about') {
      const cells = [['Versión', info.version || 'Desconocida'], ['Distribución', info.packaged ? 'Instalado' : 'Modo desarrollo'], ['Sistema', info.platform || 'Desconocido'], ['Electron', runtime.electron || '—'], ['Chromium', runtime.chromium || '—'], ['Node.js', runtime.node || '—']];
      content = `<p class="client-info-copy">Launcher comunitario para Minecraft Java. Ruby Client no está afiliado a Mojang Studios, Microsoft ni Overwolf.</p><div class="client-info-grid">${cells.map(([label, value]) => `<div class="client-info-cell"><small>${esc(label)}</small><b title="${esc(value)}">${esc(value)}</b></div>`).join('')}</div><div class="client-info-grid">${[['Datos', directories.data], ['Registros', directories.logs], ['Minecraft', directories.minecraft]].filter(([, value]) => value).map(([label, value]) => `<div class="client-info-cell"><small>${esc(label)}</small><b title="${esc(value)}">${esc(value)}</b></div>`).join('')}</div>`;
    } else if (kind === 'licenses') {
      title = 'Licencias';
      const libs = Array.isArray(licenseRows) ? licenseRows : [];
      content = `<p class="client-info-copy">Ruby Client declara su propio código como <b>${esc(info.appLicense || 'UNLICENSED')}</b>. Las bibliotecas de terceros conservan sus licencias originales.</p><div class="client-license-list">${libs.map(lib => `<div class="client-license-row"><b>${esc(lib.name)} ${esc(lib.version)}</b><span>${esc(lib.license || 'Licencia del proveedor')}</span></div>`).join('') || '<div class="tag">No se pudo leer la lista de dependencias.</div>'}</div><p class="client-info-copy">Consulta los textos completos de cada dependencia en su distribución oficial y en el archivo package-lock de Ruby.</p>`;
    } else if (kind === 'privacy') {
      title = 'Privacidad';
      content = `<p class="client-info-copy"><b>Datos locales.</b> Ruby guarda ajustes, perfiles, instancias, registros, notificaciones y datos necesarios para iniciar sesión. Los tokens se cifran con el almacenamiento seguro del sistema cuando está disponible. Skins, capas, mundos y configuraciones permanecen en las carpetas locales.</p><p class="client-info-copy"><b>Servicios conectados.</b> El inicio de sesión y las descargas se comunican con Microsoft/Mojang, Modrinth, GitHub y los servicios necesarios de Minecraft. GitHub sirve el archivo de campañas patrocinadas; esa solicitud puede incluir la información técnica normal de conexión. Discord Rich Presence envía por IPC local la sección y, al jugar, versión/cargador; no incluye UUID, token, nombre de cuenta, mundo o servidor.</p><p class="client-info-copy"><b>Promociones.</b> Los carteles se etiquetan como patrocinados y no se personalizan ni registran impresiones o clics. Si abres uno, el sitio de destino aplica su propia política y puede medir la visita o conversión.</p><p class="client-info-copy"><b>Ruby Mail y registros.</b> El buzón solo se conecta si hay un servidor configurado y guarda una caché local. Los registros también son locales; revísalos antes de exportarlos porque pueden contener rutas y detalles técnicos. No se envían métricas propias de uso. Desinstalar podría no borrar perfiles, mundos ni cachés.</p><p class="client-info-copy"><a href="https://cesardvizbbxote3231-del.github.io/ruby-client-legal/privacidad.html">Ver política de privacidad completa</a>. Contacto: <a href="mailto:Cesardvizbbxote3231@gmail.com">Cesardvizbbxote3231@gmail.com</a>.</p><div class="row"><button class="btn g s" data-act="openClientLink" data-url="https://privacy.microsoft.com/privacystatement">Privacidad de Microsoft</button><button class="btn g s" data-act="closeClientDialog">Cerrar</button></div>`;
    } else {
      title = 'Términos de servicio';
      content = `<p class="client-info-copy">Ruby Client es un launcher independiente, no afiliado a Mojang Studios, Microsoft, Discord ni Modrinth. Al usarlo, aceptas estos términos y las condiciones de los proveedores que elijas.</p><p class="client-info-copy">Debes contar con una licencia válida de Minecraft para las funciones que la requieren. Los perfiles offline solo sirven para uso local y previsualización; no conceden licencia ni acceso a servidores autenticados.</p><p class="client-info-copy">Eres responsable del contenido y archivos que agregues. Mods, modpacks y servicios externos se rigen por las licencias y reglas de sus autores. No uses Ruby para infringir derechos, evadir controles de acceso, distribuir malware o interferir con servicios.</p><p class="client-info-copy">Ruby se ofrece tal cual; compatibilidad, disponibilidad y descargas pueden depender de terceros. Conserva copias de tus mundos. <a href="https://cesardvizbbxote3231-del.github.io/ruby-client-legal/terminos.html">Ver términos de servicio completos</a>. Contacto: <a href="mailto:Cesardvizbbxote3231@gmail.com">Cesardvizbbxote3231@gmail.com</a>.</p><div class="row"><button class="btn g s" data-act="openClientLink" data-url="https://www.minecraft.net/eula">Términos de Minecraft</button><button class="btn g s" data-act="closeClientDialog">Cerrar</button></div>`;
    }
    modal.innerHTML = `<article class="dlg enter client-info-dialog" role="dialog" aria-modal="true" aria-labelledby="client-info-title"><div class="row" style="justify-content:space-between;margin:0 0 8px"><h1 id="client-info-title">${esc(title)}</h1><button class="btn g s" data-act="closeClientDialog" aria-label="Cerrar">✕</button></div>${content}<div class="row" style="justify-content:flex-end;margin:16px 0 0"><button class="btn" data-act="closeClientDialog">Listo</button></div></article>`;
    modal.hidden = false;
    modal.onclick = event => { if (event.target === modal) closeClientDialog(); };
  }
  const closeClientMenu = () => { S.clientMenu = false; paintTop(); };
  Object.assign(X.acts, {
    nav: b => X.go(b.dataset.v), goAccounts: () => X.go('accounts'), goProfiles: () => X.go('profiles'), goLogs: () => { X.go('settings'); setTimeout(() => X.acts.loadLogs && X.acts.loadLogs(), 50); }, openGameLogs: () => call('app:open', { what: 'logs' }),
    navBack: () => { if (routeIndex <= 0) return; routeIndex--; followingRoute = true; try { X.go(routeTrail[routeIndex]); } finally { followingRoute = false; } },
    navForward: () => { if (routeIndex >= routeTrail.length - 1) return; routeIndex++; followingRoute = true; try { X.go(routeTrail[routeIndex]); } finally { followingRoute = false; } },
    toggleClientMenu: () => { S.clientMenu = !S.clientMenu; S.menu = false; paintTop(); },
    clientAbout: () => { closeClientMenu(); showClientDialog('about'); },
    clientCheckUpdate: async () => { closeClientMenu(); await X.acts.checkUpdate(); },
    clientLicenses: async () => { closeClientMenu(); try { showClientDialog('licenses', await call('app:licenses')); } catch (error) { toast(msg(error), 'err', 8000); } },
    clientPrivacy: () => { closeClientMenu(); showClientDialog('privacy'); },
    clientTerms: () => { closeClientMenu(); showClientDialog('terms'); },
    closeClientDialog,
    openClientLink: b => call('app:external', { url: b.dataset.url }),
    clientSettings: () => { closeClientMenu(); X.go('settings'); },
    openClientLogs: async () => { closeClientMenu(); await call('app:open', { what: 'logs' }); },
    exportClientLogs: async () => { closeClientMenu(); const result = await call('logs:export'); if (!result?.canceled) toast('Registros exportados a ' + result.path); },
    restartClient: async () => { closeClientMenu(); if (await askConfirm({message:'¿Reiniciar Ruby Client ahora?'})) await call('app:restart'); },
    toggleMenu: () => { S.menu = !S.menu; paintTop(); },
    switchAcc: b => withAccountMutation(async () => { await call('acc:switch', { id: b.dataset.id }); S.menu = false; await Promise.all([X.reloadAccounts(), X.reloadSettings()]); toast('Cuenta cambiada'); X.render(); }),
    addAccount: () => { S.menu = false; X.go('accounts'); X.acts.loginPremium(); },
    logoutActive: () => withAccountMutation(async () => { const a = activeAcc(); if (a && await askConfirm({message:'¿Cerrar la sesión de ' + a.name + '?',title:'Cerrar sesión',confirmLabel:'Cerrar sesión'})) { await call('acc:remove', { id: a.id }); S.menu = false; await Promise.all([X.reloadAccounts(), X.reloadSettings()]); X.render(); toast('Sesión cerrada'); } })
  });
  document.addEventListener('click', e => {
    if (S.menu && !e.target.closest('#accwrap')) { S.menu = false; paintTop(); }
    if (S.clientMenu && !e.target.closest('.top-brand-wrap')) { S.clientMenu = false; paintTop(); }
  });

  /* ---------- JUGAR: estado y progreso ---------- */
  X.paintPlay = () => {
    const P = S.play, b = $('#playbtn');
    if (b) { b.disabled = P.phase === 'starting'; b.innerHTML = P.phase === 'running' ? 'CERRAR MINECRAFT' : P.phase === 'starting' ? 'INICIANDO...' : ic('play', 20) + ' JUGAR'; }
    const st = $('#steps'); if (st) st.innerHTML = STEPS.map((n, i) => `<i title="${n}" class="${P.phase === 'running' || P.step > i ? 'd' : P.step === i ? 'c' : ''}"></i>`).join('');
    const l = $('#playlabel'); if (l) {
      const label = P.phase === 'running' ? 'Minecraft se está ejecutando.' : P.label || 'Listo para jugar.';
      const state = P.phase === 'starting' ? 'is-starting' : P.phase === 'error' ? 'is-error' : 'is-ready';
      l.innerHTML = '<i class="home-ready-dot ' + state + '"></i><span>' + esc(label) + '</span>';
    }
    const bar = $('#bar'); if (bar) bar.style.width = (P.phase === 'running' ? 100 : P.pct || 0) + '%';
    const s = $('#state'); s.className = 'pill top-state ' + ({ running: 'ok', error: 'err', starting: 'acc' }[P.phase] || ''); s.innerHTML = '<i class="dot"></i>' + ({ running: 'Minecraft en ejecución', starting: 'Iniciando...', error: 'Error al iniciar' }[P.phase] || 'Listo');
  };
  let playRequest = null;
  X.acts.play = async (arg = null) => {
    // The delegated click dispatcher calls every action as (button, event).
    // Home's PLAY button therefore arrives here as an element; only server-card
    // actions pass a server ID string. Never interpret the button as a server.
    const serverId = typeof arg === 'string' && arg.length ? arg : null;
    if (S.play.phase === 'running') {
      if (!await askConfirm({ title: 'Cerrar Minecraft', message: 'Ruby enviará una solicitud de cierre ordenado para que Minecraft guarde los mundos. Si no responde, podrás confirmar el cierre forzado.', confirmLabel: 'Cerrar juego' })) return;
      const stopped = await call('game:stop');
      if (!stopped.closed && stopped.forceAvailable && await askConfirm({ title: 'Minecraft sigue abierto', message: 'La ventana no respondió al cierre. ¿Quieres finalizar el proceso ahora? Puede perderse el progreso que no alcanzó a guardarse.', confirmLabel: 'Finalizar proceso', danger: true })) await call('game:stop', { force: true });
      else if (!stopped.closed) toast('Minecraft sigue abierto. Cierra la ventana del juego para guardar los mundos.', 'warn', 7000);
      return;
    }
    if (playRequest || S.play.phase === 'starting') return toast('Minecraft ya está iniciándose', 'warn');
    if (!S.active) { toast('Elige un jugador local para jugar', 'warn'); return X.go('accounts'); }
    let p = curProfile();
    const autoPackServer = serverId === 'featured-sarexsafio-1';
    if (!p && !autoPackServer) { toast('Crea un perfil primero', 'warn'); return X.go('profiles'); }
    S.play = { phase: 'starting', step: -1, label: 'Preparando...', pct: 0, error: null }; X.render();
    playRequest = (async () => {
      try {
        if (autoPackServer) {
          const prepared = await call('server:prepare', { serverId });
          await Promise.all([X.reloadSettings(), X.reloadProfiles()]);
          p = S.profiles.find(profile => profile.id === prepared.profileId) || curProfile();
          if (!p) throw new Error('Ruby no encontró la instancia del evento después de instalar el pack.');
        }
        const safety = await call('worlds:check', { id: p.id });
        if (safety.migratedLegacyWorldMode) { await X.reloadProfiles(); toast('Esta instancia ahora comparte mundos con perfiles Vanilla/Fabric de la misma versión de Minecraft.', 'ok', 7000); }
        if (safety.migratedWorlds?.length) { const names = safety.migratedWorlds.slice(0, 3).map(world => `«${world.original}» → «${world.movedTo}»`).join(', '); toast(`Ruby conservó mundos con nombres repetidos y los agregó a la carpeta compartida: ${names}${safety.migratedWorlds.length > 3 ? '…' : ''}.`, 'warn', 11000); }
        let allowRecentLock = false;
        if (safety.warning) {
          const names = (safety.sessionLocks || []).map(item => item.world).join(', ');
          const proceed = await askConfirm({ title: 'Comprobar mundos', message: safety.warning + (names ? '\n\nMundo(s): ' + names : '') + '\n\nSi tienes otra partida abierta, cancela y ciérrala primero.', confirmLabel: 'Continuar' });
          if (!proceed) { await call('worlds:cancel', { id: p.id }); S.play = { phase: 'idle', step: -1, label: '', pct: 0, error: null }; X.render(); return; }
          allowRecentLock = true;
        }
        await call('play', { id: p.id, serverId, allowRecentLock });
      }
      catch (e) { if (p?.id) await call('worlds:cancel', { id: p.id }).catch(() => {}); const detail = [msg(e), e.diagnosis?.summary, ...(e.diagnosis?.causes || []), e.diagnosis?.graphics ? 'Adaptador gráfico detectado: ' + e.diagnosis.graphics : '', e.log ? 'Registro de esta sesión: ' + e.log : ''].filter(Boolean).join('\n'); S.play = { phase: 'error', step: -1, label: 'Minecraft no se pudo iniciar.', pct: 0, error: detail, log: e.log || null, diagnosis: e.diagnosis || null }; X.render(); if (['NO_ACCOUNT', 'SESSION_REQUIRED'].includes(e.code)) { await X.reloadAccounts(); X.go('accounts'); } }
      finally { playRequest = null; }
    })();
    return playRequest;
  };
  X.acts.probeVanilla = async button => {
    if (S.vanillaProbeBusy || S.play.phase === 'starting' || S.play.phase === 'running') return;
    const source = curProfile();
    if (!source || source.loader === 'vanilla') return toast('Selecciona primero una instancia con cargador para comparar.', 'warn');
    S.vanillaProbeBusy = true; if (button) button.disabled = true;
    try {
      const name = `Ruby Vanilla ${source.mc}`.slice(0, 40);
      let clean = S.profiles.find(p => p.name === name && p.mc === source.mc && p.loader === 'vanilla' && p.mods === 0);
      if (!clean) {
        toast(`Preparando un perfil Vanilla aislado para Minecraft ${source.mc}…`, 'warn', 6000);
        clean = await call('profile:create', { name, mc: source.mc, loader: 'vanilla' });
      }
      await call('settings:set', { activeProfile: clean.id });
      await Promise.all([X.reloadSettings(), X.reloadProfiles()]);
      S.booted = true; X.go('home');
      toast(`Prueba limpia: Minecraft ${source.mc} Vanilla, sin copiar ni mover tus mods.`, 'ok', 6000);
      await X.acts.play();
    } catch (error) { toast('No se pudo preparar la prueba Vanilla: ' + msg(error), 'err', 9000); }
    finally { S.vanillaProbeBusy = false; if (S.view === 'home') X.render(); }
  };
  api.on('play:step', d => { S.play = { ...S.play, phase: 'starting', step: d.index, label: d.label }; X.paintPlay(); });
  api.on('acc:skin:update', async ({ id, skin } = {}) => {
    const account = S.accounts.find(item => item.id === id); if (!account) return;
    const generation = (skinLoads.get(id) || 0) + 1; skinLoads.set(id, generation);
    const png = skin?.data || null; account.skinModel = skin?.model || account.skinModel || 'CLASSIC';
    S.skins[id] = { ...(S.skins[id] || {}), url: account.skinUrl, loading: false, png, model: account.skinModel, head: null, cape: skin?.cape || null, officialCape: skin?.officialCape || null, capeMode: skin?.capeMode || 'none', capeId: skin?.capeId || null };
    const head = png ? await Skin.head(png, 64).catch(() => null) : null; if (skinLoads.get(id) !== generation) return; S.skins[id].head = head;
    if (S.view === 'home') X.render(); else paintTop();
  });
  api.on('progress', d => { if (S.packBusy) { S.packProgress = { label: d.label || S.packProgress.label, pct: d.total ? Math.min(99, Math.round(d.cur / d.total * 100)) : S.packProgress.pct }; const el = $('#pack-import-status'); if (el) el.textContent = S.packProgress.label + (d.total ? ` · ${S.packProgress.pct}%` : ''); } if (S.play.phase !== 'starting') return; S.play.pct = d.total ? Math.round(d.cur / d.total * 100) : 0; S.play.label = `${d.label || ''} ${d.cur}/${d.total}`; X.paintPlay(); });
  api.on('task', d => { if (S.play.phase === 'starting') { S.play.label = d.label; X.paintPlay(); } if (S.editor && S.editor.busy) { S.editor.msg = d.label; const m = $('#edmsg'); if (m) m.textContent = d.label; } if (S.packBusy && d?.label) { S.packProgress.label = d.label; const el = $('#pack-import-status'); if (el) el.textContent = d.label; } });
  api.on('play:running', d => { S.play = { ...S.play, phase: 'running', pct: 100 }; X.paintPlay(); const safeText = d?.recoveryQuickPlaySkipped ? 'Recuperación: Minecraft abrirá en el menú sin conectarse automáticamente al servidor.' : `Inicio seguro: ${d?.recoveryResources?.moved?.length ? 'resource packs y shaders quedaron en cuarentena reversible' : 'no había resource packs ni shaders que aislar'}; los mods no se modificaron.`; const skinText = d?.offlineSkin?.status === 'vanilla' ? 'Minecraft inició. Las skins offline no se cargan en Vanilla; los demás jugadores también necesitan que el servidor tenga sincronización de skins.' : d?.offlineSkin?.status === 'ready' ? 'Skin offline preparada en tu cliente. Para que otros la vean, el servidor necesita un mod o plugin de sincronización.' : d?.offlineSkin?.status === 'support-unavailable' ? 'Minecraft inició. No se pudo preparar el complemento local de skins; para compartirlas, el servidor también necesita sincronización.' : 'Minecraft se ha iniciado'; const skinWarning = ['vanilla', 'support-unavailable', 'ready'].includes(d?.offlineSkin?.status); toast(d?.safeMode ? safeText : skinText, d?.safeMode || skinWarning ? 'warn' : 'ok', d?.safeMode || skinWarning ? 8000 : 3000); if (d?.graphicsCompatibility?.status === 'failed') toast(d.graphicsCompatibility.message, 'warn', 10000); X.reloadProfiles(); });
  api.on('play:error', d => { const detail = [d.message, d.diagnosis?.summary, ...(d.diagnosis?.causes || []), d.diagnosis?.graphics ? 'Adaptador gráfico detectado: ' + d.diagnosis.graphics : '', d.log ? 'Registro de esta sesión: ' + d.log : ''].filter(Boolean).join('\n'); S.play = { phase: 'error', step: -1, label: 'Minecraft no se pudo iniciar.', pct: 0, error: detail, log: d.log || null, diagnosis: d.diagnosis || null }; X.render(); toast(String(d.message || 'Minecraft no se pudo iniciar.').split('\n')[0], 'err', 8000); });
  api.on('play:closed', d => {
    const recovery = d.recoveryQueued ? d.diagnosis?.afterQuickPlay ? `\nLa próxima apertura segura irá al menú sin conectarse automáticamente a ${d.diagnosis.server || 'ese servidor'}.` : d.diagnosis?.resourceReload ? '\nRuby aislará packs y shaders en la próxima apertura para comparar; el registro no confirma que causaran el cierre.' : '\nRuby probará un inicio seguro; el registro no atribuye el cierre a los resource packs.' : '';
    const mismatch = d.diagnosis?.code === 'MOD_REGISTRY_MISMATCH';
    const diag = d.diagnosis?.summary ? '\n' + d.diagnosis.summary : '';
    const detail = d.crashed
      ? `Minecraft se cerro con error (codigo ${d.code}${d.diagnosis?.code ? ', ' + d.diagnosis.code : ''}).${diag}${recovery}\nRegistro de esta sesión: ${d.log || 'carpeta de registros'}`
      : mismatch ? [d.diagnosis.summary, ...(d.diagnosis.causes || []), d.log ? 'Registro de esta sesión: ' + d.log : ''].filter(Boolean).join('\n') : null;
    S.play = d.crashed || mismatch
      ? { phase: 'error', step: -1, label: mismatch ? 'El servidor rechazó el modpack de esta instancia.' : 'Minecraft se cerro inesperadamente.', pct: 0, error: detail, log: d.log || null, diagnosis: d.diagnosis || null }
      : { phase: 'idle', step: -1, label: '', pct: 0, error: null };
    X.render(); X.reloadProfiles();
    if (d.crashed) toast(detail, 'warn', 9000);
    else if (mismatch) toast('El modpack no coincide con el servidor. Revisa los pasos en Inicio.', 'warn', 10000);
    else toast('Minecraft se cerro');
  });

  /* ---------- INICIO ---------- */
  const profCard = p => `<div class="row" style="gap:12px;margin:0"><div class="col" style="gap:0;flex:1"><h4>${esc(p.name)}</h4><span class="tag">Minecraft ${esc(p.mc)} &middot; ${esc(p.loader)}${p.loaderVersion ? ' ' + esc(p.loaderVersion) : ''}</span></div>
    ${S.profiles.length > 1 ? `<select data-chg="homeProfile">${S.profiles.map(x => `<option value="${esc(x.id)}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}</div>
    <div class="tag" style="margin-top:10px">${p.mods} mods &middot; RAM ${mb(p.ram || S.settings.ramMb || 4096)} &middot; Último inicio: ${p.lastPlayed ? when(p.lastPlayed) : 'nunca'}</div>`;
  X.views.home = () => {
    const a = activeAcc(), p = curProfile(), k = a && S.skins[a.id], el = $('#home'), up = p && S.modUpdates[p.id];
    el.innerHTML = `${!a ? `<div class="banner"><div style="flex:1"><b>Elige tu tipo de cuenta</b><div class="tag">Crea o selecciona un jugador local para empezar.</div></div><button class="btn" data-act="goAccounts">Elegir cuenta</button></div>` : ''}
     ${S.play.phase === 'error' ? `<div class="banner err"><div style="flex:1"><b>${esc(S.play.label || 'No se pudo iniciar Minecraft')}</b><pre>${esc(S.play.error)}</pre></div>${S.play.diagnosis?.safeVanillaProbe&&p?.loader!=='vanilla'?`<button class="btn s" data-act="probeVanilla" ${S.vanillaProbeBusy?'disabled':''}>${S.vanillaProbeBusy?'Preparando…':`Probar ${esc(p.mc)} sin ${esc(p.loader)}`}</button>`:''}<button class="btn g s" data-act="goLogs">Ver registros</button><button class="btn g s" data-act="openGameLogs">Abrir carpeta</button></div>` : ''}
     <div class="hero"><div class="stage" id="skHome"></div><div class="col" style="gap:14px;min-width:0">
      <div><div class="tag">${a ? 'Jugador' : 'Sin sesión'}</div><h1>${a ? esc(a.name) : 'Bienvenido'}</h1>
       ${a ? `<span class="pill ${status(a)[0]}"><i class="dot"></i>${status(a)[1]}</span> <span class="pill">${a.skinModel === 'SLIM' ? 'Alex (brazos finos)' : 'Steve'}</span>` : ''}</div>
      <div class="card">${p ? profCard(p) : '<div class="tag">Todavía no tienes perfiles.</div><button class="btn" data-act="newProfile" style="margin-top:10px">Crear instancia</button>'}</div>
      <div><button class="btn xl" id="playbtn" data-act="play"></button><div class="steps" id="steps"></div><div class="bar"><div id="bar"></div></div><div class="tag" id="playlabel" style="margin-top:6px"></div></div>
      <div class="card"><h3 style="margin-top:0">Actualizaciones</h3><div class="row" style="margin:0"><span>Ruby Client <b>${esc(S.info.version || '')}</b></span><span class="tag">${esc(S.updateMsg)}</span><button class="btn g s" data-act="checkUpdate">Buscar actualizaciones</button></div>
       ${p && p.loader !== 'vanilla' ? `<div class="row" style="margin:10px 0 0"><span>Mods de la instancia: <b>${up ? (up.length ? up.length + ' actualización(es) disponible(s)' : 'todo al día') : 'sin comprobar'}</b></span><button class="btn g s" data-act="checkModsHome">Comprobar</button>${up && up.length ? '<button class="btn s" data-act="goModUpdates">Ver</button>' : ''}</div>` : ''}</div>
     </div></div>`;
    const st = $('#skHome'); if (k && k.png) Skin.showImage(st, k.png, k.model || a.skinModel, k.cape || null, {width:256,height:384,alt:'Skin de '+a.name}).catch(() => { st.innerHTML = '<div class="tag">Skin no disponible</div>'; });
    else st.innerHTML = `<div class="tag" style="text-align:center;padding:20px">${!a ? 'Conecta una cuenta para ver su skin' : a.type === 'offline' ? (a.hasSkin ? 'Preparando skin local…' : 'Sin skin oficial para cuenta local') : k?.error ? 'No se pudo cargar la skin; se actualizará cuando haya conexión' : k?.loading || !k ? 'Cargando skin...' : 'Esta cuenta no tiene una skin disponible'}</div>`;
    X.paintPlay();
  };
  const closeHomeProfilePicker = (restoreFocus = false) => {
    const trigger = $('#home-profile-trigger'), menu = $('#home-profile-options');
    if (!trigger || !menu || menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.closest('.home-hero')?.classList.remove('home-profile-open');
    if (restoreFocus) trigger.focus();
  };
  Object.assign(X.chg, { homeProfile: async el => {
    const id = String(el?.value || '');
    if (!id || !S.profiles.some(profile => profile.id === id) || S.homeProfileBusy) return;
    if (id === S.settings.activeProfile) return;
    S.homeProfileBusy = true;
    try {
      await call('settings:set', { activeProfile: id });
      await X.reloadSettings();
      X.render();
    } finally {
      S.homeProfileBusy = false;
    }
  } });
  Object.assign(X.acts, {
    toggleHomeProfile: button => {
      const menu = $('#home-profile-options');
      if (!menu || button.disabled || S.homeProfileBusy) return;
      const open = menu.hidden;
      menu.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      button.closest('.home-hero')?.classList.toggle('home-profile-open', open);
      if (open) menu.querySelector('[aria-selected="true"]')?.focus();
    },
    homeProfilePick: async button => {
      closeHomeProfilePicker();
      await X.chg.homeProfile({ value: button.dataset.id });
    },
    checkUpdate: async () => { S.updateMsg = 'Comprobando…'; S.updateAvail = false; X.render(); try { const r = await call('app:update'); S.updateMsg = r?.message || 'No se recibió respuesta del comprobador.'; S.updateAvail = r?.status === 'available'; } catch (e) { S.updateMsg = 'No se pudo comprobar: ' + msg(e); toast(S.updateMsg, 'err', 8000); } finally { X.render(); } },
    checkModsHome: async () => { const p = curProfile(); S.modUpdates[p.id] = await call('mods:check', { id: p.id }); X.render(); },
    goModUpdates: () => { S.modTab = 'mods'; S.modProfile = curProfile().id; X.go('modules'); }
  });

  /* ---------- CUENTAS PREMIUM Y OFFLINE ---------- */
  X.views.accounts = () => {
    const el = $('#accounts');
    S.selAcc = S.accounts.find(x => x.active)?.id || S.selAcc || S.accounts[0]?.id || '';
    const cards = S.accounts.map((account, index) => {
      const state = account.status === 'reauth' ? 'Sesión por renovar' : account.type === 'offline' ? 'Local · sin autenticación' : 'Microsoft · Minecraft Java';
      const skin = S.skins[account.id];
      return `<article class="account-card ${account.active ? 'is-active' : ''}" data-account-card>
        <div class="account-card-visual"><div class="account-card-preview" id="account-skin-preview-${index}">${skin?.loading ? '<span class="account-skin-loading">Cargando skin…</span>' : '<span class="account-skin-loading">Skin de Minecraft</span>'}</div><span class="account-card-state ${account.active ? 'is-active' : ''}"><i></i>${account.active ? 'En uso' : state}</span></div>
        <div class="account-card-copy"><h2>${esc(account.name)}</h2><span class="account-type">${account.type === 'offline' ? 'Offline · Local' : 'Microsoft · Java'}</span>
        <div class="account-card-actions"><button class="btn ${account.active ? 'g' : ''} s" data-act="useAcc" data-id="${esc(account.id)}" ${account.active || S.accountBusy || S.login ? 'disabled' : ''}>${account.active ? 'Cuenta activa' : S.accountBusy ? 'Sincronizando…' : 'Usar cuenta'}</button><button class="btn account-remove s" data-act="logoutAcc" data-id="${esc(account.id)}" title="Quitar cuenta" aria-label="Quitar cuenta ${esc(account.name)}" ${S.accountBusy || S.login ? 'disabled' : ''}>Quitar</button></div></div>
      </article>`;
    }).join('');
    el.innerHTML = `<header class="accounts-heading"><div><span class="eyebrow">TU IDENTIDAD</span><h1>Cuentas <span class="account-count">${S.accounts.length} guardada${S.accounts.length === 1 ? '' : 's'}</span></h1></div><button class="btn" data-act="loginPremium" ${S.login || S.accountBusy ? 'disabled' : ''}>${S.login ? 'Abriendo Microsoft…' : 'Iniciar sesión con Microsoft'}</button></header>
      <section class="account-create-bar"><label class="account-offline-field"><span>＋ Offline</span><input type="text" id="offline-name" maxlength="16" minlength="3" pattern="[A-Za-z0-9_]{3,16}" placeholder="Nombre offline…" autocomplete="off" spellcheck="false" ${S.accountBusy || S.login ? 'disabled' : ''}></label><button class="btn g" data-act="offlineAcc" ${S.accountBusy || S.login ? 'disabled' : ''}>${S.accountBusy ? 'Sincronizando…' : 'Agregar jugador'}</button><span class="account-create-hint">Las cuentas offline sirven para previsualizar skins locales; no sustituyen la licencia de Minecraft Java.</span></section>
      ${S.loginErr ? `<div class="banner err">${esc(S.loginErr)}</div>` : ''}<section class="account-grid account-gallery">${cards || '<div class="account-empty"><b>Aún no hay cuentas</b><span>Conecta Microsoft o agrega un jugador local para comenzar.</span></div>'}<button class="account-add-card" data-act="loginPremium" ${S.login || S.accountBusy ? 'disabled' : ''}><span>＋</span><b>Añadir cuenta</b><small>Conecta otra cuenta Microsoft</small></button></section>`;
    S.accounts.forEach((account, index) => {
      const stage = el.querySelector(`#account-skin-preview-${index}`), skin = S.skins[account.id];
      if (stage && skin?.png) Skin.showImage(stage, skin.png, skin.model || account.skinModel || 'CLASSIC', skin.cape || null, { width: 192, height: 230, alt: 'Skin de ' + account.name, className: 'account-skin-image' }).catch(() => {});
      else if (!skin || skin.url !== account.skinUrl) skinFor(account);
    });
  };
  Object.assign(X.acts,{
    selectAcc:b=>{S.selAcc=b.dataset.id;X.views.accounts();},
    loginPremium:async()=>{if(S.login || S.accountBusy)return;S.login=true;S.loginErr='';X.render();try{const a=await call('acc:login');await Promise.all([X.reloadAccounts(),X.reloadSettings()]);S.selAcc=a.id;toast('Cuenta Microsoft conectada: '+a.name);}catch(e){S.loginErr=msg(e);toast(msg(e),'err',9000);}finally{S.login=false;X.render();}},
    offlineAcc:()=>withAccountMutation(async()=>{const a=await call('acc:offline',{name:$('#offline-name')?.value});await Promise.all([X.reloadAccounts(),X.reloadSettings()]);S.selAcc=a.id;toast('Perfil local listo: '+a.name);}),
    useAcc:b=>withAccountMutation(async()=>{await call('acc:switch',{id:b.dataset.id});await Promise.all([X.reloadAccounts(),X.reloadSettings()]);toast('Cuenta activa cambiada');}),
    logoutAcc:b=>withAccountMutation(async()=>{if(!await askConfirm({message:'¿Quitar esta cuenta guardada?',title:'Quitar cuenta',confirmLabel:'Quitar'}))return;await call('acc:remove',{id:b.dataset.id});S.selAcc='';await Promise.all([X.reloadAccounts(),X.reloadSettings()]);toast('Cuenta quitada');})
  });

  /* ---------- INSTANCIAS ---------- */
  const profileMatchesFilter = p => {
    const filter = S.profLoaderFilter || 'all', loader = String(p.loader || 'vanilla').toLowerCase();
    if (filter === 'fabric') return loader === 'fabric';
    if (filter === 'vanilla') return loader === 'vanilla';
    if (filter === 'modded') return Number(p.mods || 0) > 0;
    return true;
  };
  const profList = () => {
    const q = (S.profQ || '').trim().toLowerCase();
    return S.profiles.filter(p => profileMatchesFilter(p) && (!q || [p.name, p.mc, p.loader].join(' ').toLowerCase().includes(q)));
  };
  Object.assign(X.inp, { profFilter: el => { S.profQ = el.value; const pos = el.selectionStart; X.views.profiles(); const n = $('#pf'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } } });
  X.views.profiles = () => {
    const sel = curProfile(), el = $('#profiles');
    const filtered = profList(), filter = S.profLoaderFilter || 'all';
    const filterDefs = [
      ['all', 'Todas', S.profiles.length, '▦'],
      ['fabric', 'Fabric', S.profiles.filter(p => String(p.loader || '').toLowerCase() === 'fabric').length, '⚒'],
      ['vanilla', 'Vanilla', S.profiles.filter(p => String(p.loader || '').toLowerCase() === 'vanilla').length, '⬡'],
      ['modded', 'Con mods', S.profiles.filter(p => Number(p.mods || 0) > 0).length, '✣']
    ];
    const cards = filtered.map((p, i) => {
      const id = esc(p.id), loader = String(p.loader || 'vanilla'), scenePosition = ['18% 50%', '50% 52%', '82% 48%'][i % 3];
      return `<article class="instance-card ${sel && sel.id === p.id ? 'selected' : ''}" style="--instance-i:${i};--scene-position:${scenePosition}">
        <div class="instance-cover"><div class="instance-cover-scene" aria-hidden="true"></div>
          <span class="instance-loader-badge">${esc(loader.toUpperCase())}</span>${sel && sel.id === p.id ? '<b class="instance-active-badge">Activa</b>' : ''}
        </div>
        <div class="instance-body"><div class="instance-title"><div><h2 title="${esc(p.name)}">${esc(p.name)}</h2><p>Minecraft ${esc(p.mc)} · ${esc(loader)}${p.loaderVersion ? ' ' + esc(p.loaderVersion) : ''}</p></div></div>
          <div class="instance-meta"><span><b>${Number(p.mods || 0)}</b> mods</span><span>RAM <b>${p.ram ? mb(p.ram) : S.settings.ramAuto ? 'auto' : 'global'}</b></span><span>Java <b>${p.java === 'auto' ? 'auto' : 'personalizada'}</b></span></div>
          <div class="instance-actions"><button class="btn primary" data-act="launchInstance" data-id="${id}">▶ Jugar</button><button class="btn g" data-act="manageInstanceMods" data-id="${id}">✣ Mods</button><button class="btn g" data-act="editProfile" data-id="${id}">⚙ Configurar</button>
            <details class="instance-more"><summary title="Más opciones" aria-label="Más opciones">···</summary><div class="instance-more-menu"><button data-act="dupProfile" data-id="${id}">Duplicar instancia</button><button data-act="openProfile" data-id="${id}">Abrir carpeta</button><button class="danger" data-act="delProfile" data-id="${id}">Eliminar instancia</button></div></details>
          </div>
        </div>
      </article>`;
    }).join('');
    el.innerHTML = `<div class="instance-heading"><div class="instance-heading-copy"><span class="eyebrow">RUBY CLIENT</span><h1>Instancias</h1><p>Gestiona tus instancias y comienza a jugar en segundos.</p></div><div class="instance-count"><b>${S.profiles.length}</b><span>${S.profiles.length === 1 ? 'instancia' : 'instancias'}</span></div></div>
      <div class="instance-toolbar"><button class="btn" data-act="newProfile">${ic('plus')} Nueva instancia</button><button class="btn g" data-act="importPack" ${S.packBusy ? 'disabled' : ''}>${S.packBusy ? 'Importando modpack…' : '⇩ Importar modpack'}</button><label class="instance-search">${ic('search')}<input type="search" id="pf" aria-label="Buscar instancias" placeholder="Buscar instancias…" value="${esc(S.profQ || '')}" data-inp="profFilter"></label></div>
      <div class="instance-filter-row"><div class="instance-filters" role="group" aria-label="Filtrar instancias">${filterDefs.map(([key, label, count, symbol]) => `<button class="instance-filter-chip ${filter === key ? 'on' : ''}" data-act="profileLoaderFilter" data-filter="${key}" aria-pressed="${filter === key}"><span aria-hidden="true">${symbol}</span>${label}<b>${count}</b></button>`).join('')}</div><span class="instance-visible-count">${filtered.length} ${filtered.length === 1 ? 'instancia' : 'instancias'}</span></div>
      ${S.packBusy ? `<div id="pack-import-status" class="tag">${esc(S.packProgress.label || 'Preparando importación…')}</div>` : ''}
      <div class="instance-grid">${cards || `<div class="instance-empty"><b>${S.profiles.length ? 'No hay instancias que coincidan' : 'Tu biblioteca está lista para empezar'}</b><span>${S.profiles.length ? 'Prueba otra búsqueda o filtro.' : 'Crea una instancia o importa un modpack para organizar tus partidas.'}</span>${S.profiles.length ? '' : '<button class="btn" data-act="newProfile">Crear instancia</button>'}</div>`}</div>`;
  };
  async function openEditor(mode, p) {
    await X.ensureVersiones(); X.ensureJava().catch(() => {});
    const rel = S.versions.find(v => v.type === 'release');
    S.editor = { mode, id: p && p.id, filter: 'release', busy: false, err: '', msg: '', draft: p ? { name: p.name, mc: p.mc, loader: p.loader, modpack: p.modpack === true, ram: p.ram, java: p.java, resW: p.resW, resH: p.resH, jvm: p.jvm || '', shareSaves: p.shareSaves !== false, optimizeChunks: p.optimizeChunks === true }
      : { name: 'Mi instancia', mc: rel ? rel.id : '', loader: 'vanilla', modpack: false, ram: 0, java: 'auto', resW: 0, resH: 0, jvm: '', shareSaves: true, optimizeChunks: false } };
    renderEditor();
  }
  function renderEditor() {
    const E = S.editor, m = $('#modal'); if (!E) { m.hidden = true; m.innerHTML = ''; return; } const d = E.draft, create = E.mode === 'create'; m.hidden = false;
    const vers = S.versions.filter(v => E.filter === 'old' ? v.type.startsWith('old') : v.type === E.filter), sys = (S.java && S.java.system) || [];
    const javaOpts = ['auto', '8', '16', '17', '21', '25'].map(v => `<option value="${v}" ${String(d.java) === v ? 'selected' : ''}>${v === 'auto' ? 'Autom&#225;tico (recomendado)' : 'Java ' + v + ' (Temurin)'}</option>`).join('') + sys.map(j => `<option value="${esc(j.path)}" ${d.java === j.path ? 'selected' : ''}>Sistema: Java ${j.major} &mdash; ${esc(j.path)}</option>`).join('') + (d.java && !['auto', '8', '16', '17', '21', '25'].includes(String(d.java)) && !sys.find(j => j.path === d.java) ? `<option value="${esc(d.java)}" selected>${esc(d.java)}</option>` : '');
    const enter = E.shown ? '' : ' enter'; E.shown = true;
    m.innerHTML = `<div class="dlg instance-editor${enter}" role="dialog" aria-modal="true" aria-label="${create ? 'Nueva instancia' : 'Configurar instancia'}">
      <header class="instance-editor-head"><div><span class="eyebrow">BIBLIOTECA DE JUEGO</span><h1>${create ? 'Nueva instancia' : 'Configurar instancia'}</h1><small>${create ? 'Define una versión y un cargador; puedes ajustar el resto después.' : 'Edita los ajustes de esta instancia.'}</small></div><button class="btn g s instance-editor-close" data-act="closeEditor" aria-label="Cerrar" ${E.busy ? 'disabled' : ''}>×</button></header>
      <div class="instance-editor-scroll"><div class="instance-editor-grid">
        <section class="instance-editor-section"><div class="instance-editor-section-title"><span class="instance-editor-section-symbol" aria-hidden="true">◇</span><span><b>Identidad</b><small>Nombre para reconocerla</small></span></div>
          <label class="lbl">Nombre</label><input type="text" class="instance-name-input" maxlength="40" data-bind="editor.draft.name" value="${esc(d.name)}">
        </section>
        <section class="instance-editor-section instance-editor-config"><div class="instance-editor-section-title"><span class="instance-editor-section-symbol" aria-hidden="true">⚙</span><span><b>${create ? 'Juego' : 'Versión de juego'}</b><small>${create ? 'Versión y cargador' : 'El cargador se cambia desde Módulos'}</small></span></div>
          ${create ? `<label class="lbl">Versión de Minecraft</label><div class="seg instance-version-filter">${[['release', 'Estables'], ['snapshot', 'Snapshots'], ['old', 'Antiguas']].map(([k, t]) => `<button class="${E.filter === k ? 'on' : ''}" data-act="verFilter" data-v="${k}">${t}</button>`).join('')}</div><div class="instance-version-selects"><label><span>Versión</span><select data-bind="editor.draft.mc">${vers.map(v => `<option ${v.id === d.mc ? 'selected' : ''}>${esc(v.id)}</option>`).join('')}</select></label><label><span>Cargador</span><select data-bind="editor.draft.loader" data-after="edRender">${['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'].map(l => `<option ${l === d.loader ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>${d.loader === 'fabric' ? '<p class="instance-setup-note">Fabric API se instalará automáticamente. Los demás mods quedan a tu elección.</p>' : ''}`
            : `<div class="instance-current-version"><span class="mods-file-icon"><i>${esc(d.loader.toUpperCase())}</i></span><div><b>Minecraft ${esc(d.mc)}</b><small>${esc(d.loader)} · El perfil y los mods se conservan</small></div></div>`}
          <label class="instance-share-worlds"><input type="checkbox" data-bind="editor.draft.shareSaves" data-after="edRender" ${d.shareSaves ? 'checked' : ''}><span><b>Compartir mundos de Minecraft ${esc(d.mc)}</b><small>${d.shareSaves ? `Vanilla, Fabric y otros cargadores de Minecraft ${esc(d.mc)} ven los mismos mundos; mods y ajustes siguen aislados.` : d.modpack ? 'Mundos separados para proteger este modpack y sus mods.' : 'Mundos independientes para esta instancia.'}</small></span></label>
          <label class="instance-share-worlds"><input type="checkbox" data-bind="editor.draft.optimizeChunks" data-after="edRender" ${d.optimizeChunks ? 'checked' : ''}><span><b>Reducir distancia para mejorar FPS</b><small>${d.optimizeChunks ? 'Renderizado 8 · simulación 6. Ruby guarda los valores anteriores y los restaura al desactivar.' : 'Desactivado por defecto. Minecraft conserva tus ajustes gráficos y de distancia.'}</small></span></label>
        </section>
      </div>
      <details class="instance-advanced" ${d.advancedOpen ? 'open' : ''}><summary><span><b>Opciones avanzadas</b><small>Memoria, Java, resolución y parámetros</small></span><i>Configurar</i></summary><div class="instance-advanced-content">
        <div class="instance-ram-control"><label class="lbl">Memoria RAM <b id="edram">${d.ram ? mb(d.ram) : S.settings.ramAuto ? 'automática (' + mb(S.settings.recRam) + ' base)' : 'global (' + mb(S.settings.ramMb) + ')'}</b></label><input type="range" min="0" max="${S.settings.maxRam}" step="512" value="${d.ram}" data-bind="editor.draft.ram" data-after="edRam"></div>
        <div class="instance-java-control"><label class="lbl">Java</label><div class="row" style="margin:0"><select data-bind="editor.draft.java">${javaOpts}</select><button class="btn g s" data-act="pickJavaProfile">Elegir archivo…</button></div></div>
        <div class="f2 instance-editor-extra"><div><label class="lbl">Resolución (0 = automática)</label><div class="row" style="margin:0"><input type="number" min="0" max="7680" aria-label="Ancho de resolución" data-bind="editor.draft.resW" value="${d.resW}"><span>×</span><input type="number" min="0" max="4320" aria-label="Alto de resolución" data-bind="editor.draft.resH" value="${d.resH}"></div></div><div><label class="lbl">Argumentos JVM extra</label><input type="text" placeholder="-Dejemplo=1" data-bind="editor.draft.jvm" value="${esc(d.jvm)}"></div></div>
      </div></details>${E.err ? `<div class="banner err instance-editor-error"><div>${esc(E.err)}</div></div>` : ''}<div class="tag instance-editor-message" id="edmsg">${esc(E.msg)}</div></div>
      <footer class="instance-editor-footer"><button class="btn g" data-act="closeEditor" ${E.busy ? 'disabled' : ''}>Cancelar</button><button class="btn" data-act="saveProfile" ${E.busy ? 'disabled' : ''}>${E.busy ? 'Trabajando…' : create ? 'Crear instancia' : 'Guardar cambios'}</button></footer>
    </div>`;
  }
  X.renderEditor = renderEditor;
  Object.assign(X.chg, { edRender: () => renderEditor(), edRam: el => { $('#edram').textContent = +el.value ? mb(+el.value) : S.settings.ramAuto ? 'automática (' + mb(S.settings.recRam) + ' base)' : 'global (' + mb(S.settings.ramMb) + ')'; } });
  Object.assign(X.acts, {
    newProfile: () => { X.go('profiles'); return openEditor('create'); },
    profileLoaderFilter: b => { S.profLoaderFilter = b.dataset.filter || 'all'; X.views.profiles(); },
    editProfile: b => openEditor('edit', S.profiles.find(p => p.id === b.dataset.id)),
    closeEditor: () => { S.editor = null; renderEditor(); },
    verFilter: b => { S.editor.filter = b.dataset.v; const v = S.versions.find(x => b.dataset.v === 'old' ? x.type.startsWith('old') : x.type === b.dataset.v); if (v) S.editor.draft.mc = v.id; renderEditor(); },
    launchInstance: async b => { await call('settings:set', { activeProfile: b.dataset.id }); await X.reloadSettings(); await X.reloadProfiles(); X.render(); await X.acts.play(); },
    manageInstanceMods: async b => { await call('settings:set', { activeProfile: b.dataset.id }); await X.reloadSettings(); S.modProfile = b.dataset.id; S.modTab = 'mods'; X.go('modules'); },
    pickJavaProfile: async () => { const f = await call('java:pick'); if (f) { S.editor.draft.java = f; S.editor.draft.advancedOpen = true; renderEditor(); } },
    saveProfile: async () => {
      const E = S.editor, d = E.draft; E.busy = true; E.err = ''; renderEditor();
      try {
        if (E.mode === 'create') {
          const p = await call('profile:create', { ...d }); await call('settings:set', { activeProfile: p.id });
          toast(p.loader === 'fabric' ? (p.fabricApi?.installed ? 'Instancia normal creada: ' + p.name + '. Fabric API quedó instalada; los demás mods los eliges desde Módulos.' : 'Instancia creada, pero Fabric API no se pudo descargar: ' + (p.fabricApi?.error || 'no hay una versión compatible').slice(0, 140)) : 'Instancia vacía creada: ' + p.name + '. Añade tus mods desde Módulos cuando quieras.', p.loader === 'fabric' && !p.fabricApi?.installed ? 'warn' : 'ok', 8000);
        }
        else { await call('profile:update', { id: E.id, patch: { name: d.name, ram: d.ram, java: d.java, resW: d.resW, resH: d.resH, jvm: d.jvm, shareSaves: d.shareSaves, optimizeChunks: d.optimizeChunks } }); toast('Instancia guardada'); }
        S.editor = null; renderEditor(); await X.reloadProfiles(); await X.reloadSettings(); X.render();
      } catch (e) { E.busy = false; E.err = msg(e); renderEditor(); }
    },
    useProfile: async b => { await call('settings:set', { activeProfile: b.dataset.id }); await X.reloadSettings(); X.render(); toast('Instancia seleccionada'); },
    dupProfile: async b => { await call('profile:dup', { id: b.dataset.id }); await X.reloadProfiles(); toast('Instancia duplicada'); X.render(); },
    openProfile: b => call('app:open', { what: 'profile', id: b.dataset.id }),
    delProfile: async b => {
      const p = S.profiles.find(x => x.id === b.dataset.id);
      if (!p || !await askConfirm({ message: `Se borrarán los archivos propios de «${p.name}» (mods, configuración, registros y datos de la instancia) para liberar espacio. ${p.shareSaves !== false ? 'Los mundos compartidos con Minecraft Launcher se conservan.' : 'También se borrarán los mundos guardados solo en esta instancia.'} Las bibliotecas compartidas que usan otras instancias se mantienen. Esta acción no se puede deshacer.`, title: 'Eliminar instancia', confirmLabel: 'Eliminar archivos', danger: true })) return;
      b.disabled = true; b.textContent = 'Eliminando…';
      try {
        const result = await call('profile:remove', { id: p.id });
        await X.reloadProfiles(); await X.reloadSettings();
        toast(result?.cleanupWarning || 'Instancia y archivos propios eliminados; se liberó el espacio que usaban.', result?.cleanupWarning ? 'warn' : 'ok', 8000); X.render();
      } catch (error) { toast(msg(error), 'err', 12000); b.disabled = false; b.textContent = 'Eliminar instancia'; }
    },
    importPack: async () => {
      if (S.packBusy) return;
      S.packBusy = true; S.packProgress = { label: 'Elige un archivo .mrpack de Modrinth...', pct: 0 }; X.render();
      try {
        const p = await call('pack:import');
        if (!p) return;
        await X.reloadProfiles(); await call('settings:set', { activeProfile: p.id }); await X.reloadSettings();
        const summary = p.importSummary, missing = summary?.missing || [];
        const names = missing.slice(0, 4).map(x => x.name).join(', ');
        let result = 'Modpack importado: ' + p.name;
        if (summary?.provider === 'modrinth') result = `Instancia creada: ${summary.installed} mods en ${summary.files} archivos${summary.optional ? `; ${summary.optional} opcionales omitidos` : ''}${summary.duplicates ? `; ${summary.duplicates} duplicados omitidos` : ''}.`;
        else if (summary) result = `Instancia creada: ${summary.installed} mods de Modrinth${summary.optional ? `; ${summary.optional} opcionales omitidos` : ''}${summary.duplicates ? `; ${summary.duplicates} duplicados omitidos` : ''}${missing.length ? `; ${missing.length} sin equivalente${names ? ` (${names}${missing.length > 4 ? '…' : ''})` : ''}` : ''}.`;
        if (p.modpack && p.shareSaves === false) result += ' Los mundos quedan aislados para este modpack; puedes cambiarlo en Configurar instancia.';
        toast(result, missing.length ? 'warn' : 'ok', missing.length ? 16000 : 5000);
      } catch (e) { toast(msg(e), 'err', 12000); }
      finally { S.packBusy = false; S.packProgress = { label: '', pct: 0 }; X.render(); }
    }
  });
})();
