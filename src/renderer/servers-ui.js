(() => {
  const { S, call, views, acts } = X;
  S.servers = []; S.serverQuery = '';
  const bannerFiles = { hypixel: 'hypixel.png', 'sarexsafio-1': 'sarexsafio-1.png', wynn: 'wynn.jpg' };
  const banner = s => s.bannerData || (s.banner && s.banner !== 'custom' ? `../../assets/server-banners/${bannerFiles[s.banner] || `${s.banner}.svg`}` : '../../assets/server-banners/wynn.jpg');
  const playerCount = s => !s.status ? 'Sin comprobar' : s.status.online ? `${Number(s.status.players?.online || 0).toLocaleString('es')} jugadores` : 'Sin conexión';
  const card = (s, i) => `<article class="server-card" style="--card-i:${i}"><div class="server-art" role="img" aria-label="Imagen de ${esc(s.name)}" style="background-image:linear-gradient(0deg,#09080bd9 0%,transparent 58%),url('${esc(banner(s))}')">${s.id.startsWith('custom_') ? `<span class="server-card-manage"><button class="btn g s" data-act="serverBanner" data-id="${esc(s.id)}" title="Cambiar imagen" aria-label="Cambiar imagen">▧</button><button class="btn g s" data-act="removeServer" data-id="${esc(s.id)}" title="Quitar servidor" aria-label="Quitar servidor">×</button></span>` : ''}</div><div class="server-info"><div class="server-title"><div><h3>${esc(s.name)}</h3><span class="server-state ${s.status?.online ? 'online' : s.status ? 'offline' : 'muted'}"><i></i>${esc(playerCount(s))}</span></div><button class="btn server-enter" data-act="joinServer" data-id="${esc(s.id)}">▶ <span>Entrar</span></button></div></div></article>`;
  const draw = () => { const el = $('#servers'); if (!el) return; const q = S.serverQuery.toLowerCase(); const list = S.servers.filter(s => `${s.name} ${s.address} ${s.category}`.toLowerCase().includes(q)); el.innerHTML = `<div class="page-heading row"><div><span class="eyebrow">MULTIJUGADOR JAVA</span><h1>Servidores</h1></div><div class="grow"></div><button class="btn g" data-act="refreshServers">⟳ Actualizar</button><button class="btn" data-act="newServer">＋ Agregar servidor</button></div><div class="server-toolbar"><label class="server-search">${ic('search')}<input id="server-query" type="search" placeholder="Buscar servidor…" value="${esc(S.serverQuery)}"></label></div><div class="server-grid">${list.map(card).join('') || '<div class="empty-state">No hay servidores con ese nombre.</div>'}</div>`; };
  let sharedServerList = null, sharedServerRefresh = null;
  const loadServerList = () => { if (!sharedServerList) sharedServerList = call('server:list').then(rows => (S.servers = rows)).finally(() => { sharedServerList = null; }); return sharedServerList; };
  const refresh = () => { if (!sharedServerRefresh) sharedServerRefresh = call('server:refresh').then(rows => { S.servers = rows; if (S.view === 'servers') draw(); if (X.paintHomeFeatured) X.paintHomeFeatured(); return rows; }).finally(() => { sharedServerRefresh = null; }); return sharedServerRefresh; };
  X.loadServerList = loadServerList; X.refreshServers = refresh;
  views.servers = async () => { if (!S.servers.length) { try { await loadServerList(); } catch (e) { toast(msg(e), 'err'); } } draw(); if (!S.serverPinged) { S.serverPinged = true; refresh().catch(e => toast('No se pudieron consultar los servidores: '+msg(e),'warn')); } };
  acts.refreshServers = async b => { b.disabled = true; b.textContent = 'Comprobando…'; try { await refresh(); } finally { b.disabled = false; } };
  acts.pingServer = async b => { b.disabled = true; try { const st = await call('server:ping', { id: b.dataset.id }); const s = S.servers.find(x => x.id === b.dataset.id); if (s) s.status = st; draw(); } finally { b.disabled = false; } };
  acts.joinServer = b => { const s = S.servers.find(x => x.id === b.dataset.id); if (!s) return; if (S.active && S.accounts.find(x => x.id === S.active)?.type === 'offline') toast('Este servidor puede exigir una cuenta Microsoft con licencia Java.', 'warn', 7000); X.acts.play(s.id); };
  acts.newServer = async () => { const name = await askText({title:'Agregar servidor',label:'Nombre del servidor',placeholder:'Mi servidor',submitLabel:'Continuar',maxLength:48}); if (!name) return; const address = await askText({title:'Dirección del servidor',label:'Dirección Java',placeholder:'play.ejemplo.net:25565',submitLabel:'Agregar',maxLength:255}); if (!address) return; try { const s = await call('server:add', { name, address }); S.servers.push(s); draw(); toast('Servidor agregado'); } catch (e) { toast(msg(e),'err',8000); } };
  acts.removeServer = async b => { const s = S.servers.find(x => x.id === b.dataset.id); if (s && await askConfirm({message:`¿Quitar ${s.name} de la lista?`,title:'Quitar servidor',confirmLabel:'Quitar'})) { await call('server:remove', { id: s.id }); S.servers = S.servers.filter(x => x.id !== s.id); draw(); } };
  acts.serverBanner = async b => { const result = await call('server:banner:pick', { id: b.dataset.id }); if (result) { const i = S.servers.findIndex(x => x.id === result.id); if (i >= 0) S.servers[i] = result; draw(); } };
  document.addEventListener('input', e => { if (e.target.id === 'server-query') { S.serverQuery = e.target.value; draw(); const n = $('#server-query'); n?.focus(); n?.setSelectionRange(n.value.length,n.value.length); } });

  // Catálogo de mods en filas horizontales, con filtros visibles de versiones y cargadores.
  const types = [['mod','Mods'],['modpack','Modpacks'],['resourcepack','Recursos'],['shader','Shaders']];
  S.exLoader = S.exLoader || 'all'; S.exType = S.exType || 'mod'; S.exHits = S.exHits || []; S.exQ = S.exQ || ''; S.exMc = S.exMc || ''; S.exCat = S.exCat || ''; S.exSort = S.exSort || 'relevance'; S.exInstall = S.exInstall || null; S.exInstalled = S.exInstalled || new Set();
  let seq = 0;
  const modSearch = async (more = false) => { if(S.contentPickerOpen&&X.exploreSearch)return X.exploreSearch(more); const n = ++seq, t=S.exType, p=S.profiles.find(x=>x.id===S.exProfile)||X.curProfile(); S.exLoading=true; if(!more)S.exHits=[]; paintMods(); try { const loader=t==='modpack'?S.exLoader:t==='mod'?(S.exLoader!=='all'?S.exLoader:(p&&p.loader!=='vanilla'?p.loader:undefined)):undefined; const r=await call('mr:search',{q:S.exQ,type:t,mc:S.exMc||(t==='modpack'||!p?'':p.mc),loader,category:S.exCat,sort:S.exSort,offset:more?S.exHits.length:0}); if(n!==seq)return; S.exHits=more?S.exHits.concat(r.hits):r.hits;S.exTotal=r.total; } catch(e){if(n===seq){S.exHits=[];toast('No se pudo buscar en Modrinth: '+msg(e),'err');}} finally {if(n===seq){S.exLoading=false;paintMods();}} };
  const paintMods = () => {
    const el = S.contentPickerOpen ? $('#content-picker #exres') : $('#exres'); if (!el) return;
    const count = Number(S.exTotal || S.exHits.length).toLocaleString('es');
    const loading = S.exLoading && !S.exHits.length;
    const hasTarget = S.exType !== 'mod' || S.profiles.some(profile => profile.id === S.exProfile);
    const catalogReady = S.exType !== 'mod' || (!!S.exProfile && S.modCatalogReady?.has(S.exProfile)), catalogLoading = S.modCatalogLoading?.has(S.exProfile), catalogError = S.modCatalogErrors?.[S.exProfile];
    const cards = S.exHits.map((h, i) => { const key=`${S.exType}:${S.exProfile}:${h.id}`, installed=S.exInstalled.has(key) || !!S.modCatalogIds?.[S.exProfile]?.modrinth?.has(String(h.id)), installing=S.exInstall?.key===key; const label=installed?'Instalado ✓':installing?'Instalando…':!hasTarget?'Elige instancia':catalogError?'Reintentar':!catalogReady?(catalogLoading?'Revisando…':'Preparando…'):'Instalar'; const action=catalogError?'exRetryCatalog':'exInstall'; return `<article class="catalog-row" role="listitem" style="--row-i:${i % 8}">
      <img class="catalog-icon" src="${esc(h.icon || '')}" alt="" loading="lazy" decoding="async" onerror="this.style.visibility='hidden'">
      <div class="catalog-main"><div class="catalog-heading"><h3>${esc(h.title)}</h3><span class="catalog-count">↓ ${Number(h.dl || 0).toLocaleString('es')}</span></div>
      <span class="catalog-author">${esc(h.author || 'Autor desconocido')}</span><p>${esc(h.desc || 'Sin descripción disponible.')}</p>
      <div class="catalog-tags">${(h.cats || []).slice(0, 3).map(c => `<span>${esc(c)}</span>`).join('')}<span>${esc(S.exMc || X.curProfile()?.mc || 'Todas las versiones')}</span>${S.exLoader !== 'all' ? `<span>${esc(S.exLoader)}</span>` : ''}</div></div>
      <button class="btn catalog-install" data-act="${action}" data-i="${i}" aria-label="${label} ${esc(h.title)}" ${installed||installing||!hasTarget||(!catalogReady&&!catalogError)?'disabled':''} ${catalogError?'title="No se pudo verificar la instancia; pulsa para reintentar"':!catalogReady?'title="Ruby está comprobando los mods de esta instancia"':''}>${label}</button></article>`; }).join('');
    el.setAttribute('aria-busy', String(loading));
    el.innerHTML = `<div class="catalog-results-summary" aria-live="polite"><b>${loading ? 'Buscando contenido…' : S.exHits.length ? `${count} resultados` : ''}</b>${S.exHits.length ? `<span>${esc(S.exMc || X.curProfile()?.mc || 'Todas las versiones')} · ${esc(S.exLoader === 'all' ? 'Todos los cargadores' : S.exLoader)}</span>` : ''}</div>` +
      (loading ? '<div class="catalog-list" aria-hidden="true"><div class="skel"></div><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>' : cards ? `<div class="catalog-list" role="list">${cards}</div>${S.exHits.length < Number(S.exTotal || 0) ? '<div class="catalog-more"><button class="btn g" data-act="exMore">Cargar más resultados</button></div>' : ''}` : '<div class="empty-state"><b>No encontramos resultados</b><span>Prueba otra palabra o amplía los filtros.</span><button class="btn g s" data-act="exLoaderPick" data-l="all">Mostrar todos los cargadores</button></div>');
  };
  X.paintModsCatalog = paintMods;
  views.explore = async () => {
    await X.ensureVersions();
    const t = S.exType, p = X.curProfile();
    if (p && !S.exProfile && S.exLoader === 'all') S.exProfile = p.id;
    let cats = S.cats?.[t];
    if (!cats) { try { cats = await call('mr:cats', { type: t }); S.cats = S.cats || {}; S.cats[t] = cats; } catch { cats = []; } }
    const releases = S.versions.filter(v => v.type === 'release').slice(0, 70);
    const loaderOptions = ['all', 'fabric', 'forge', 'neoforge', 'quilt'];
    const sortOptions = [['relevance', 'Relevancia'], ['downloads', 'Más descargados'], ['follows', 'Más seguidos'], ['newest', 'Más nuevos'], ['updated', 'Actualizados']];
    $('#explore').innerHTML = `<div class="catalog-head"><div><span class="eyebrow">DESCUBRE CONTENIDO</span><h1>Mods y contenido</h1><p>Encuentra e instala contenido para tus instancias.</p></div>
      <div class="catalog-types" role="group" aria-label="Tipo de contenido">${types.map(([k, label]) => `<button class="${t === k ? 'on' : ''}" aria-pressed="${t === k}" data-act="exType" data-t="${k}">${label}</button>`).join('')}</div></div>
      <div class="catalog-toolbar"><label class="catalog-search">${ic('search')}<input id="exq" type="search" data-inp="exQ" aria-label="Buscar contenido" placeholder="Busca por nombre, función o autor…" value="${esc(S.exQ)}"></label>
      <label class="catalog-sort"><span>Ordenar</span><select data-chg="exSort" aria-label="Ordenar resultados">${sortOptions.map(([v, n]) => `<option value="${v}" ${S.exSort === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
      <div class="catalog-layout"><aside class="catalog-filters" aria-label="Filtros de búsqueda"><h3>Filtrar contenido</h3>
        <label>Versión de Minecraft<select data-chg="exMc" aria-label="Filtrar por versión de Minecraft"><option value="">${p ? 'Perfil actual · ' + esc(p.mc) : 'Todas las versiones'}</option>${releases.map(v => `<option value="${esc(v.id)}" ${S.exMc === v.id ? 'selected' : ''}>${esc(v.id)}</option>`).join('')}</select></label>
        ${t === 'mod' || t === 'modpack' ? `<div><b>Cargador</b><div class="loader-chips" role="group" aria-label="Filtrar por cargador">${loaderOptions.map(v => `<button class="${S.exLoader === v ? 'on' : ''}" aria-pressed="${S.exLoader === v}" data-act="exLoaderPick" data-l="${v}">${v === 'all' ? (t === 'mod' ? 'Instancia' : 'Todos') : v === 'neoforge' ? 'NeoForge' : v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div></div>` : ''}
        <label>Categoría<select data-chg="exCat" aria-label="Filtrar por categoría"><option value="">Todas</option>${(cats || []).map(c => `<option value="${esc(c)}" ${S.exCat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        ${t !== 'modpack' ? `<label>Instalar en<select data-chg="exProfile" aria-label="Elegir instancia para instalar">${S.profiles.map(x => `<option value="${esc(x.id)}" ${p?.id === x.id ? 'selected' : ''}>${esc(x.name)} · ${esc(x.loader)}</option>`).join('') || '<option value="">Crea una instancia primero</option>'}</select></label>` : ''}
      </aside><div class="catalog-results"><div id="exres" aria-live="polite"></div></div></div>`;
    paintMods(); modSearch();
  };
  acts.exType = b => { S.exType=b.dataset.t; S.exCat=''; S.exMc=''; views.explore(); };
  acts.exLoaderPick = b => { S.exLoader=b.dataset.l; views.explore(); };
  acts.exMore = () => S.contentPickerOpen&&X.exploreSearch ? X.exploreSearch(true) : modSearch(true);
  acts.exInstall = async b => {
    if (S.contentPickerOpen && X.installExploreResult) return X.installExploreResult(b);
    const h = S.exHits[+b.dataset.i], type = S.exType, profile = S.exProfile;
    if (!h || S.exInstall) return;
    if (type !== 'modpack' && !profile) { toast('Crea una instancia para instalar contenido', 'warn'); X.go('profiles'); return; }
    if (type === 'mod' && !S.modCatalogReady?.has(profile)) { toast('Espera a que Ruby compruebe los mods instalados antes de continuar.', 'warn'); return; }
    const key = `${type}:${profile}:${h.id}`;
    if (type === 'mod' && S.modCatalogIds?.[profile]?.modrinth?.has(String(h.id))) { S.exInstalled.add(key); paintMods(); toast('Este mod ya está instalado en la instancia.', 'warn'); return; }
    if (S.exInstalled.has(key)) return;
    S.exInstall = { key, type, profile, title: h.title, pct: 0, label: 'Preparando descarga…' }; b.disabled = true; b.textContent = 'Instalando…';
    const box = $('#exres'); if (box) box.insertAdjacentHTML('afterbegin', '<div class="card catalog-install-progress" id="catalog-install-progress"><b></b><span></span><div class="version-progress-track"><i style="width:8%"></i></div></div>');
    try {
      if (type === 'modpack') { const p = await call('mr:pack', { id: h.id, title: h.title }); toast('Modpack instalado: ' + p.name); }
      else { const n = await call('mr:install', { profile, id: h.id, type, catalog: type === 'mod' ? { provider: 'modrinth', id: h.id, title: h.title, icon: h.icon } : undefined }); toast(type === 'resourcepack' ? 'Paquete de recursos instalado y activado' : type === 'shader' ? 'Shader instalado' : h.title + ': ' + n + ' archivo(s) instalado(s)'); }
      S.exInstalled.add(key); await X.reloadProfiles();
    } catch (e) { toast(msg(e), 'err', 9000); }
    finally { S.exInstall = null; $('#catalog-install-progress')?.remove(); if (S.view === 'explore') views.explore(); }
  };
  Object.assign(X.inp,{exQ:debounce(el=>{S.exQ=el.value;S.contentPickerOpen&&X.exploreSearch?X.exploreSearch(false):modSearch();},350)});
  Object.assign(X.chg,{exMc:el=>{S.exMc=el.value;S.contentPickerOpen&&X.exploreSearch?X.exploreSearch(false):views.explore();},exCat:el=>{S.exCat=el.value;S.contentPickerOpen&&X.exploreSearch?X.exploreSearch(false):modSearch();},exSort:el=>{S.exSort=el.value;S.contentPickerOpen&&X.exploreSearch?X.exploreSearch(false):modSearch();},exProfile:el=>{S.exProfile=el.value;if(S.exType==='mod')X.loadModCatalog?.(S.exProfile).catch(()=>{});if(S.contentPickerOpen){const p=S.profiles.find(x=>x.id===el.value);if(!p||p.loader==='vanilla'){toast('Elige una instancia con Fabric, Quilt, Forge o NeoForge.','warn');return;}S.modProfile=p.id;S.exMc=p.mc;S.exLoader=p.loader;const meta=$('#content-picker-profile-meta');if(meta)meta.textContent=`${p.name} · Minecraft ${p.mc} · ${p.loader}`;const footer=$('#content-picker .mods-picker-footer>span');if(footer)footer.innerHTML=`<i></i>Instalaciones aisladas en «${esc(p.name)}»`;const compat=$('#content-picker .mods-picker-compat');if(compat)compat.textContent=`Compatible con Minecraft ${p.mc} · ${p.loader}`;X.exploreSearch?.(false);}else views.explore();}});
  const baseExplore = views.explore;
  views.explore = async () => { const compatible=S.profiles.filter(x=>S.exType!=='mod'||((S.exLoader==='all'||x.loader===S.exLoader)&&(!S.exMc||x.mc===S.exMc))); if(!compatible.some(x=>x.id===S.exProfile))S.exProfile=(compatible[0]||{}).id||''; if(S.exType==='mod'&&S.exProfile)X.loadModCatalog?.(S.exProfile).catch(()=>{}); await baseExplore(); if(S.exType!=='modpack'){const sel=$('#explore [data-chg="exProfile"]');if(sel){sel.innerHTML=compatible.map(x=>'<option value="'+esc(x.id)+'" '+(x.id===S.exProfile?'selected':'')+'>'+esc(x.name)+' · '+esc(x.loader)+'</option>').join('')||'<option value="">Sin perfil compatible</option>';if(!compatible.length)sel.insertAdjacentHTML('afterend','<button class="btn g s" data-act="exNewProfile">Crear perfil '+esc(S.exLoader==='all'?'Fabric':S.exLoader)+' para '+esc(S.exMc||X.curProfile()?.mc||'Minecraft')+'</button>');}} };

  // El destino sale de los filtros y queda visible; para Mods solo se ofrecen perfiles con loader.
  const baseDiscoveryView = views.explore;
  views.explore = async () => {
    if (S.contentPickerOpen) return baseDiscoveryView();
    const type = S.exType;
    const candidates = S.profiles.filter(profile =>
      type !== 'mod' || (profile.loader && profile.loader !== 'vanilla'
        && (S.exLoader === 'all' || profile.loader === S.exLoader)
        && (!S.exMc || profile.mc === S.exMc)));
    const chosen = candidates.find(profile => profile.id === S.exProfile)
      || candidates.find(profile => profile.id === S.settings?.activeProfile)
      || candidates[0] || null;
    S.exProfile = chosen?.id || '';
    if (type === 'mod' && chosen) X.loadModCatalog?.(chosen.id).catch(() => {});
    await baseDiscoveryView();
    S.exProfile = chosen?.id || '';
    if (S.contentPickerOpen || S.view !== 'explore') return;
    const root = $('#explore');
    if (!root) return;
    const oldSelect = root.querySelector('select[data-chg="exProfile"]');
    const oldLabel = oldSelect?.closest('label');
    const target = document.createElement('section');
    target.className = 'discover-target';
    target.setAttribute('aria-label', 'Destino de instalación');
    if (type === 'modpack') {
      target.innerHTML = '<span class="discover-target-icon">✦</span><div class="discover-target-copy"><small>DESTINO</small><b>Se creará una instancia independiente</b><span>El modpack y sus dependencias quedarán juntos en su propio perfil.</span></div>';
    } else if (chosen) {
      target.innerHTML = '<span class="discover-target-icon">◇</span><div class="discover-target-copy"><small>PASO 1 · INSTALAR EN</small><b></b><span></span></div>';
      target.querySelector('b').textContent = chosen.name;
      target.querySelector('.discover-target-copy span').textContent = 'Minecraft ' + chosen.mc + ' · ' + chosen.loader + (chosen.mods ? ' · ' + chosen.mods + ' mods' : '');
      if (oldSelect) {
        oldSelect.innerHTML = candidates.map(profile => '<option value="' + esc(profile.id) + '">' + esc(profile.name) + ' · ' + esc(profile.mc) + ' · ' + esc(profile.loader) + '</option>').join('');
        oldSelect.value = chosen.id;
        oldSelect.setAttribute('aria-label', 'Elegir instancia destino');
        target.appendChild(oldSelect);
      }
    } else {
      const loader = S.exLoader === 'all' ? 'fabric' : S.exLoader;
      const loaderName = loader === 'neoforge' ? 'NeoForge' : loader[0].toUpperCase() + loader.slice(1);
      const mc = S.exMc || X.curProfile()?.mc || '';
      target.innerHTML = '<span class="discover-target-icon">＋</span><div class="discover-target-copy"><small>PASO 1 · DESTINO</small><b></b><span></span></div><button class="btn primary s" data-act="exNewProfile"></button>';
      target.querySelector('b').textContent = 'No hay instancias ' + loaderName + (mc ? ' para Minecraft ' + mc : '');
      target.querySelector('.discover-target-copy span').textContent = 'Los resultados y dependencias se ajustarán a ' + loaderName + (mc ? ' ' + mc : '') + '. Ruby conservará aislados los mods de las demás instancias.';
      target.querySelector('[data-act="exNewProfile"]').textContent = 'Crear instancia ' + loaderName;
    }
    oldLabel?.remove();
    if (!chosen) root.querySelector('.catalog-filters [data-act="exNewProfile"]')?.remove();
    root.querySelector('.catalog-head')?.after(target);
    if (type === 'mod') {
      const quick = document.createElement('div');
      quick.className = 'discover-quick-search';
      quick.innerHTML = '<span>Empieza por:</span><button data-act="exQuickSearch" data-q="Sodium">Rendimiento</button><button data-act="exQuickSearch" data-q="Iris">Shaders</button><button data-act="exQuickSearch" data-q="map">Minimapa</button>';
      root.querySelector('.catalog-toolbar')?.after(quick);
    }
  };
  acts.exQuickSearch = button => {
    S.exQ = button.dataset.q || '';
    const input = $('#explore #exq');
    if (input) input.value = S.exQ;
    modSearch();
  };
  acts.exRetryCatalog = async () => {
    if (!S.exProfile || !X.loadModCatalog) return;
    try { await X.loadModCatalog(S.exProfile, true); toast('Mods comprobados.'); }
    catch (error) { toast(msg(error), 'err', 8000); }
    paintMods();
  };
  const baseExploreProfileChange = X.chg.exProfile;
  X.chg.exProfile = element => {
    if (S.contentPickerOpen) return baseExploreProfileChange?.(element);
    S.exProfile = element.value; S.exMc = '';
    const profile = S.profiles.find(row => row.id === element.value);
    if (profile && S.exType === 'mod') S.exLoader = profile.loader;
    if (profile && S.exType === 'mod') X.loadModCatalog?.(profile.id).catch(() => {});
    views.explore();
  };  if(window.api?.on&&!S.exProgressBound){S.exProgressBound=true;window.api.on('task',d=>{if(S.exInstall){S.exInstall.label=d.label||'Procesando\u2026';const el=S.contentPickerOpen?$('#content-picker #catalog-install-progress'):$('#catalog-install-progress');if(el)el.querySelector('b').textContent=S.exInstall.title+' \u00b7 '+S.exInstall.label;}});window.api.on('progress',d=>{if(S.exInstall){S.exInstall.label=d.label||'Descargando\u2026';S.exInstall.pct=d.total?Math.min(100,Math.floor(d.cur*100/d.total)):null;const el=S.contentPickerOpen?$('#content-picker #catalog-install-progress'):$('#catalog-install-progress');if(el){el.querySelector('b').textContent=S.exInstall.title+' \u00b7 '+S.exInstall.label;el.querySelector('span').textContent=S.exInstall.pct==null?'En curso\u2026':S.exInstall.pct+'%';el.querySelector('i').style.width=(S.exInstall.pct==null?8:S.exInstall.pct)+'%';}}});}
  acts.exNewProfile = async () => {
    const loader = S.exLoader === 'all' ? 'fabric' : S.exLoader;
    const mc = S.exMc || X.curProfile()?.mc;
    await X.acts.newProfile();
    if (!S.editor) return;
    S.editor.draft.loader = loader;
    if (mc) {
      S.editor.draft.mc = mc;
      const version = S.versions.find(item => item.id === mc);
      if (version) S.editor.filter = version.type.startsWith('old') ? 'old' : version.type;
    }
    if (S.editor.draft.name === 'Mi instancia') S.editor.draft.name = `Minecraft ${mc || ''} / ${loader}`.trim();
    X.renderEditor();
  };
})();
/* Portada de Inicio: se actualiza de forma incremental sin reconstruir la vista al llegar el ping. */
(() => {
  const { S, call, views } = X;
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
    const servers = (S.servers || []).filter(s => !String(s.id).startsWith('custom_')).slice(0, 3);
    grid.innerHTML = (servers.length ? servers : fallback).map(serverTile).join('');
  };
  const loadFeatured = () => {
    const loaded = S.servers.length ? Promise.resolve() : X.loadServerList();
    loaded.catch(() => {}).then(() => {
      paintFeatured();
      const statusIsStale = (S.servers || []).some(server => !server.status || Date.now() - Number(server.status.checkedAt || 0) >= 30000);
      if ((!S.serverPinged || statusIsStale) && !pingRequest) {
        S.serverPinged = true;
        pingRequest = X.refreshServers().then(rows => { S.servers = Array.isArray(rows) ? rows : S.servers; paintFeatured(); }).catch(() => {}).finally(() => { pingRequest = null; });
      }
    });
  };
  X.paintHomeFeatured = paintFeatured;

  views.home = () => {
    const account = X.activeAcc(), profile = X.curProfile(), errorText = String(S.play.error || '');
    const canProbe = !!(profile && profile.loader !== 'vanilla' &&
      (S.play.diagnosis && S.play.diagnosis.safeVanillaProbe || /0xC0000005|3221225477/i.test(errorText)));
    const version = profile ? 'Minecraft ' + esc(profile.mc) : 'Elige una instancia';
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
          '<div class="home-start-progress"><div class="play-progress"><div id="bar"></div></div><div class="steps" id="steps"></div><span id="playlabel" class="tag"><i class="home-ready-dot"></i>' + esc(S.play.label || 'Listo para jugar.') + '</span></div>' +
        '</div>' +
        '<div class="home-launch-panel"><button class="home-account-pill btn g" data-act="nav" data-v="accounts" aria-label="Cambiar cuenta">' +
          (account ? X.avatar(account, 'home-account-avatar') + '<span><b>' + esc(account.name) + '</b><small>' + (account.type === 'offline' ? 'Offline · Local' : 'Premium') + '</small></span>' : '<span class="home-account-empty">＋</span><span><b>Elegir jugador</b><small>Conecta una cuenta</small></span>') +
        '</button><div class="home-launch-actions"><div class="home-play-split"><button class="btn xl" id="playbtn" data-act="play">JUGAR</button><button class="btn xl home-play-menu" data-act="nav" data-v="profiles" aria-label="Opciones de inicio" title="Perfiles">⌄</button></div>' +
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
