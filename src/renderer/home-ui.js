/* Portada de Inicio: se actualiza de forma incremental sin reconstruir la vista al llegar el ping. */
(() => {
  const { S, call, views, acts } = X;
  const fallback = [
    { id: 'featured-hypixel', name: 'Hypixel', address: 'mc.hypixel.net', category: 'Minijuegos', description: 'Bed Wars, SkyBlock, SkyWars y más.', banner: 'hypixel' },
    { id: 'featured-sarexsafio-1', name: 'Sarexsafio 1', address: 'ads2.infection.fun', category: 'Comunidad', description: 'Servidor de Minecraft Sarexsafio 1.', banner: 'sarexsafio-1' },
    { id: 'featured-wynncraft', name: 'Wynncraft', address: 'play.wynncraft.com', category: 'RPG', description: 'Aventura MMORPG con clases, misiones y mazmorras.', banner: 'wynn' }
  ];
  const bannerFile = { hypixel: 'hypixel.png', 'sarexsafio-1': 'sarexsafio-1.png', wynn: 'wynn.jpg' };
  let pingRequest = null, promotionRequest = null;
  S.promotions = S.promotions || [];

  const serverTile = (s, i) => {
    const online = !!(s.status && s.status.online);
    const statusText = online && s.status.players
      ? Number(s.status.players.online || 0).toLocaleString('es') + ' jugadores'
      : online ? 'En línea' : s.status ? 'Sin conexión' : 'Sin comprobar';
    const banner = s.bannerData || '../../assets/server-banners/' + (bannerFile[s.banner] || bannerFile.wynn);
    return '<article class="home-server-card" style="--card-i:' + i + '">' +
      '<div class="home-server-cover" role="img" aria-label="Imagen de ' + esc(s.name) + '" style="background-image:linear-gradient(180deg,#08090c00 10%,#09090ce8 100%),url(&quot;' + esc(banner) + '&quot;)"></div>' +
      '<div class="home-server-body"><div class="home-server-title"><h3>' + esc(s.name) + '</h3>' +
        '<span class="home-server-status ' + (online ? 'is-online' : '') + '"><i></i>' + esc(statusText) + '</span></div>' +
        '<div class="home-server-actions"><button class="btn primary s" data-act="joinServer" data-id="' + esc(s.id) + '">▶ Entrar</button></div>' +
      '</div></article>';
  };
  const paintHomePromotions = () => {
    const host = $('#home-promotion-grid');
    if (!host) return;
    const campaigns = (Array.isArray(S.promotions) ? S.promotions : []).slice(0, 2);
    host.hidden = campaigns.length === 0;
    host.innerHTML = campaigns.map((campaign, index) => '<article class="home-sponsored-card" style="--card-i:' + index + '">' +
      (campaign.imageUrl ? '<img class="home-sponsored-art" src="' + esc(campaign.imageUrl) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">' : '<div class="home-sponsored-art home-sponsored-art-empty" aria-hidden="true">✦</div>') +
      '<div class="home-sponsored-copy"><span class="home-sponsored-label">ANUNCIO · PATROCINADO</span><b>' + esc(campaign.title) + '</b><p>' + esc(campaign.description) + '</p><small>Patrocinado por ' + esc(campaign.sponsor) + '</small></div>' +
      '<button class="btn g s home-sponsored-cta" data-act="openSponsoredAd" data-id="' + esc(campaign.id) + '">' + esc(campaign.cta || 'Ver promoción') + ' ↗</button></article>').join('');
  };
  const loadHomePromotions = () => {
    if (promotionRequest) return promotionRequest;
    promotionRequest = call('ads:list').then(rows => {
      S.promotions = Array.isArray(rows) ? rows : [];
      paintHomePromotions();
      return S.promotions;
    }).catch(() => { S.promotions = []; paintHomePromotions(); return []; }).finally(() => { promotionRequest = null; });
    return promotionRequest;
  };
  X.paintHomePromotions = paintHomePromotions;
  acts.openSponsoredAd = async button => {
    button.disabled = true;
    try { await call('ads:open', { id: button.dataset.id }); }
    catch (error) { toast(msg(error), 'warn', 7000); }
    finally { button.disabled = false; }
  };
  const paintFeatured = () => {
    const grid = $('#home-featured-grid');
    if (!grid) return;
    const currentById = new Map((S.servers || []).map(server => [String(server.id), server]));
    const servers = fallback.map(server => ({ ...(currentById.get(server.id) || {}), ...server, status: currentById.get(server.id)?.status || null }));
    grid.innerHTML = servers.map(serverTile).join('');
  };
  const loadFeatured = () => {
    const loaded = (S.servers || []).length || typeof X.loadServerList !== 'function' ? Promise.resolve() : Promise.resolve().then(() => X.loadServerList());
    loaded.catch(() => {}).then(() => {
      paintFeatured();
      const statusIsStale = (S.servers || []).some(server => !server.status || Date.now() - Number(server.status.checkedAt || 0) >= 30000);
      if ((!S.serverPinged || statusIsStale) && !pingRequest && typeof X.refreshServers === 'function') {
        S.serverPinged = true;
        pingRequest = X.refreshServers().then(rows => { S.servers = Array.isArray(rows) ? rows : S.servers; paintFeatured(); }).catch(() => {}).finally(() => { pingRequest = null; });
      }
    });
  };
  X.paintHomeFeatured = paintFeatured;

  views.home = () => {
    const account = X.activeAcc(), profile = X.curProfile(), errorText = String(S.play.error || '');
    const booted = S.booted === true;
    const canProbe = !!(profile && profile.loader !== 'vanilla' &&
      (S.play.diagnosis && S.play.diagnosis.safeVanillaProbe || /0xC0000005|3221225477/i.test(errorText)));
    const version = profile ? 'Minecraft ' + esc(profile.mc) : booted ? 'Elige una instancia' : 'Cargando tus instancias…';
    const loader = profile ? (profile.loader === 'vanilla' ? 'Vanilla' : esc(profile.loader)) : 'Instancia';
    const ram = profile ? mb(profile.ram || S.settings.ramMb || 4096) : mb(S.settings.ramMb || 4096);
    const errorSummary = S.play.diagnosis?.summary || errorText.split(/\r?\n/).map(line => line.trim()).find(Boolean) || 'Revisa el registro de esta sesión.';
    const home = $('#home');
    if (!home) return;
    home.innerHTML =
      (S.play.phase === 'error'
        ? '<div class="banner err home-play-error"><div class="home-play-error-copy"><b>' + esc(S.play.label || 'Minecraft no se pudo iniciar') + '</b><span>' + esc(errorSummary) + '</span></div><div class="home-play-error-actions">' +
          (canProbe ? '<button class="btn s" data-act="probeVanilla" ' + (S.vanillaProbeBusy ? 'disabled' : '') + '>' + (S.vanillaProbeBusy ? 'Preparando…' : 'Probar ' + esc(profile.mc) + ' sin ' + esc(profile.loader)) + '</button>' : '') +
          '<button class="btn g s" data-act="goLogs">Ver registros</button><button class="btn g s" data-act="openGameLogs">Abrir carpeta</button></div></div>'
        : '') +
      '<section class="home-hero" aria-label="Lanzar Minecraft"><div class="home-hero-main">' +
        '<div class="home-copy"><span class="eyebrow">TU PRÓXIMA AVENTURA</span><h1>' + (account ? 'Hola, <span class="home-greeting-name">' + esc(account.name) + '</span>' : 'Ruby Client') + '</h1><p class="home-game-version">' + version + (profile ? ' · ' + loader : '') + '</p>' +
          '<span class="home-instance-label">Instancia</span><div class="home-instance-row"><div class="home-profile-picker">' +
            '<button class="home-profile-trigger" id="home-profile-trigger" data-act="toggleHomeProfile" aria-haspopup="listbox" aria-expanded="false" aria-controls="home-profile-options" ' + (S.profiles.length ? '' : 'disabled') + '>' +
              '<span class="home-profile-current"><b>' + (profile ? esc(profile.name) : 'Sin instancia') + '</b><small>' + (profile ? esc(loader) : 'Crea o importa una instancia') + '</small></span><span class="home-loader-pill">' + loader + '</span><span class="home-profile-caret" aria-hidden="true">⌄</span>' +
            '</button><div class="home-profile-options" id="home-profile-options" role="listbox" aria-label="Instancias disponibles" hidden>' +
              (S.profiles.map(p => '<button role="option" aria-selected="' + (p.id === profile?.id ? 'true' : 'false') + '" class="home-profile-option ' + (p.id === profile?.id ? 'selected' : '') + '" data-act="homeProfilePick" data-id="' + esc(p.id) + '"><span><b>' + esc(p.name) + '</b><small>Minecraft ' + esc(p.mc) + ' · ' + esc(p.loader === 'vanilla' ? 'Vanilla' : p.loader) + '</small></span><i>' + (p.id === profile?.id ? '✓' : '') + '</i></button>').join('') || '<div class="home-profile-empty">No hay instancias todavía.</div>') +
            '</div></div></div>' +
          '<div class="home-start-progress"><div class="play-progress"><div id="bar"></div></div><div class="steps" id="steps"></div><span id="playlabel" class="tag"><i class="home-ready-dot"></i>' + esc(S.play.label || (booted ? 'Listo para jugar.' : 'Preparando Ruby Client…')) + '</span></div>' +
        '</div>' +
        '<div class="home-launch-panel"><button class="home-account-pill btn g" data-act="nav" data-v="accounts" aria-label="Cambiar cuenta">' +
            (account ? X.avatar(account, 'home-account-avatar') + '<span><b>' + esc(account.name) + '</b><small>' + (account.type === 'offline' ? 'Offline · Local' : 'Premium') + '</small></span>' : '<span class="home-account-empty">＋</span><span><b>' + (booted ? 'Elegir jugador' : 'Cargando cuenta…') + '</b><small>' + (booted ? 'Conecta una cuenta' : 'Preparando Ruby Client') + '</small></span>') +
        '</button><div class="home-launch-actions"><div class="home-play-split"><button class="btn xl" id="playbtn" data-act="play" ' + (booted ? '' : 'disabled') + '>' + (booted ? 'JUGAR' : 'CARGANDO…') + '</button><button class="btn xl home-play-menu" data-act="nav" data-v="profiles" aria-label="Opciones de inicio" title="Perfiles">⌄</button></div>' +
          '<div class="home-quick-actions"><button class="btn g home-profile-action" data-act="nav" data-v="profiles">Perfiles</button><button class="btn g home-icon-action" data-act="newProfile" aria-label="Crear instancia" title="Crear instancia">＋</button><button class="btn g home-icon-action" data-act="clientSettings" aria-label="Ajustes" title="Ajustes">' + ic('settings', 18) + '</button></div>' +
        '</div><div class="home-launch-caption"><button class="home-mods-link" data-act="nav" data-v="modules" aria-label="Gestionar mods">' + Number(profile?.mods || 0) + ' mods</button><span aria-hidden="true">·</span><span>' + ram + ' RAM</span></div></div>' +
      '</div></section>' +
      '<div class="server-home-heading"><div><h2>Servidores destacados</h2></div><button class="btn g s" data-act="nav" data-v="servers">Ver todos →</button></div>' +
      '<div class="home-server-grid" id="home-featured-grid"></div><div class="home-promotion-grid" id="home-promotion-grid" aria-label="Anuncios patrocinados" hidden></div>' ;
    X.paintPlay();
    paintFeatured();
    loadFeatured();
    loadHomePromotions();
  };
  const closeHomeProfilePicker = (restoreFocus = false) => {
    const trigger = $('#home-profile-trigger'), menu = $('#home-profile-options');
    if (!trigger || !menu || menu.hidden) return;
    menu.hidden = true; trigger.setAttribute('aria-expanded', 'false');
    trigger.closest('.home-hero')?.classList.remove('home-profile-open');
    if (restoreFocus) trigger.focus();
  };
  if (!S.homeProfilePickerBound) {
    S.homeProfilePickerBound = true;
    document.addEventListener('click', event => { if (!event.target.closest('.home-profile-picker')) closeHomeProfilePicker(); });
    document.addEventListener('keydown', event => {
      const picker = event.target.closest('.home-profile-picker');
      if (!picker) return;
      const menu = picker.querySelector('.home-profile-options');
      if (event.key === 'Escape' && menu && !menu.hidden) { event.preventDefault(); closeHomeProfilePicker(true); return; }
      if (!menu || menu.hidden || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const items = [...menu.querySelectorAll('[role="option"]')]; if (!items.length) return;
      event.preventDefault();
      const current = items.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : event.key === 'ArrowDown' ? (current + 1) % items.length : (current <= 0 ? items.length - 1 : current - 1);
      items[next].focus();
    });
  }
})();
/* Conserva las acciones de mantenimiento accesibles debajo del contenido destacado. */
(() => {
  const previousHome = X.views.home;
  X.views.home = () => {
    const result = previousHome();
    const grid = $('#home-featured-grid');
    if (!grid || $('#home-maintenance')) return result;
    const S = X.S, profile = X.curProfile(), updates = profile && S.modUpdates[profile.id];
    const version = esc(S.info.version || '');
    grid.insertAdjacentHTML('afterend',
      '<section class="home-maintenance" id="home-maintenance"><div><span class="eyebrow">ACTUALIZACIONES</span><b>Ruby Client ' + version + '</b><span class="home-maintenance-note">' + esc(S.updateMsg || 'Launcher y contenido de la instancia') + '</span></div>' +
      '<button class="btn g s" data-act="checkUpdate">Buscar actualizaciones</button>' +
      (profile && profile.loader !== 'vanilla'
        ? '<div class="home-maintenance-mods"><span>Mods: <b>' + (updates ? (updates.length ? updates.length + ' actualización(es)' : 'al día') : 'sin comprobar') + '</b></span><button class="btn g s" data-act="checkModsHome">Comprobar</button>' +
          (updates && updates.length ? '<button class="btn g s" data-act="goModUpdates">Ver cambios</button>' : '') + '</div>'
        : '') + '</section>');
    return result;
  };
})();
