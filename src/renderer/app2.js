// Módulos, Explorar (Modrinth), Ajustes, enlaces de eventos globales e inicio.
(() => {
  const { S, call, acts, chg, inp, views } = X, api = window.api;
  Object.assign(S, { modTab: 'mods', modProfile: '', modLayout: 'grid', modSortDirection: 'asc', modCatalog: {}, modCatalogIds: {}, modCatalogReady: new Set(), modCatalogLoading: new Set(), modCatalogErrors: {}, modCatalogPromises: {}, contentPickerOpen: false, exType: 'mod', exQ: '', exCat: '', exSort: 'relevance', exMc: '', exProfile: '', exLoader: 'all', exHits: [], exTotal: 0, exError: '', exLoading: false, exInstalled: new Set(), exInstalling: new Set(), cats: {}, logs: [] });
  Object.assign(S, { modFileQuery: '', modFileFilter: 'all' });
  const sel = () => S.profiles.find(p => p.id === S.modProfile) || X.curProfile();
  const LOADERS = { vanilla: 'Sin mods. El juego original de Mojang.', fabric: 'Ligero y rápido; el más usado para mods modernos y de rendimiento.', quilt: 'Basado en Fabric; también carga la mayoría de mods de Fabric.', forge: 'El clásico, con enorme catálogo de mods y modpacks.', neoforge: 'Sucesor moderno de Forge (Minecraft 1.20.2 en adelante).' };
  const empty = t => `<div class="card tag">${t}</div>`;
  const fileCollator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
  function paintInstalledModIcons(profileId, records) {
    if (S.view !== 'modules' || S.modProfile !== profileId || S.modTab !== 'mods') return;
    const byFile = new Map(records.map(record => [record.file, record]));
    $('#modules')?.querySelectorAll('[data-mod-card]').forEach(card => {
      const record = byFile.get(card.dataset.modFile), icon = card.querySelector('.mods-file-icon');
      if (!record?.icon || !icon || !/^https:\/\//i.test(record.icon)) return;
      const image = document.createElement('img'); image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; image.referrerPolicy = 'no-referrer'; image.src = record.icon;
      image.onerror = () => { image.remove(); if (!icon.childElementCount) { const fallback = document.createElement('i'); fallback.textContent = 'JAR'; icon.append(fallback); } };
      icon.replaceChildren(image); icon.title = record.title || card.dataset.modName || 'Icono del mod';
    });
  }
  async function loadModCatalog(profileId, force = false) {
    if (!profileId) return null;
    if (!force && S.modCatalogReady.has(profileId)) return S.modCatalog[profileId];
    if (!force && S.modCatalogPromises[profileId]) return S.modCatalogPromises[profileId];
    S.modCatalogLoading.add(profileId); delete S.modCatalogErrors[profileId];
    const request = call('mods:catalog', { id: profileId }).then(result => {
      if (!result?.resolved) throw new Error(result?.error || 'No se pudieron validar todos los mods instalados.');
      const rows = Array.isArray(result.files) ? result.files : [], byFile = Object.fromEntries(rows.map(row => [row.file, row]));
      const ids = { modrinth: new Set() };
      for (const row of rows) for (const project of (Array.isArray(row.projects) && row.projects.length ? row.projects : [row])) if (project.projectId && ids[project.provider]) {
        ids[project.provider].add(String(project.projectId));
        S.exInstalled.add(`${project.provider}:mod:${profileId}:${project.projectId}`);
      }
      S.modCatalog[profileId] = byFile; S.modCatalogIds[profileId] = ids; S.modCatalogReady.add(profileId);
      paintInstalledModIcons(profileId, rows);
      if (S.contentPickerOpen && S.exProfile === profileId) { exPaint(); updateModCatalogFooter(profileId); }
      else if (S.view === 'explore' && S.exProfile === profileId) X.paintModsCatalog?.();
      return rows;
    }).catch(error => { S.modCatalogErrors[profileId] = msg(error); throw error; }).finally(() => {
      S.modCatalogLoading.delete(profileId); delete S.modCatalogPromises[profileId];
      if (S.contentPickerOpen && S.exProfile === profileId) { exPaint(); updateModCatalogFooter(profileId); }
      else if (S.view === 'explore' && S.exProfile === profileId) X.paintModsCatalog?.();
    });
    S.modCatalogPromises[profileId] = request;
    return request;
  }
  X.loadModCatalog = loadModCatalog;
  function updateModCatalogFooter(profileId) {
    const footer = $('#content-picker .mods-picker-footer>span'), retry = $('#content-picker [data-act="retryModCatalog"]');
    if (footer) footer.innerHTML = `<i></i>${S.modCatalogLoading.has(profileId) ? 'Comprobando los mods instalados…' : S.modCatalogErrors[profileId] ? 'No se pudo verificar la instancia; instalar está pausado para evitar duplicados.' : `Mods comprobados · instalaciones en «${esc(S.profiles.find(item => item.id === profileId)?.name || 'instancia')}»`}`;
    if (retry) retry.hidden = !S.modCatalogErrors[profileId];
  }

  /* ---------- MÓDULOS ---------- */
  views.modules = async () => {
    const renderSeq = (S.moduleSeq = (S.moduleSeq || 0) + 1);
    const el = $('#modules'); if (!S.profiles.length) { el.innerHTML = empty('Crea un perfil en la sección Perfiles para gestionar mods.'); return; }
    const p = sel(); S.modProfile = p.id; let body = '';
    if (S.modTab === 'quick') {
      if (!['fabric', 'quilt'].includes(p.loader)) body = empty('Los módulos rápidos necesitan un perfil Fabric o Quilt. Cambia el cargador en la pestaña «Cargadores».');
      else { const L = await call('mod:list', { id: p.id }); let cat = ''; body = L.map(m => (m.cat !== cat ? (cat = m.cat, `<h3>${esc(cat)}</h3>` ) : '') + `<div class="card" style="margin-bottom:8px"><div class="row" style="margin:0;flex-wrap:nowrap"><div class="col" style="flex:1;gap:0"><b>${esc(m.name)}</b><span class="tag">${esc(m.desc)}</span></div><label class="sw"><input type="checkbox" data-chg="module" data-id="${esc(m.id)}" ${m.on ? 'checked' : ''} aria-label="${esc(m.name)}"><i></i></label></div></div>`).join('') + '<p class="tag">Instalan mods de Modrinth en este perfil. Si un mod no existe para tu versión de Minecraft, se omite.</p>'; }
    } else if (S.modTab === 'mods') {
      const files = await call('mods:list', { id: p.id });
      if (renderSeq !== S.moduleSeq || S.view !== 'modules') return;
      const ups = S.modUpdates[p.id], query = String(S.modFileQuery || '').trim().toLowerCase();
      const enabled = files.filter(file => file.enabled).length, disabled = files.length - enabled;
      const visibleFiles = files.filter(file => {
        const active = !!file.enabled, name = file.file.replace(/\.disabled$/, '');
        return (!query || name.toLowerCase().includes(query)) && (S.modFileFilter === 'all' || (S.modFileFilter === 'enabled' ? active : !active));
      }).sort((a, b) => fileCollator.compare(a.file, b.file) * (S.modSortDirection === 'desc' ? -1 : 1));
      const modCards = visibleFiles.map(file => {
        const name = file.file.replace(/\.disabled$/, ''), isEnabled = !!file.enabled, metadata = S.modCatalog[p.id]?.[file.file];
        const icon = metadata?.icon && /^https:\/\//i.test(metadata.icon) ? `<img src="${esc(metadata.icon)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '<i>JAR</i>';
        return `<article class="mods-file-card ${isEnabled ? '' : 'is-disabled'}" data-mod-card data-mod-file="${esc(file.file)}" data-mod-name="${esc(name.toLowerCase())}" data-mod-state="${isEnabled ? 'enabled' : 'disabled'}"><span class="mods-file-icon" aria-hidden="true" title="${esc(metadata?.title || name)}">${icon}</span><div class="mods-file-info"><b class="${isEnabled ? '' : 'off'}" title="${esc(name)}">${esc(name)}</b><div class="mods-file-meta"><span class="mods-status ${isEnabled ? 'active' : ''}"><i></i>${isEnabled ? 'Activo' : 'Desactivado'}</span><span>${name.toLowerCase().endsWith('.jar') ? 'Archivo JAR' : 'Archivo de mod'}</span></div></div><div class="mods-file-actions"><button class="btn g s" data-act="toggleFile" data-file="${esc(file.file)}">${isEnabled ? 'Desactivar' : 'Activar'}</button><button class="btn r s" data-act="removeFile" data-file="${esc(file.file)}">Quitar</button></div></article>`;
      }).join('');
      body = `<section class="mods-manager"><header class="mods-manager-heading"><div><span class="eyebrow">BIBLIOTECA DE LA INSTANCIA</span><h2>Tus mods</h2><p>Los cambios solo afectan a esta instancia.</p></div><div class="mods-manager-stats"><span><b>${files.length}</b> total</span><span><b>${enabled}</b> activos</span><span><b>${disabled}</b> apagados</span></div></header>
        <div class="mods-manager-toolbar"><div class="mods-actions"><button class="btn s" data-act="findContent" data-type="mod">＋ Explorar mods</button><button class="btn g s" data-act="checkUpdates">Buscar actualizaciones</button>${ups && ups.length ? '<button class="btn s" data-act="updateAll">Actualizar todo (' + ups.length + ')</button>' : ''}<button class="btn g s" data-act="addJar" ${p.loader === 'vanilla' ? 'disabled title="Cambia esta instancia a Fabric, Quilt, Forge o NeoForge para instalar mods."' : ''}>Añadir .jar…</button><button class="btn g s" data-act="openModsDir">Abrir carpeta mods</button></div></div>
        <div class="mods-manager-subbar"><div class="seg" role="group" aria-label="Filtrar mods">${[['all','Todos',files.length],['enabled','Activos',enabled],['disabled','Desactivados',disabled]].map(([key,label,count]) => `<button class="${S.modFileFilter === key ? 'on' : ''}" data-act="modFileFilter" data-filter="${key}" aria-pressed="${S.modFileFilter === key}">${label}<small>${count}</small></button>`).join('')}</div><span class="mods-visible-count" data-mod-visible-count>${visibleFiles.length} visibles</span><div class="mods-view-tools" role="group" aria-label="Vista y orden"><button class="mods-tool-button" data-act="modSort" title="Ordenar por nombre ${S.modSortDirection === 'asc' ? 'Z a A' : 'A a Z'}" aria-label="Cambiar orden alfabético">${S.modSortDirection === 'asc' ? 'A ↓ Z' : 'Z ↓ A'}</button><button class="mods-tool-button ${S.modLayout === 'grid' ? 'on' : ''}" data-act="modLayout" data-layout="grid" title="Vista de cuadrícula" aria-label="Vista de cuadrícula" aria-pressed="${S.modLayout === 'grid'}">▦</button><button class="mods-tool-button ${S.modLayout === 'list' ? 'on' : ''}" data-act="modLayout" data-layout="list" title="Vista de lista" aria-label="Vista de lista" aria-pressed="${S.modLayout === 'list'}">☷</button></div><button class="btn g s mods-optifine" data-act="openOptifine">OptiFine oficial</button></div>
        ${ups ? `<section class="mods-updates ${ups.length ? 'has-updates' : ''}"><div><b>${ups.length ? `${ups.length} actualización${ups.length === 1 ? '' : 'es'} disponible${ups.length === 1 ? '' : 's'}` : 'Mods actualizados'}</b><span>${ups.length ? 'Mantén tus mods alineados con esta instancia.' : 'No se encontraron versiones nuevas.'}</span></div>${ups.map(update => `<article class="mods-update-item"><span>↗</span><div><b>${esc(update.title)}</b><small>${esc(update.from)} <i>→</i> ${esc(update.to)}</small></div><button class="btn s" data-act="updateOne" data-file="${esc(update.file)}">Actualizar</button></article>`).join('')}</section>` : ''}
        <div class="mods-file-grid ${S.modLayout === 'list' ? 'is-list' : 'is-grid'}">${modCards || `<div class="mods-empty"><span class="mods-empty-icon" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><path d="M19 7a5 5 0 1 1 10 0v4h7a4 4 0 0 1 4 4v7h-4a5 5 0 1 0 0 10h4v7a4 4 0 0 1-4 4h-7v-4a5 5 0 1 0-10 0v4h-7a4 4 0 0 1-4-4v-7h4a5 5 0 1 0 0-10h-4v-7a4 4 0 0 1 4-4h7z" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg></span><b>${files.length ? 'No hay resultados' : 'Esta instancia aún no tiene mods'}</b><small>${files.length ? 'Prueba otro nombre o filtro.' : p.loader === 'vanilla' ? 'Cambia el cargador a Fabric, Quilt, Forge o NeoForge para usar mods.' : 'Explora mods compatibles o añade archivos .jar de confianza.'}</small>${files.length ? '' : p.loader === 'vanilla' ? '<button class="btn s" data-act="modTab" data-t="loaders">Elegir cargador</button>' : '<button class="btn s" data-act="findContent" data-type="mod">Explorar mods compatibles</button>'}</div>`}${files.length ? '<div class="mods-empty mods-filter-empty" data-mod-filter-empty hidden><span>⌕</span><b>No hay resultados</b><small>Prueba otro nombre o filtro.</small></div>' : ''}</div>
        <p class="mods-help-note">OptiFine solo está disponible en su sitio oficial y requiere Forge. En Fabric o Quilt usa Sodium e Iris para rendimiento y shaders.</p></section>`;
    } else if (S.modTab === 'packs') {
      body = `<div class="card"><h4>Modpacks</h4><p class="tag">Instala modpacks de Modrinth dentro de Ruby. También puedes importar archivos .mrpack.</p><div class="row" style="margin:0"><button class="btn" data-act="goExplorePacks">Buscar modpacks en Modrinth</button><button class="btn g" data-act="importPack" ${S.packBusy ? 'disabled' : ''}>${S.packBusy ? 'Importando…' : 'Importar .mrpack'}</button></div></div>
       <h3>Instancias instaladas</h3><div class="card list">${S.profiles.map(x => `<div class="it"><div class="tx"><b>${esc(x.name)}</b><span class="tag">${esc(x.mc)} · ${esc(x.loader)} · ${x.mods} mods</span></div></div>`).join('')}</div>`;
    } else if (S.modTab === 'resourcepacks' || S.modTab === 'shaders') {
      const type = S.modTab === 'resourcepacks' ? 'resourcepack' : 'shader';
      const files = await call('content:list', { id: p.id, type });
      if (renderSeq !== S.moduleSeq || S.view !== 'modules') return;
      const title = type === 'resourcepack' ? 'Paquetes de recursos' : 'Shaders';
      body = `<div class="row"><div class="col grow"><h3>${title}</h3><span class="tag">${type === 'resourcepack' ? 'Activa el paquete desde Opciones → Paquetes de recursos dentro del juego.' : 'Los shaders requieren Iris u otro cargador compatible.'}</span></div><button class="btn" data-act="findContent" data-type="${type}">Explorar en Modrinth</button><button class="btn g" data-act="openContentDir" data-type="${type}">Abrir carpeta</button></div><div class="card list">${files.map(f => `<div class="it"><div class="tx"><b class="${f.enabled ? '' : 'off'}">${esc(f.file.replace(/\.disabled$/i, ''))}</b><span class="tag">${f.enabled ? 'Activo' : 'Desactivado'}</span></div><button class="btn g s" data-act="toggleContent" data-type="${type}" data-file="${esc(f.file)}">${f.enabled ? 'Desactivar' : 'Activar'}</button><button class="btn r s" data-act="removeContent" data-type="${type}" data-file="${esc(f.file)}">Quitar</button></div>`).join('') || '<div class="tag" style="padding:14px">No hay archivos instalados en esta instancia.</div>'}</div>`;
    } else {
      body = `<div class="grid">${Object.entries(LOADERS).map(([l, t]) => `<div class="card hov"><div class="row" style="margin:0 0 6px"><h4 style="text-transform:capitalize">${l}</h4>${p.loader === l ? '<span class="pill ok"><i class="dot"></i>En uso</span>' : ''}</div><p class="tag" style="min-height:44px">${t}</p>
        <button class="btn ${p.loader === l ? 'g' : ''} s" data-act="setLoader" data-l="${l}" ${p.loader === l ? 'disabled' : ''}>${p.loader === l ? 'Instalado' : 'Usar en este perfil'}</button></div>`).join('')}</div>
        <p class="tag">Cambiar de cargador deja los mods actuales en su sitio, pero pueden dejar de ser compatibles. Los demás perfiles no se modifican.</p>`;
    }
    if (renderSeq !== S.moduleSeq || S.view !== 'modules') return;
    const tabTitle = { quick: 'Accesos rápidos', mods: 'Mods', resourcepacks: 'Recursos', shaders: 'Shaders', packs: 'Modpacks', loaders: 'Cargadores' }[S.modTab] || 'Mods';
    el.innerHTML = `<div class="mods-workspace"><header class="mods-hero"><img class="mods-hero-art" src="../../assets/ruby-instances-tree.jpg" alt="" decoding="async"><div class="mods-hero-shade"></div><div class="mods-hero-content"><span class="eyebrow">RUBY CLIENT <i>/</i> BIBLIOTECA DE JUEGO</span><div class="mods-hero-row"><div class="mods-instance-art"><img src="../../assets/ruby-instances-tree.jpg" alt="Paisaje de Ruby Client" decoding="async"></div><div class="mods-instance-copy"><h1>${esc(p.name)}</h1><p>${esc(p.mc)} <span>·</span> ${esc(p.loader)}${p.loaderVersion ? ' ' + esc(p.loaderVersion) : ''}</p><span class="mods-instance-status"><i></i>${p.loader === 'vanilla' ? 'Minecraft Vanilla' : 'Instancia con mods'}</span></div><label class="modules-profile-select"><span>Instancia activa</span><select data-chg="modProfile" aria-label="Seleccionar instancia">${S.profiles.map(x => `<option value="${esc(x.id)}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)} · ${esc(x.mc)} · ${esc(x.loader)}</option>`).join('')}</select></label></div></div></header>
      <div class="mods-category-row"><nav class="mods-tabs" role="tablist" aria-label="Biblioteca de contenido">${[['quick', 'Rápidos'], ['mods', 'Mods'], ['resourcepacks', 'Recursos'], ['shaders', 'Shaders'], ['packs', 'Modpacks'], ['loaders', 'Cargadores']].map(([k, t]) => `<button role="tab" aria-selected="${S.modTab === k}" class="${S.modTab === k ? 'on' : ''}" data-act="modTab" data-t="${k}">${t}</button>`).join('')}</nav>${S.modTab === 'mods' ? `<label class="mods-search mods-category-search"><span aria-hidden="true">⌕</span><input type="search" data-inp="modFileQuery" value="${esc(S.modFileQuery || '')}" placeholder="Buscar mods…" aria-label="Buscar mods instalados"></label>` : `<span class="mods-active-category">${esc(tabTitle)}</span>`}</div>${body}</div>`;
    if (S.modTab === 'mods') {
      el.querySelectorAll('[data-mod-card] .mods-file-icon img').forEach(image => image.addEventListener('error', () => { const fallback = document.createElement('i'); fallback.textContent = 'JAR'; image.replaceWith(fallback); }, { once: true }));
      updateModFileVisibility(); loadModCatalog(p.id).catch(() => {});
    }
  };
  function updateModFileVisibility() {
    const root = $('#modules'); if (!root) return;
    const query = String(S.modFileQuery || '').trim().toLowerCase(); let visible = 0;
    root.querySelectorAll('[data-mod-card]').forEach(card => {
      const show = (!query || card.dataset.modName.includes(query)) && (S.modFileFilter === 'all' || card.dataset.modState === S.modFileFilter);
      card.hidden = !show; if (show) visible++;
    });
    const count = root.querySelector('[data-mod-visible-count]'); if (count) count.textContent = `${visible} visible${visible === 1 ? '' : 's'}`;
    const noResults = root.querySelector('[data-mod-filter-empty]'); if (noResults) noResults.hidden = visible > 0;
  }
  Object.assign(chg, {
    modProfile: el => { S.modProfile = el.value; views.modules(); },
    module: async el => { el.disabled = true; try { await call('mod:set', { profile: S.modProfile, id: el.dataset.id, on: el.checked }); toast(el.checked ? 'Módulo instalado' : 'Módulo desactivado'); await X.reloadProfiles(); } catch (e) { toast(msg(e), 'err', 9000); } views.modules(); }
  });
  Object.assign(inp, { modFileQuery: el => { S.modFileQuery = el.value; updateModFileVisibility(); } });
  Object.assign(acts, {
    modTab: b => { S.modTab = b.dataset.t; views.modules(); },
    modFileFilter: b => { S.modFileFilter = b.dataset.filter || 'all'; views.modules(); },
    modSort: () => { S.modSortDirection = S.modSortDirection === 'asc' ? 'desc' : 'asc'; views.modules(); },
    modLayout: b => { S.modLayout = b.dataset.layout === 'list' ? 'list' : 'grid'; views.modules(); },
    goExplorePacks: () => { S.exType = 'modpack'; S.exHits = []; X.go('explore'); },
    findContent: b => { const p = sel(); if (b.dataset.type === 'mod' && p.loader === 'vanilla') { S.modTab = 'loaders'; views.modules(); toast('Elige Fabric, Quilt, Forge o NeoForge para buscar mods compatibles.', 'warn', 6500); return; } S.exType = b.dataset.type; S.exProfile = p.id; S.exMc = p.mc; S.exLoader = p.loader; S.exHits = []; S.exQ = ''; if (b.dataset.type === 'mod') openContentPicker(p, b); else X.go('explore'); },
    openContentDir: b => call('app:open', { what: 'profile', id: S.modProfile, subdir: b.dataset.type === 'resourcepack' ? 'resourcepacks' : 'shaderpacks' }),
    toggleContent: async b => { const id = S.modProfile; try { await call('content:toggle', { id, type: b.dataset.type, file: b.dataset.file }); toast('Estado actualizado'); } catch (e) { toast(msg(e), 'err', 9000); } await views.modules(); },
    removeContent: async b => { if (!await askConfirm({message:'¿Quitar este archivo de la instancia?',title:'Quitar archivo',confirmLabel:'Quitar'})) return; try { await call('content:remove', { id: S.modProfile, type: b.dataset.type, file: b.dataset.file }); toast('Contenido eliminado'); } catch (e) { toast(msg(e), 'err', 9000); } await views.modules(); },
    toggleFile: async b => { try { await call('mods:toggle', { id: S.modProfile, file: b.dataset.file }); await X.reloadProfiles(); } catch (e) { toast(msg(e), 'err', 8000); } await views.modules(); },
    removeFile: async b => { if (!await askConfirm({message:'¿Quitar ' + b.dataset.file + '?',title:'Desinstalar mod',confirmLabel:'Desinstalar'})) return; try { await call('mods:remove', { id: S.modProfile, file: b.dataset.file }); toast('Mod eliminado'); await X.reloadProfiles(); } catch (e) { toast(msg(e), 'err', 8000); } await views.modules(); },
    addJar: async () => { try { if (await call('mods:add', { id: S.modProfile })) { toast('Mod añadido'); await X.reloadProfiles(); } } catch (e) { toast(msg(e), 'err', 8000); } await views.modules(); },
    openModsDir: () => call('app:open', { what: 'profile', id: S.modProfile, subdir: 'mods' }),
    openOptifine: () => call('app:external', { url: 'https://optifine.net/downloads' }),
    checkUpdates: async b => { b.disabled = true; b.textContent = 'Comprobando…'; try { S.modUpdates[S.modProfile] = await call('mods:check', { id: S.modProfile }); } catch (e) { toast(msg(e), 'err', 8000); } finally { await views.modules(); } },
    updateAll: async b => { b.disabled = true; b.textContent = 'Actualizando…'; try { const n = await call('mods:update', { id: S.modProfile }); toast(n + ' mod(s) actualizado(s)'); S.modUpdates[S.modProfile] = await call('mods:check', { id: S.modProfile }); await X.reloadProfiles(); } catch (e) { toast(msg(e), 'err', 8000); } finally { await views.modules(); } },
    updateOne: async b => { b.disabled = true; try { await call('mods:update', { id: S.modProfile, files: [b.dataset.file] }); toast('Mod actualizado'); S.modUpdates[S.modProfile] = await call('mods:check', { id: S.modProfile }); await X.reloadProfiles(); } catch (e) { toast(msg(e), 'err', 8000); } finally { await views.modules(); } },
    setLoader: async b => { const p = sel(); if (!await askConfirm({message:`¿Usar ${b.dataset.l} en «${p.name}»? Se instalará el cargador (puede tardar unos minutos).`,title:'Cambiar cargador',confirmLabel:'Instalar cargador'})) return; toast('Instalando ' + b.dataset.l + '…', 'ok', 3000); b.disabled = true;
      try { await call('profile:loader', { id: p.id, loader: b.dataset.l }); toast('Cargador cambiado a ' + b.dataset.l); await X.reloadProfiles(); } catch (e) { toast(msg(e), 'err', 9000); } views.modules(); }
  });

  /* ---------- EXPLORAR (Modrinth) ---------- */
  const TYPES = [['mod', 'Mods'], ['modpack', 'Modpacks'], ['resourcepack', 'Recursos'], ['shader', 'Shaders']];
  let exploreRenderSeq = 0, exploreSearchSeq = 0;
  const exploreRoot = () => S.contentPickerOpen ? $('#content-picker') : $('#explore');
  const exploreSurfaceActive = () => S.contentPickerOpen || S.view === 'explore';
  const loadMrCategories = type => {
    if (Array.isArray(S.cats[type])) return Promise.resolve(S.cats[type]);
    if (!S.mrCatsPromises) S.mrCatsPromises = {};
    if (!S.mrCatsPromises[type]) S.mrCatsPromises[type] = call('mr:cats', { type }).then(rows => (S.cats[type] = Array.isArray(rows) ? rows : [])).catch(() => (S.cats[type] = [])).finally(() => { delete S.mrCatsPromises[type]; });
    return S.mrCatsPromises[type];
  };
  const categoryMarkup = cats => cats.map(c => `<option value="${esc(c)}" ${S.exCat === c ? 'selected' : ''}>${esc(c)}</option>`).join('');
  function refreshExploreCategories(generation, type) {
    const select = exploreRoot()?.querySelector('select[data-chg="exCat"]');
    if (!select || generation !== exploreRenderSeq || !exploreSurfaceActive() || S.exType !== type) return;
    const cats = S.cats[type] || [];
    select.innerHTML = `<option value="">Todas las categorías</option>${categoryMarkup(cats)}`;
    select.value = S.exCat;
  }
  function refreshExploreVersions(generation) {
    const select = exploreRoot()?.querySelector('select[data-chg="exMc"]');
    if (!select || generation !== exploreRenderSeq || !exploreSurfaceActive()) return;
    const t = S.exType, p = S.profiles.find(x => x.id === S.exProfile) || X.curProfile();
    const rel = S.versions.filter(v => v.type === 'release').slice(0, 60);
    select.innerHTML = `<option value="">${t === 'modpack' ? 'Cualquier versión' : p ? 'Perfil · ' + esc(p.mc) : 'Cualquier versión'}</option>${rel.map(v => `<option value="${esc(v.id)}">${esc(v.id)}</option>`).join('')}`;
    if (S.exMc && rel.some(v => v.id === S.exMc)) select.value = S.exMc;
  }
  views.explore = () => {
    const generation = ++exploreRenderSeq; exploreSearchSeq++;
    S.exError = '';
    const t = S.exType;
    if (!S.versions.length) X.ensureVersiones().then(() => refreshExploreVersions(generation)).catch(() => {});
    const p = S.profiles.find(x => x.id === S.exProfile) || X.curProfile(); if (p) S.exProfile = p.id; const rel = S.versions.filter(v => v.type === 'release');
    const cats = S.cats[t] || [];
    const sortOptions = [['relevance', 'Relevancia'], ['downloads', 'Más descargados'], ['follows', 'Más seguidos'], ['newest', 'Más nuevos'], ['updated', 'Actualizados']];
    $('#explore').innerHTML = `<header class="explore-heading"><div><span class="eyebrow">DESCUBRE CONTENIDO</span><h1>${t === 'mod' ? 'Mods' : t === 'modpack' ? 'Modpacks' : t === 'resourcepack' ? 'Paquetes de recursos' : 'Shaders'}</h1><p>Busca contenido compatible e instálalo directamente en una instancia.</p></div><span class="explore-target">${p ? 'Instalación rápida · ' + esc(p.name) : 'Elige una instancia para instalar mods'}</span></header>
      <div class="explore-toolbar"><div class="explore-search-row"><div class="seg explore-type-tabs">${TYPES.map(([k, n]) => `<button class="${t === k ? 'on' : ''}" data-act="exType" data-t="${k}">${n}</button>`).join('')}</div><label class="explore-search"><span aria-hidden="true">⌕</span><input type="search" id="exq" placeholder="Buscar en Modrinth…" data-inp="exQ" value="${esc(S.exQ)}"></label></div>
      <div class="explore-filter-row"><span class="explore-source-label">Fuente · Modrinth</span><select data-chg="exCat" aria-label="Categoría"><option value="">Todas las categorías</option>${categoryMarkup(cats)}</select>
      <select data-chg="exSort" aria-label="Ordenar">${sortOptions.map(([k, n]) => `<option value="${k}" ${S.exSort === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <select data-chg="exMc" aria-label="Versión de Minecraft"><option value="">${t === 'modpack' ? 'Cualquier versión' : p ? 'Perfil · ' + esc(p.mc) : 'Cualquier versión'}</option>${rel.slice(0, 60).map(v => `<option value="${esc(v.id)}" ${S.exMc === v.id ? 'selected' : ''}>${esc(v.id)}</option>`).join('')}</select>
      ${t === 'modpack' ? `<select data-chg="exLoader" aria-label="Cargador">${['all', 'fabric', 'quilt', 'forge', 'neoforge'].map(l => `<option value="${l}" ${S.exLoader === l ? 'selected' : ''}>${l === 'all' ? 'Todos los cargadores' : l}</option>`).join('')}</select>`
        : `<select data-chg="exProfile" aria-label="Instalar en" ${S.profiles.length ? '' : 'disabled'}>${S.profiles.map(x => `<option value="${esc(x.id)}" ${p && x.id === p.id ? 'selected' : ''}>Instalar en · ${esc(x.name)}</option>`).join('') || '<option value="">Crea una instancia primero</option>'}</select>`}</div></div>
      <div id="exres" class="explore-results"></div>`;
    exPaint();
    if (!S.cats[t]) loadMrCategories(t).then(() => refreshExploreCategories(generation, t));
    if (!S.exHits.length) exSearch();
  };
  function closeContentPicker() {
    if (!S.contentPickerOpen) return;
    S.contentPickerOpen = false; exploreRenderSeq++; exploreSearchSeq++;
    const modal = $('#modal'); if (modal) { modal.hidden = true; modal.replaceChildren(); modal.onclick = null; }
    if (S.view === 'modules') views.modules();
    requestAnimationFrame(() => {
      const target = S.contentPickerReturnFocus?.isConnected ? S.contentPickerReturnFocus : $('#modules [data-act="findContent"][data-type="mod"]');
      target?.focus?.({ preventScroll: true });
    });
  }
  function renderContentPicker() {
    const modal = $('#modal'); if (!modal || !S.contentPickerOpen) return;
    const profiles = S.profiles.filter(profile => profile.loader !== 'vanilla');
    let p = profiles.find(profile => profile.id === S.exProfile) || profiles[0] || null;
    if (p && p.id !== S.exProfile) { S.exProfile = p.id; S.modProfile = p.id; S.exMc = p.mc; S.exLoader = p.loader; }
    const cats = S.cats.mod || [];
    const sorts = [['relevance','Relevancia'],['downloads','Más descargados'],['follows','Más seguidos'],['newest','Más nuevos'],['updated','Actualizados']];
    modal.innerHTML = `<article class="dlg enter mods-picker-dialog" id="content-picker" role="dialog" aria-modal="true" aria-labelledby="mods-picker-title"><header class="mods-picker-head"><div class="mods-picker-brand"><span class="mods-picker-mark">✦</span><div><span class="eyebrow">RUBY CLIENT · CATÁLOGO</span><h2 id="mods-picker-title">Explorar mods</h2><p>Busca e instala directamente en tu instancia.</p></div></div><div class="mods-picker-target"><small>INSTALANDO EN</small><b id="content-picker-profile-meta">${p ? `${esc(p.name)} · Minecraft ${esc(p.mc)} · ${esc(p.loader)}` : 'Crea una instancia con Fabric, Quilt, Forge o NeoForge'}</b></div><button class="mods-picker-close" data-act="closeContentPicker" aria-label="Cerrar explorador">×</button></header>
      <div class="mods-picker-layout"><aside class="mods-picker-side"><span class="mods-picker-section-label">CATÁLOGO PÚBLICO</span><div class="mods-picker-source on"><img class="mods-source-logo modrinth" src="../../assets/modrinth-logo.jpg" alt="" aria-hidden="true"><span><b>Modrinth</b><small>API pública · sin clave</small></span><i>✓</i></div><div class="mods-picker-install-target"><label for="mods-picker-profile">Instancia</label><select id="mods-picker-profile" data-chg="exProfile" ${profiles.length ? '' : 'disabled'}>${profiles.map(profile => `<option value="${esc(profile.id)}" ${profile.id === p?.id ? 'selected' : ''}>${esc(profile.name)} · ${esc(profile.mc)} · ${esc(profile.loader)}</option>`).join('') || '<option value="">No hay instancias compatibles</option>'}</select><span>Ruby filtra por Minecraft y cargador, evita duplicados e instala dependencias requeridas.</span></div><div class="mods-picker-safe-note"><i>✓</i><span>Los resultados se limitan a la versión y el cargador elegidos.</span></div></aside>
      <section class="mods-picker-main"><div class="mods-picker-search-row"><label class="mods-picker-search"><span aria-hidden="true">⌕</span><input id="mods-picker-query" type="search" data-inp="exQ" placeholder="Busca Sodium, minimapa, shaders…" value="${esc(S.exQ)}" aria-label="Buscar mods"></label><select data-chg="exSort" aria-label="Ordenar resultados">${sorts.map(([value,label]) => `<option value="${value}" ${S.exSort === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div><div class="mods-picker-filters"><label>Categoría<select data-chg="exCat" aria-label="Filtrar por categoría"><option value="">Todas las categorías</option>${categoryMarkup(cats)}</select></label><span class="mods-picker-compat">${p ? `Compatible con Minecraft ${esc(p.mc)} · ${esc(p.loader)}` : 'Selecciona una instancia compatible'}</span></div><div id="exres" class="mods-picker-results" aria-live="polite"></div></section></div><footer class="mods-picker-footer"><span><i></i>${p ? S.modCatalogLoading.has(p.id) ? 'Comprobando los mods instalados…' : S.modCatalogErrors[p.id] ? 'No se pudo verificar la instancia; instalar está pausado.' : S.modCatalogReady.has(p.id) ? `Mods comprobados · instalación en «${esc(p.name)}»` : 'Preparando la comprobación de mods…' : 'Crea primero una instancia compatible'}</span><button class="btn g s" data-act="retryModCatalog" ${p && S.modCatalogErrors[p.id] ? '' : 'hidden'}>Reintentar</button><button class="btn g s" data-act="closeContentPicker">Listo</button></footer></article>`;
    modal.hidden = false;
    modal.onclick = event => { if (event.target === modal) closeContentPicker(); };
    requestAnimationFrame(() => modal.querySelector('#mods-picker-query')?.focus({ preventScroll: true }));
  }
  function refreshContentPicker({ search = true } = {}) {
    if (!S.contentPickerOpen) return;
    const generation = ++exploreRenderSeq;
    S.exError = ''; S.exLoading = search;
    renderContentPicker(); exPaint();
    if (!S.versions.length) X.ensureVersions().then(() => refreshExploreVersions(generation)).catch(() => {});
    loadMrCategories('mod').then(() => refreshExploreCategories(generation, 'mod')).catch(() => {});
    if (search) exSearch();
  }
  function openContentPicker(profile, trigger) {
    S.contentPickerReturnFocus = trigger || document.activeElement;
    S.contentPickerOpen = true; S.modProfile = profile.id; S.exType = 'mod'; S.exProfile = profile.id; S.exMc = profile.mc; S.exLoader = profile.loader; S.exQ = ''; S.exCat = ''; S.exSort = 'relevance'; S.exHits = []; S.exTotal = 0; S.exError = ''; S.exLoading = false;
    loadModCatalog(profile.id).catch(() => {});
    refreshContentPicker();
    if (!S.contentPickerEscapeBound) { S.contentPickerEscapeBound = true; window.addEventListener('keydown', event => { if (event.key === 'Escape' && S.contentPickerOpen) { event.preventDefault(); closeContentPicker(); } }); }
  }
  function exPaint() {
    const el = exploreRoot()?.querySelector('#exres'); if (!el) return;
    const installProfile = S.profiles.find(x => x.id === S.exProfile);
    const catalogReady = S.exType !== 'mod' || S.modCatalogReady.has(S.exProfile), catalogLoading = S.modCatalogLoading.has(S.exProfile);
    const canInstall = S.exType === 'modpack' || !!(installProfile && (!S.exMc || S.exMc === installProfile.mc) && (S.exType !== 'mod' || (installProfile.loader !== 'vanilla' && catalogReady)));
    const progress = S.exInstall && S.exInstall.profile === S.exProfile ? `<div class="card catalog-install-progress" id="catalog-install-progress"><b>${esc(S.exInstall.title)} · ${esc(S.exInstall.label || 'Preparando descarga…')}</b><span>${S.exInstall.pct == null ? 'En curso…' : `${S.exInstall.pct}%`}</span><div class="version-progress-track"><i style="width:${S.exInstall.pct == null ? 8 : S.exInstall.pct}%"></i></div></div>` : '';
    el.innerHTML = progress + (S.exLoading && !S.exHits.length ? `<div class="explore-loading" role="status"><span>Buscando en Modrinth…</span><div class="grid"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div></div>` :
      (S.exHits.length ? `<div class="explore-card-grid">${S.exHits.map((h, i) => { const key = `${S.exType}:${S.exProfile}:${h.id}`, installed = S.exInstalled.has(key) || !!S.modCatalogIds[S.exProfile]?.modrinth?.has(String(h.id)), installing = S.exInstalling.has(key) || (S.exInstall?.key === `${S.exType}:${h.id}`), downloads = Number(h.dl) || 0; const installLabel = installed ? 'Instalado ✓' : installing ? 'Instalando…' : !catalogReady ? (catalogLoading ? 'Revisando…' : 'Sin verificar') : '＋ Instalar'; return `<article class="explore-mod-card"><div class="explore-mod-top"><span class="explore-mod-icon">${h.icon ? `<img src="${esc(h.icon)}" alt="" loading="lazy" decoding="async">` : '<i>▧</i>'}</span><div class="explore-mod-heading"><h2 title="${esc(h.title)}">${esc(h.title)}</h2><small>${esc(h.author || 'Autor desconocido')} · ${downloads.toLocaleString('es')} descargas</small></div><span class="explore-provider">Modrinth</span></div><p class="explore-mod-description">${esc(h.desc || 'Sin descripción disponible.')}</p><div class="explore-mod-bottom"><div class="explore-mod-tags">${(h.cats || []).slice(0, 3).map(c => `<span>${esc(c)}</span>`).join('') || `<span>${esc(S.exType === 'mod' ? installProfile?.loader || 'Mod' : S.exType)}</span>`}</div><button class="btn primary s explore-install" data-act="exInstall" data-i="${i}" ${!canInstall || installed || installing ? 'disabled' : ''} ${!installProfile ? 'title="Selecciona una instancia"' : installProfile.loader === 'vanilla' && S.exType === 'mod' ? 'title="Selecciona una instancia con cargador de mods"' : !catalogReady ? 'title="Espera a que Ruby compruebe los mods de esta instancia"' : ''}>${installLabel}</button></div></article>`; }).join('')}</div>
        ${S.exHits.length < S.exTotal ? '<div class="row" style="justify-content:center;margin-top:16px"><button class="btn g" data-act="exMore">Cargar más</button></div>' : ''}` : '<div class="card tag">Sin resultados. Prueba otra búsqueda o cambia los filtros.</div>'));
    if (S.exError) {
      const errorCard = `<div class="explore-error card"><b>No se pudo cargar el contenido</b><p>${esc(S.exError)}</p><button class="btn g s" data-act="exRetry">Reintentar</button></div>`;
      if (S.exHits.length) el.insertAdjacentHTML('beforeend', errorCard); else el.innerHTML = errorCard;
    }
  }
  async function exSearch(more) {
    const requestId = ++exploreSearchSeq, p = S.profiles.find(x => x.id === S.exProfile), t = S.exType;
    S.exLoading = true; S.exError = ''; if (!more) { S.exHits = []; S.exTotal = 0; exPaint(); }
    try {
      const searchArgs = { q: S.exQ, type: t, mc: S.exMc || (t === 'modpack' || !p ? '' : p.mc), loader: t === 'mod' ? (p && p.loader !== 'vanilla' ? p.loader : undefined) : t === 'modpack' ? S.exLoader : undefined, category: S.exCat, sort: S.exSort, offset: more ? S.exHits.length : 0 };
      const r = await call('mr:search', searchArgs);
      if (requestId !== exploreSearchSeq || t !== S.exType) return;
      S.exHits = more ? S.exHits.concat(r.hits) : r.hits; S.exTotal = r.total;
    } catch (e) { if (requestId === exploreSearchSeq) { if (!more) S.exHits = []; S.exError = msg(e); } } finally { if (requestId === exploreSearchSeq) { S.exLoading = false; exPaint(); } }
  }
  X.exploreSearch = more => exSearch(!!more);
  X.paintExploreResults = exPaint;
  Object.assign(inp, { exQ: debounce(el => { S.exQ = el.value; exSearch(); }) });
  Object.assign(chg, { exCat: el => { S.exCat = el.value; exSearch(); }, exSort: el => { S.exSort = el.value; exSearch(); }, exMc: el => { S.exMc = el.value; exSearch(); }, exLoader: el => { S.exLoader = el.value; exSearch(); }, exProfile: el => { const p = S.profiles.find(profile => profile.id === el.value); if (S.contentPickerOpen && (!p || p.loader === 'vanilla')) { toast('Elige una instancia con Fabric, Quilt, Forge o NeoForge.', 'warn'); return; } S.exProfile = el.value; if (p) { S.exMc = p.mc; S.exLoader = p.loader; } if (S.contentPickerOpen && p) { S.modProfile = p.id; const meta = $('#content-picker-profile-meta'); if (meta) meta.textContent = `${p.name} · Minecraft ${p.mc} · ${p.loader}`; const footer = $('#content-picker .mods-picker-footer>span'); if (footer) footer.innerHTML = `<i></i>Instalaciones aisladas en «${esc(p.name)}»`; const compat = $('#content-picker .mods-picker-compat'); if (compat) compat.textContent = `Compatible con Minecraft ${p.mc} · ${p.loader}`; loadModCatalog(p.id).catch(() => {}); } exSearch(); } });
  Object.assign(acts, {
    closeContentPicker,
    exType: b => { S.exType = b.dataset.t; S.exCat = ''; S.exHits = []; S.exMc = ''; S.exLoader = S.exType === 'mod' ? (S.profiles.find(p => p.id === S.exProfile)?.loader || 'all') : 'all'; S.contentPickerOpen ? refreshContentPicker() : views.explore(); },
    exMore: () => exSearch(true),
    exRetry: () => { S.exError = ''; exSearch(); },
    retryModCatalog: async () => { const profile = S.exProfile; if (!profile) return; try { await loadModCatalog(profile, true); toast('Mods de la instancia comprobados.'); } catch (error) { toast(msg(error), 'err', 8000); } exPaint(); updateModCatalogFooter(profile); },
    exInstall: async b => {
      const h = S.exHits[+b.dataset.i], t = S.exType; if (!h) return;
      if (S.exInstall) return;
      if (t !== 'modpack' && !S.exProfile) { toast('Crea una instancia para instalar contenido', 'warn'); return X.go('profiles'); }
      const installProfile = S.profiles.find(profile => profile.id === S.exProfile);
      if (t === 'mod' && S.exMc && installProfile?.mc !== S.exMc) { toast(`Los resultados son para Minecraft ${S.exMc}. Elige una instancia de esa versión antes de instalar.`, 'warn', 6500); return; }
      const key = `${t}:${S.exProfile}:${h.id}`;
      if (t === 'mod' && !S.modCatalogReady.has(S.exProfile)) { toast('Espera a que Ruby compruebe los mods instalados antes de continuar.', 'warn'); return; }
      if (t === 'mod' && S.modCatalogIds[S.exProfile]?.modrinth?.has(String(h.id))) { S.exInstalled.add(key); exPaint(); toast('Este mod ya está instalado en la instancia.', 'warn'); return; }
      if (S.exInstalling.has(key) || S.exInstalled.has(key)) return;
      S.exInstalling.add(key); S.exInstall = { key: `${t}:${h.id}`, profile: S.exProfile, title: h.title, pct: 0, label: 'Preparando descarga…' }; exPaint();
      try {
        if (t === 'modpack') { const p = await call('mr:pack', { id: h.id, title: h.title }); toast('Modpack instalado como perfil «' + p.name + '»'); }
        else { const n = await call('mr:install', { profile: S.exProfile, id: h.id, type: t, catalog: t === 'mod' ? { provider: 'modrinth', id: h.id, title: h.title, icon: h.icon } : undefined }); toast(`${h.title} instalado (${n} archivo${n > 1 ? 's' : ''})`); }
        S.exInstalled.add(key); await X.reloadProfiles();
      } catch (e) { toast(msg(e), 'err', 9000); }
      finally { S.exInstalling.delete(key); S.exInstall = null; if (exploreSurfaceActive()) exPaint(); else if (S.view === 'modules') views.modules(); }
    }
  });
  X.installExploreResult = acts.exInstall;

  /* ---------- AJUSTES ---------- */
  const sw = (k, v, label, d) => `<label class="row" style="gap:12px;cursor:pointer;margin:8px 0 0"><span class="sw"><input type="checkbox" data-chg="${k}" ${v ? 'checked' : ''}><i></i></span><span>${label}${d ? `<br><span class="tag">${d}</span>` : ''}</span></label>`;
  views.settings = async () => {
    const T = S.settings, I = S.info; const J = S.java || { managed: [], system: [] };
    if (!S.java) X.ensureJava().then(() => { if (S.view === 'settings') views.settings(); }).catch(() => {});
    const javaOpts = ['auto', '8', '17', '21', '25'].map(v => `<option value="${v}" ${String(T.java) === v ? 'selected' : ''}>${v === 'auto' ? 'Automático (recomendado)' : 'Java ' + v + ' (Temurin)'}</option>`).join('') + J.system.map(j => `<option value="${esc(j.path)}" ${T.java === j.path ? 'selected' : ''}>Sistema: Java ${j.major}</option>`).join('');
    $('#settings').innerHTML = `<div class="g2"><div>
       <h3>Memoria RAM</h3><div class="card"><div class="row" style="margin:0"><input type="range" min="1024" max="${T.maxRam}" step="512" value="${T.ramMb}" data-chg="ram" data-inp="ramLbl" ${T.ramAuto ? 'disabled' : ''}><b id="ramv" style="min-width:56px">${mb(T.ramMb)}</b><button class="btn g s" data-act="detectRam">Usar automática</button></div>${sw('ramAuto', T.ramAuto !== false, 'Ajustar por instancia', 'Reserva normalmente 3–6 GB según los mods. Baja el heap inicial a 1 GB y deja el resto de la memoria a Windows y la GPU.') }<p class="tag" style="margin:8px 0 0">Tu PC tiene ${T.totalGB} GB. Recomendado: ${mb(T.recRam)}. Desactiva el ajuste automático para fijar manualmente la RAM global; cada perfil también admite un valor propio.</p></div>
      <h3>Java</h3><div class="card"><div class="row"><span>Versión por defecto</span><select data-chg="javaDef" style="flex:1">${javaOpts}</select><button class="btn g s" data-act="pickJavaGlobal">Elegir archivo…</button></div>
       <div class="list">${J.managed.map(j => `<div class="it"><div class="tx"><b>Java ${j.major} · Eclipse Temurin</b><span class="tag">${j.installed ? esc(j.path) : 'No instalado'}</span></div>${j.installed ? '<span class="pill ok">Instalado</span>' : `<button class="btn g s" data-act="installJava" data-major="${j.major}">Instalar</button>`}</div>`).join('')}
       ${J.system.map(j => `<div class="it"><div class="tx"><b>Java ${j.major} · Sistema</b><span class="tag">${esc(j.path)}</span></div><span class="pill">Detectado</span></div>`).join('')}</div>
       <p class="tag" style="margin:8px 0 0">En «Automático», Ruby Client elige la versión que pide cada Minecraft y la instala si falta.</p></div>
      <h3>Rendimiento y juego</h3><div class="card"><div><label class="lbl" style="margin-top:0">Resolución de ventana predeterminada</label><div class="row" style="margin:0"><input type="number" min="640" max="7680" value="${T.resW}" data-chg="resW" aria-label="Ancho en píxeles"><span>×</span><input type="number" min="480" max="4320" value="${T.resH}" data-chg="resH" aria-label="Alto en píxeles"><span class="tag">píxeles</span></div></div>
       ${sw('jvmPreset', T.jvmPreset, 'Argumentos de Java optimizados (G1GC)')}<p class="tag" style="margin:10px 0 0">Al iniciar Minecraft, Ruby se guarda en los iconos ocultos de Windows y cierra su ventana para liberar memoria. Vuelve a abrirse al cerrar el juego.</p></div>
      <h3>Apariencia</h3><div class="card"><div class="row" style="margin:0">${['#e53950', '#fb526a', '#b91c3a', '#f472b6', '#c084fc', '#fbbf24'].map(c => `<span class="sw-c ${T.accent === c ? 'on' : ''}" style="background:${c}" data-act="setAccent" data-v="${c}" role="button" aria-label="Color ${c}"></span>`).join('')}</div>${sw('motion', T.motion, 'Animaciones', 'Desactívalas para ahorrar CPU/GPU.')}</div>
     </div><div>
      <h3>Directorios</h3><div class="card list">${[['data', 'Datos de Ruby Client', I.dataDir], ['root', 'Juego compartido (versiones, librerías, assets)', I.rootDir], ['profiles', 'Perfiles', I.profilesDir], ['skins', 'Biblioteca local de skins', I.skinsDir], ['logs', 'Registros', I.logsDir]].map(([w, n, p]) => `<div class="it"><div class="tx"><b>${n}</b><span class="tag">${esc(p)}</span></div><button class="btn g s" data-act="openDir" data-what="${w}">Abrir</button></div>`).join('')}</div>
      <h3>Idioma y actualizaciones</h3><div class="card"><div class="row" style="margin:0"><span>Idioma de la interfaz: <b>Español</b></span></div><div class="row" style="margin:10px 0 0"><span>Ruby Client <b>${esc(I.version || '')}</b></span><span class="tag">${esc(S.updateMsg)}</span><button class="btn g s" data-act="checkUpdate">Buscar actualizaciones</button></div></div>
      <h3>Registros</h3><div class="card"><div class="row"><button class="btn g s" data-act="loadLogs">Actualizar</button><button class="btn g s" data-act="copyLogs">Copiar</button><button class="btn g s" data-act="openLogs">Abrir carpeta</button><button class="btn r s" data-act="clearLogs">Borrar</button></div><pre class="log" id="logbox">Pulsa «Actualizar» para ver los registros.</pre></div>
      <h3>Acerca de</h3><div class="card tag">Ruby Client es un launcher comunitario no afiliado a Mojang Studios ni Microsoft. Las cuentas locales no validan licencias oficiales; usalas en mundos propios y servidores que permitan autenticación offline.</div>
     </div></div>`;
  };
  Object.assign(S,{skinAccount:'',skinVariant:'classic',skinBusy:false,skinTab:'skin',skinQuery:'',skinUsername:'',skinLibrary:[],skinLooksList:[],skinDefaults:[],skinDefaultsLoaded:false,skinPreview:null,skinMigratedAccounts:new Set(),skinHeadCache:{},skinThumbCache:{},skinCapeOptions:{},skinCapeOptionsAt:{},skinHistoryRefreshAt:{}});
  let skinRenderGeneration=0;
  const storeSkinLibrary=async()=>{S.skinLibrary=await call('skin:history',{id:S.skinAccount});};
  const storeSkinLooks=async()=>{S.skinLooksList=await call('skin:looks',{id:S.skinAccount});if(!S.skinLooksList.length&&!S.skinMigratedAccounts.has(S.skinAccount)){S.skinMigratedAccounts.add(S.skinAccount);try{const key='xtl.skin.looks.'+S.skinAccount,legacy=JSON.parse(localStorage.getItem(key)||'[]');if(legacy.length){S.skinLooksList=await call('skin:look:migrate',{id:S.skinAccount,looks:legacy});localStorage.removeItem(key);}}catch{}}};
  const storeSkinCapeOptions=async(force=false)=>{const id=S.skinAccount;if(!id)return null;if(!force&&S.skinCapeOptions[id]&&Date.now()-(S.skinCapeOptionsAt[id]||0)<60000)return S.skinCapeOptions[id];const result=await call('skin:cape:options',{id,force});S.skinCapeOptions[id]=result;S.skinCapeOptionsAt[id]=Date.now();const options=result.options||[],active=options.find(x=>x.mode===result.mode&&(result.mode==='none'||x.id===result.activeFile))||options.find(x=>x.active);const skin=S.skins[id];if(skin){skin.officialCape=options.find(x=>x.mode==='official'&&(x.id===result.activeFile||x.active))?.data||null;skin.cape=active?.data||null;skin.capeMode=result.mode;skin.capeFile=result.activeFile||null;}return result;};
  const skinThumbnailCache=new Map();
  const skinThumb=(_key,data,model,cape=null,options={})=>{
    if(!data)return Promise.resolve(null);
    const key=[_key,model,cape?'cape':'-',options.width||0,options.height||0,options.view||'front',options.yaw||0,options.pitch||0].join(':');
    if(skinThumbnailCache.has(key))return skinThumbnailCache.get(key);
    const pending=Skin.thumbnail(data,model,cape,options).catch(error=>{skinThumbnailCache.delete(key);throw error;});
    // Keep the renderer's generated skin images bounded; old thumbnails can be regenerated on demand.
    skinThumbnailCache.set(key,pending);while(skinThumbnailCache.size>96)skinThumbnailCache.delete(skinThumbnailCache.keys().next().value);
    return pending;
  };
  const escSkin=x=>esc(String(x||''));
  const skinDate=x=>{try{return new Date(x).toLocaleDateString('es-CO',{day:'numeric',month:'short',year:'numeric'});}catch{return '';}};
  const skinCard=(x,thumb,action='selectLibrarySkin',index=0)=>`<article class="skin-history-item" style="--skin-delay:${Math.min(index*18,216)}ms"><button class="skin-history-card ${x.current||S.skinPreview?.file===x.id?'current':''}" data-act="${action}" data-file="${escSkin(x.id)}"><span class="skin-history-thumb">${thumb?`<img class="skin-history-image" src="${escSkin(thumb)}" alt="Imagen de ${escSkin(x.name)}">`:'<i class="skin-thumb-placeholder">✦</i>'}</span><b>${escSkin(x.name)}</b><small>${x.model==='SLIM'?'Slim':'Classic'} · ${skinDate(x.created)}</small></button><button class="skin-favorite ${x.favorite?'on':''}" data-act="toggleSkinFavorite" data-file="${escSkin(x.id)}" title="${x.favorite?'Quitar de':'Añadir a'} favoritos" aria-label="${x.favorite?'Quitar de':'Añadir a'} favoritos: ${escSkin(x.name)}">${x.favorite?'★':'☆'}</button><button class="skin-history-remove" data-act="deleteSkinHistory" data-file="${escSkin(x.id)}" title="Eliminar de la biblioteca" aria-label="Eliminar ${escSkin(x.name)}">×</button></article>`;
  views.skins=async()=>{
    const renderId=++skinRenderGeneration,el=$('#skins'),keepSearch=document.activeElement?.dataset?.inp==='skinQuery',searchCaret=keepSearch?document.activeElement.selectionStart:null;Skin.dispose(el);
    if(S.skinActiveSeen!==S.active){S.skinActiveSeen=S.active;S.skinAccount=S.active;S.skinPreview=null;}
    const oldAccount=S.skinAccount,a=S.accounts.find(x=>x.id===S.skinAccount)||S.accounts.find(x=>x.id===S.active)||S.accounts[0];
    if(!a){el.innerHTML='<div class="skin-empty"><span class="eyebrow">Ruby · PERSONALIZACIÓN</span><h1>Tu personaje</h1><p>Agrega o selecciona una cuenta para administrar skins y looks.</p><button class="btn" data-act="goAccounts">Administrar cuentas</button></div>';return;}
    if(oldAccount!==a.id)S.skinVariant=a.skinModel==='SLIM'?'slim':'classic';S.skinAccount=a.id;
    if((!S.skins[a.id]||S.skins[a.id].url!==a.skinUrl)&&X.skinFor)X.skinFor(a);
    if(S.skinTab==='cape'&&a.type==='premium'&&!S.skinCapeOptions[a.id])el.innerHTML='<div class="skin-capes-loading"><span class="eyebrow">CUENTA MICROSOFT</span><b>Cargando tus capas…</b><span>Consultando el perfil de Minecraft.</span><i></i></div>';
    if(!S.skinDefaultsLoaded){S.skinDefaultsLoaded=true;try{S.skinDefaults=await call('skin:defaults');}catch{S.skinDefaults=[];}if(renderId!==skinRenderGeneration)return;}
    const options=S.accounts.map(x=>`<option value="${escSkin(x.id)}" ${x.id===a.id?'selected':''}>${escSkin(x.name)} · ${x.type==='premium'?'Microsoft':'Local'}</option>`).join('');
    const [libraryResult,looksResult]=await Promise.allSettled([storeSkinLibrary(),storeSkinLooks()]);
    if(libraryResult.status==='rejected')S.skinLibrary=[];
    if(looksResult.status==='rejected')S.skinLooksList=[];
    // Keep premium skins fresh without polling on every visit or every couple of minutes.
    // The main process already serves cached official skins and refreshes them in the background.
    if(a.type==='premium'&&Date.now()-(S.skinHistoryRefreshAt[a.id]||0)>900000){S.skinHistoryRefreshAt[a.id]=Date.now();call('skin:refresh',{id:a.id}).then(async()=>{if(S.skinAccount!==a.id||S.view!=='skins')return;await storeSkinLibrary();if(S.skinAccount===a.id&&S.view==='skins')views.skins();}).catch(()=>{});}
    if(S.skinTab==='cape'){try{await storeSkinCapeOptions();}catch(error){S.skinCapeOptions[a.id]={mode:'none',activeFile:null,options:[{mode:'none',id:'',name:'Sin capa',data:null}],error:msg(error)};}}
    if(renderId!==skinRenderGeneration)return;
    const cached=S.skinPreview||S.skins[a.id]||{};
    const library=S.skinLibrary.filter(x=>(x.name+' '+x.model).toLowerCase().includes(S.skinQuery.toLowerCase()));
    const tabs=[['skin','Skin'],['cape','Capa'],['looks','Looks']].map(([k,n])=>`<button class="skin-tab ${S.skinTab===k?'on':''}" data-act="skinTab" data-tab="${k}" aria-pressed="${S.skinTab===k}">${n}</button>`).join('');
    let cardsHtml='',defaultsHtml='',capeCards='';const defaults=S.skinDefaults;
    if(S.skinTab==='skin'){
      const cardsData=await Promise.all(library.map(async x=>({item:x,thumb:await skinThumb('history:'+x.id,x.data,x.model,null,{width:144,height:132,yaw:32,pitch:15})})));
      if(renderId!==skinRenderGeneration)return;
      cardsHtml=cardsData.map(({item,thumb},index)=>skinCard(item,thumb,'selectLibrarySkin',index)).join('');
      defaultsHtml=await Promise.all(defaults.map(async (x,index)=>{const thumb=x.data?await skinThumb('default:'+x.name,x.data,x.model,null,{width:100,height:116,view:'front'}):null;return `<button class="skin-default-card ${S.skinPreview?.name===x.name?'selected':''}" style="--skin-delay:${Math.min(index*18,216)}ms" data-act="useDefaultSkin" data-name="${escSkin(x.name)}" data-model="${x.model}" ${x.data?'':'disabled'}><span class="skin-default-avatar">${thumb?`<img src="${escSkin(thumb)}" alt="Imagen de ${escSkin(x.name)}">`:'<i>▧</i>'}</span><b>${escSkin(x.name)}</b><small>${x.model==='SLIM'?'Slim':'Classic'}</small></button>`;})).then(x=>x.join(''));
      if(renderId!==skinRenderGeneration)return;
    }
    const capeState=S.skinCapeOptions[a.id]||{mode:a.capeMode||'none',activeFile:null,options:[{mode:'none',id:'',name:'Sin capa',data:null}]};
    const hasCape=(capeState.options||[]).some(option=>option.mode!=='none');
    if(S.skinTab==='cape'){
      const capeChoices=(capeState.options||[]).filter(option=>option.mode==='none'||option.mode==='official');
      const publicCape=a.type!=='premium'&&(S.skinPreview?.publicCape||S.skinPreview?.cape||null);
      if(publicCape)capeChoices.push({mode:'preview',id:'public-preview',name:'Capa de vista previa',data:publicCape,selectable:true});
      capeCards=await Promise.all(capeChoices.map(async option=>{
        const isSelected=option.mode==='none'?(a.type==='premium'?capeState.mode==='none':!cached.cape):option.mode==='preview'?!!cached.cape:option.mode===capeState.mode&&option.id===capeState.activeFile;
        const thumb=cached.png?await skinThumb(`cape:${option.mode}:${option.id||a.id}`,cached.png,S.skinPreview?.model||cached.model||S.skinVariant.toUpperCase(),option.data,{width:132,height:148,view:option.mode==='none'?'front':'back'}):null;
        const previewChoice=a.type!=='premium',disabled=option.mode==='official'&&(option.selectable===false||a.type!=='premium');
        const action=previewChoice?'selectCapePreview':'selectCape';
        const state=option.mode==='official'?(isSelected?'Activa en Minecraft':'Vinculada a tu cuenta'):option.mode==='preview'?(isSelected?'Vista previa activa':'Solo vista previa'):(isSelected?'Desactivada':'Sin capa');
        return `<button class="skin-cape-option ${isSelected?'selected':''}" data-act="${action}" data-mode="${escSkin(option.mode)}" data-file="${escSkin(option.id)}" aria-pressed="${isSelected}" ${disabled?'disabled title="La textura de esta capa aún no está disponible"':''}><span class="skin-cape-option-thumb">${thumb?`<img src="${escSkin(thumb)}" alt="">`:'<i>✦</i>'}</span><b>${escSkin(option.name)}</b><small>${state}</small></button>`;
      })).then(items=>items.join(''));
    }
    if(renderId!==skinRenderGeneration)return;
    let work='';
    if(S.skinTab==='skin')work=`<div class="skin-lookup-row"><label class="skin-lookup"><span class="skin-lookup-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10.8" cy="10.8" r="6.5"/><path d="m16 16 4.5 4.5"/></svg></span><input type="search" data-inp="skinUsername" value="${escSkin(S.skinUsername)}" placeholder="Busca un nombre de Minecraft…" maxlength="16" autocomplete="off"><button class="btn g s" data-act="lookupSkin" ${S.skinBusy?'disabled':''}>Buscar</button></label><button class="btn g skin-file-button" data-act="importSkin" ${S.skinBusy?'disabled':''}>↥ <span>Seleccionar PNG</span></button></div>
      <div class="skin-model-row"><div><b>Tipo de modelo</b><small>Classic tiene brazos anchos; Slim usa brazos delgados.</small></div><div class="seg skin-model-switch"><button class="${S.skinVariant==='classic'?'on':''}" data-act="setSkinVariant" data-model="classic" aria-pressed="${S.skinVariant==='classic'}">Classic</button><button class="${S.skinVariant==='slim'?'on':''}" data-act="setSkinVariant" data-model="slim" aria-pressed="${S.skinVariant==='slim'}">Slim</button></div></div>
      <div class="skin-history-heading"><div><h3>Historial</h3><p>Elige una skin guardada para previsualizarla.</p></div><div class="skin-history-tools"><label class="skin-search"><span aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10.8" cy="10.8" r="6.5"/><path d="m16 16 4.5 4.5"/></svg></span><input type="search" data-inp="skinQuery" value="${escSkin(S.skinQuery)}" placeholder="Buscar"></label><button class="btn g s" data-act="clearSkinHistory" ${S.skinLibrary.length?'':'disabled'}>Limpiar</button></div></div><div class="skin-history-grid">${cardsHtml||'<div class="skin-history-empty"><span>＋</span><b>No hay historial</b><small>Importa una skin para empezar</small></div>'}</div>
      <div class="skin-default-heading"><div><h3>Skins predeterminadas</h3><p>Elige una apariencia base de Minecraft.</p></div></div>${defaults.length&&!defaults.some(x=>x.data)?'<p class="skin-note">Instala una versión reciente de Minecraft para cargar las texturas base.</p>':''}<div class="skin-default-grid">${defaultsHtml||'<div class="skin-empty small"><b>No se encontraron texturas base</b><span>Instala una versión reciente de Minecraft para cargar Steve, Alex y los demás.</span></div>'}</div>`;
    else if(S.skinTab==='cape')work=`<div class="skin-section-heading"><div><span class="eyebrow">${a.type==='premium'?'MICROSOFT · COSMÉTICOS':'VISTA PREVIA'}</span><h2>${a.type==='premium'?'Capas de tu cuenta':'Capas y personaje'}</h2><p>${a.type==='premium'?'Elige una capa vinculada para actualizar tu perfil de Minecraft.':'Las capas públicas de la skin buscada aparecen aquí solo como vista previa; una cuenta offline no puede sincronizarlas.'}</p></div><div class="skin-cape-actions">${a.type==='premium'?'<button class="btn g s" data-act="refreshCapes">Actualizar capas</button>':'<button class="btn g s" data-act="skinTab" data-tab="skin">Buscar skin</button>'}</div></div><div class="skin-cape-grid">${capeCards}</div>${a.type==='premium'?(capeState.error?`<p class="skin-note err">${escSkin(capeState.error)}. Inicia sesión de nuevo y actualiza la lista.</p>`:hasCape?'':'<p class="skin-note">No se encontraron capas vinculadas a esta cuenta de Minecraft Java.</p>'):'<p class="skin-note">Una skin pública se puede previsualizar desde cualquier cuenta. Para activar o cambiar capas en el juego se necesita iniciar sesión con Microsoft y tener la capa vinculada.</p>'}<p class="skin-note">${a.type==='premium'?'“Sin capa” desactiva la capa del perfil de Minecraft.':'La previsualización no modifica los datos de la cuenta offline.'}</p>`;
    else {const looks=S.skinLooksList,lookCards=await Promise.all(looks.map(async x=>{const activeCape=(S.skinCapeOptions[a.id]?.options||[]).find(c=>c.mode==='official'&&(c.id===S.skinCapeOptions[a.id]?.activeFile||c.active))?.data||S.skins[a.id]?.cape||null,lookCape=x.capeMode==='local'?x.cape:x.capeMode==='official'?activeCape:null;const thumb=x.data?await skinThumb('look:'+x.id,x.data,x.model,lookCape,{width:112,height:132,view:lookCape?'back':'front'}):null;return `<article class="skin-look-card"><span class="skin-look-avatar">${thumb?`<img src="${escSkin(thumb)}" alt="Imagen de ${escSkin(x.name)}">`:'✦'}</span><div><b>${escSkin(x.name)}</b><small>${x.model==='SLIM'?'Slim':'Classic'} · ${skinDate(x.created)}${lookCape?' · Capa':''}</small><div class="skin-look-actions"><button class="btn s" data-act="applySkinLook" data-look="${escSkin(x.id)}">Previsualizar</button><button class="btn skin-look-sync s" data-act="applySkinLookOfficial" data-look="${escSkin(x.id)}" ${S.skinBusy?'disabled':''}>${a.type==='premium'?'Aplicar en Microsoft':'Aplicar localmente'}</button><button class="btn g s" data-act="deleteSkinLook" data-look="${escSkin(x.id)}">Quitar</button></div></div></article>`;}));if(renderId!==skinRenderGeneration)return;work=`<div class="skin-section-heading"><div><span class="eyebrow">APARIENCIAS GUARDADAS</span><h2>Looks guardados</h2><p>Previsualiza cualquier look o súbelo directamente al perfil Microsoft.</p></div><button class="btn" data-act="saveSkinLook" ${!cached.png?'disabled':''}>Guardar look actual</button></div><div class="skin-looks-grid">${lookCards.join('')||'<div class="skin-empty small"><b>Aún no guardas looks</b><span>Elige una skin y pulsa “Guardar look”.</span></div>'}</div>`;}
    const skinSyncNote=a.type==='premium'
      ? 'La skin oficial se sincroniza con Microsoft. Los looks guardados se quedan en Ruby.'
      : 'Esta skin se guarda en este equipo y se carga en tu cliente. Para que otros jugadores la vean, el servidor debe tener sincronización de skins (por ejemplo, SkinsRestorer).';
    el.innerHTML=`<div class="skin-studio"><section class="skin-workspace"><header class="skin-changer-heading"><div><span class="eyebrow">PERSONALIZACIÓN</span><h1>Skin Studio</h1><p>Previsualiza y administra las skins de ${escSkin(a.name)}.</p></div><div class="skin-changer-actions"><button class="btn g" data-act="openSkinLibrary">Biblioteca</button><button class="btn g" data-act="resetSkin" ${S.skinBusy?'disabled':''}>Restablecer</button><button class="btn skin-apply-top" data-act="applySkin" ${!cached.png||S.skinBusy?'disabled':''}>${S.skinBusy?'Procesando…':a.type==='premium'?'Aplicar en Microsoft':'Aplicar localmente'}</button></div></header><div class="skin-work-card">${work}</div><div class="skin-sync-note ${a.type==='premium'?'premium':'offline'}"><span>${skinSyncNote}</span>${a.type==='premium'?'':'<button class="btn g s" data-act="skinServerGuide">Guía para servidor Fabric</button>'}</div></section><aside class="skin-preview-panel"><div class="skin-preview-tabs">${tabs}</div><div class="skin-preview-stage" id="skin-current" aria-label="Vista previa de la skin"></div><div class="skin-profile-summary"><div class="skin-profile-title"><b>${escSkin(S.skinPreview?.name||a.name)}</b><span class="skin-profile-account-badge">${a.type==='premium'?'Microsoft · Java':'Offline · Local'}</span></div><div class="skin-profile-facts"><span>Modelo <b>${((S.skinPreview?.model||cached.model||S.skinVariant).toLowerCase()==='slim'?'Slim':'Classic')}</b></span><span>Capa <b>${cached.cape?'Activa':'Inactiva'}</b></span></div></div><div class="skin-preview-foot"><span class="skin-live-dot"></span><label class="skin-account-picker" for="skin-account"><span>Cuenta</span><select id="skin-account" data-chg="skinAccount">${options}</select></label><span class="grow"></span></div><button class="btn skin-save-look" data-act="saveSkinLook" ${!cached.png?'disabled':''}>Guardar look en Ruby</button></aside></div>`;
    if(keepSearch){const input=el.querySelector('[data-inp=skinQuery]');input?.focus();if(searchCaret!=null)input?.setSelectionRange(searchCaret,searchCaret);}
    const box=$('#skin-current');if(box){if(cached.png){await Skin.showImage(box,cached.png,S.skinPreview?.model||cached.model||S.skinVariant.toUpperCase(),cached.cape||null,{width:256,height:360,view:S.skinTab==='cape'?'back':'front',alt:'Skin de '+(S.skinPreview?.name||a.name)});}else box.innerHTML='<div class="skin-no-preview"><span>Ruby</span><b>Tu personaje</b><small>Elige una skin para previsualizarla</small></div>'; }
  };
  Object.assign(chg,{skinAccount:async el=>{S.skinAccount=el.value;S.skinPreview=null;const a=S.accounts.find(x=>x.id===el.value);S.skinVariant=a?.skinModel==='SLIM'?'slim':'classic';await X.reloadAccounts();await views.skins();},skinVariant:el=>{S.skinVariant=el.value;views.skins();}});
  Object.assign(inp,{skinQuery:debounce(el=>{S.skinQuery=el.value;views.skins();},220),skinUsername:el=>{S.skinUsername=el.value;}});
  const refreshSkinPreview=async()=>{const k=await call('acc:skin',{id:S.skinAccount}),account=S.accounts.find(x=>x.id===S.skinAccount),url=account?.skinUrl||'refresh:'+Date.now();if(k?.data){S.skins[S.skinAccount]={url,png:k.data,model:k.model,cape:k.cape||null,capeMode:k.capeMode||account?.capeMode||'none',officialCape:k.officialCape||null,head:await Skin.head(k.data,64)};}else if(k?.cape){S.skins[S.skinAccount]={url,png:null,model:k.model,cape:k.cape,capeMode:k.capeMode||account?.capeMode||'none',officialCape:k.officialCape||null,head:null};}else S.skins[S.skinAccount]={url,png:null,model:k?.model||account?.skinModel,cape:null,capeMode:k?.capeMode||account?.capeMode||'none',officialCape:k?.officialCape||null,head:null};S.skinCapeOptionsAt[S.skinAccount]=0;S.skinPreview=null;};
  const applySkinSelection=async k=>{const id=S.skinAccount,result=await call('skin:apply',{id,data:k.png,model:k.model||S.skinVariant.toUpperCase(),name:k.name||'Skin aplicada',file:k.file||null}),ac=await call('acc:list');S.accounts=ac.accounts;S.active=ac.active;const account=S.accounts.find(x=>x.id===id),previous=S.skins[id]||{},cape=previous.cape||null;if(result.applied==='official'){S.skins[id]={...previous,url:account?.skinUrl||previous.url||'',loading:false,png:k.png,model:result.model||account?.skinModel||k.model||S.skinVariant.toUpperCase(),cape,capeMode:previous.capeMode||'none',officialCape:previous.officialCape||null,head:await Skin.head(k.png,64)};S.skinPreview=null;}else if(result.item){S.skins[id]={...previous,url:account?.skinUrl||previous.url||'',loading:false,png:result.item.data,model:result.item.model,cape,capeMode:previous.capeMode||'none',officialCape:previous.officialCape||null,head:await Skin.head(result.item.data,64)};S.skinPreview=null;}await storeSkinLibrary();return result;};
  Object.assign(acts,{
    openSkinLibrary:()=>call('app:open',{what:'skins'}),
    skinServerGuide:()=>call('app:external',{url:'https://skinsrestorer.net/docs/installation/fabric'}),
    skinTab:b=>{S.skinTab=b.dataset.tab;views.skins();},
    refreshCapes:async()=>{try{const result=await call('skin:cape:options',{id:S.skinAccount,force:true});S.skinCapeOptions[S.skinAccount]=result;S.skinCapeOptionsAt[S.skinAccount]=Date.now();await refreshSkinPreview();if(result.error)toast(result.error,'warn',8000);else toast(`Capas actualizadas · ${(result.options||[]).filter(option=>option.mode==='official').length} disponibles.`);}catch(e){toast(msg(e),'err',7000);}views.skins();},
    refreshSkin:async()=>{if(S.skinBusy)return;S.skinBusy=true;try{if(S.accounts.find(a=>a.id===S.skinAccount)?.type==='premium'){await call('skin:refresh',{id:S.skinAccount});S.skinHistoryRefreshAt[S.skinAccount]=Date.now();}await refreshSkinPreview();await storeSkinLibrary();toast('Vista previa e historial actualizados');}catch(e){toast(msg(e),'err');}finally{S.skinBusy=false;views.skins();}},
    lookupSkin:async()=>{if(S.skinBusy)return;S.skinBusy=true;views.skins();try{const x=await call('skin:lookup',{username:S.skinUsername});S.skinPreview={png:x.data,model:x.model,cape:x.cape||null,publicCape:x.cape||null,name:x.name,source:'lookup'};S.skinVariant=x.model==='SLIM'?'slim':'classic';toast('Skin de '+x.name+' cargada para previsualizar.');}catch(e){toast(msg(e),'err',7000);}finally{S.skinBusy=false;views.skins();}},
    importSkin:async()=>{if(S.skinBusy)return;S.skinBusy=true;views.skins();try{const x=await call('skin:import',{id:S.skinAccount,model:S.skinVariant});if(x){S.skinPreview={png:x.data,model:x.model,cape:S.skins[S.skinAccount]?.cape||null,name:x.name,source:'library',file:x.id};await storeSkinLibrary();toast('Skin añadida a la biblioteca. Elige “Aplicar en Microsoft” para sincronizarla.');}}catch(e){toast(msg(e),'err',8000);}finally{S.skinBusy=false;views.skins();}},
    useDefaultSkin:b=>{const x=S.skinDefaults.find(s=>s.name===b.dataset.name);if(!x?.data){toast('Instala una versión reciente de Minecraft para leer esta textura.','warn');return;}S.skinPreview={png:x.data,model:x.model,cape:S.skins[S.skinAccount]?.cape||null,name:x.name,source:'default'};S.skinVariant=x.model==='SLIM'?'slim':'classic';views.skins();},
    setSkinVariant:async b=>{S.skinVariant=b.dataset.model;try{const model=await call('skin:model',{id:S.skinAccount,model:S.skinVariant}),normalized=model==='SLIM'?'slim':'classic';S.skinVariant=normalized;if(S.skinPreview)S.skinPreview.model=model;const account=S.accounts.find(x=>x.id===S.skinAccount);if(account)account.skinModel=model;if(S.skins[S.skinAccount])S.skins[S.skinAccount].model=model;if(normalized!==b.dataset.model)toast('Las skins antiguas de 64 × 32 usan el modelo Classic.','warn');}catch(e){toast(msg(e),'err');}views.skins();},
    selectLibrarySkin:b=>{const x=S.skinLibrary.find(k=>k.id===b.dataset.file);if(!x)return;S.skinPreview={png:x.data,model:x.model,cape:S.skins[S.skinAccount]?.cape||null,name:x.name,source:'library',file:x.id};S.skinVariant=x.model==='SLIM'?'slim':'classic';views.skins();},
    deleteSkinHistory:async b=>{try{await call('skin:history:delete',{id:S.skinAccount,file:b.dataset.file});delete S.skinHeadCache[b.dataset.file];if(S.skinPreview?.file===b.dataset.file)S.skinPreview=null;await X.reloadAccounts();await Promise.all([storeSkinLibrary(),storeSkinLooks()]);views.skins();toast('Skin eliminada de la biblioteca.');}catch(e){toast(msg(e),'err');}},
    clearSkinHistory:async()=>{if(!S.skinLibrary.length)return;if(!await askConfirm({message:`¿Limpiar las skins guardadas de ${S.accounts.find(x=>x.id===S.skinAccount)?.name||'esta cuenta'}? La skin que está seleccionada se conserva; se quitarán los looks que dependan de las demás.`,title:'Limpiar biblioteca',confirmLabel:'Limpiar',danger:true}))return;try{const id=S.skinAccount,removed=new Set();for(let page=0;page<100;page++){const batch=await call('skin:history',{id}),discard=batch.filter(item=>!item.current);if(!discard.length)break;for(const item of discard){await call('skin:history:delete',{id,file:item.id});removed.add(item.id);delete S.skinHeadCache[item.id];}}if(S.skinPreview?.file&&removed.has(S.skinPreview.file))S.skinPreview=null;await Promise.all([storeSkinLibrary(),storeSkinLooks()]);views.skins();toast('Historial limpiado; se conservó la skin seleccionada.');}catch(e){toast(msg(e),'err',8000);}},
    toggleSkinFavorite:async b=>{try{await call('skin:history:favorite',{id:S.skinAccount,file:b.dataset.file});await storeSkinLibrary();views.skins();}catch(e){toast(msg(e),'err');}},
    applySkin:async()=>{const k=S.skinPreview||S.skins[S.skinAccount];if(!k?.png){toast('Primero elige o importa una skin.','warn');return;}if(S.skinBusy)return;S.skinBusy=true;views.skins();try{const result=await applySkinSelection(k);toast(result.applied==='official'?(result.confirmed?'Skin sincronizada y confirmada en tu perfil oficial de Minecraft.':'Microsoft recibió la skin, pero aún no se pudo confirmar el perfil. Espera unos segundos y actualiza la vista.'):'Skin local guardada y preparada en Ruby. Para que otros la vean, el servidor debe permitir skins offline con un mod o plugin de sincronización.','warn',9000);}catch(e){toast(msg(e),'err',9000);}finally{S.skinBusy=false;views.skins();}},
    resetSkin:async()=>{if(S.skinBusy)return;S.skinBusy=true;views.skins();try{await call('skin:reset',{id:S.skinAccount});await X.reloadAccounts();await refreshSkinPreview();toast('Skin restablecida a la predeterminada.');}catch(e){toast(msg(e),'err',9000);}finally{S.skinBusy=false;views.skins();}},
    selectCape:async b=>{try{const id=S.skinAccount,mode=b.dataset.mode,state=await call('skin:cape:select',{id,mode,file:b.dataset.file||null});await X.reloadAccounts();const options=await storeSkinCapeOptions(true),active=(options?.options||[]).find(option=>option.mode===options.mode&&(options.mode==='none'||option.id===options.activeFile));if(S.skinPreview){S.skinPreview.cape=active?.data||null;S.skinPreview.capeMode=options?.mode||'none';}if(S.skins[id]){S.skins[id].cape=active?.data||state?.cape||null;S.skins[id].capeMode=options?.mode||mode;S.skins[id].capeFile=options?.activeFile||null;S.skins[id].officialCape=(options?.options||[]).find(option=>option.mode==='official'&&option.active)?.data||active?.data||null;}toast(mode==='none'?'Capa desactivada en Microsoft.':'Capa activada en tu cuenta Microsoft.');}catch(e){toast(msg(e),'err',8000);}views.skins();},
    selectCapePreview:b=>{if(S.accounts.find(x=>x.id===S.skinAccount)?.type==='premium')return;const preview=S.skinPreview;if(!preview)return;if(b.dataset.mode==='none')preview.cape=null;else if(b.dataset.mode==='preview')preview.cape=preview.publicCape||null;views.skins();},
    clearCape:async()=>{try{await call('skin:cape:clear',{id:S.skinAccount});S.skinCapeOptionsAt[S.skinAccount]=0;await X.reloadAccounts();await refreshSkinPreview();await storeSkinCapeOptions(true);toast('Capa desactivada.');}catch(e){toast(msg(e),'err');}views.skins();},
    saveSkinLook:async()=>{const k=S.skinPreview||S.skins[S.skinAccount];if(!k?.png){toast('Primero elige o carga una skin.','warn');return;}const name=await askText({title:'Guardar look en Ruby',label:'Nombre de esta apariencia',value:'Mi look',placeholder:'Por ejemplo, Supervivencia',submitLabel:'Guardar en Ruby',maxLength:40});if(!name)return;try{await call('skin:save',{id:S.skinAccount,data:k.png,cape:k.cape||null,model:k.model||S.skinVariant.toUpperCase(),name:name.trim().slice(0,40)});await storeSkinLooks();S.skinTab='looks';views.skins();toast('Look guardado solo en Ruby. Para cambiar tu cuenta Microsoft, pulsa “Aplicar en Microsoft”.');}catch(e){toast(msg(e),'err',8000);}},
    applySkinLook:async b=>{try{const x=await call('skin:look:apply',{id:S.skinAccount,lookId:b.dataset.look});S.skinVariant=x.model==='SLIM'?'slim':'classic';const capeState=await storeSkinCapeOptions(true),officialCape=(capeState.options||[]).find(c=>c.mode==='official'&&(c.id===capeState.activeFile||c.active))?.data||null;S.skinPreview={png:x.data,model:x.model,cape:x.capeMode==='official'?officialCape:null,capeMode:x.capeMode||'none',name:x.name,source:'look',file:x.skinFile};views.skins();toast(S.accounts.find(a=>a.id===S.skinAccount)?.type==='premium'?'Look cargado para previsualizar. Pulsa “Aplicar en Microsoft” para sincronizarlo con tu cuenta oficial.':'Look cargado para previsualizar. Pulsa “Aplicar localmente” para usarlo en Ruby.');}catch(e){toast(msg(e),'err');}},
    applySkinLookOfficial:async b=>{if(S.skinBusy)return;S.skinBusy=true;views.skins();try{const x=await call('skin:look:apply',{id:S.skinAccount,lookId:b.dataset.look}),capeState=await storeSkinCapeOptions(true),officialCape=(capeState.options||[]).find(c=>c.mode==='official'&&(c.id===capeState.activeFile||c.active))?.data||null;S.skinVariant=x.model==='SLIM'?'slim':'classic';const preview={png:x.data,model:x.model,cape:x.capeMode==='official'?officialCape:null,capeMode:x.capeMode||'none',name:x.name,source:'look',file:x.skinFile};S.skinPreview=preview;const result=await applySkinSelection(preview);toast(result.confirmed?'Look sincronizado y confirmado en tu perfil oficial de Minecraft.':'Microsoft recibió el look, pero aún no se pudo confirmar el perfil. Espera unos segundos y actualiza la vista.');}catch(e){toast(msg(e),'err',9000);}finally{S.skinBusy=false;views.skins();}},
    deleteSkinLook:async b=>{try{await call('skin:look:delete',{id:S.skinAccount,lookId:b.dataset.look});await storeSkinLooks();views.skins();toast('Look eliminado.');}catch(e){toast(msg(e),'err');}}
  });
  const save = async p => { await call('settings:set', p); await X.reloadSettings(); };
  Object.assign(inp, { ramLbl: el => { $('#ramv').textContent = mb(+el.value); } });
  Object.assign(chg, {
    ram: async el => { await save({ ram: +el.value, ramAuto: false }); toast('Memoria manual: ' + mb(+el.value), 'ok', 1800); views.settings(); },
    ramAuto: async el => { await save({ ramAuto: el.checked }); views.settings(); toast(el.checked ? 'RAM automática por instancia' : 'RAM manual activada'); },
    javaDef: async el => { await save({ java: el.value }); toast('Java guardado', 'ok', 1500); },
    resW: el => save({ resW: +el.value }), resH: el => save({ resH: +el.value }), accent: el => save({ accent: el.value }), jvmPreset: el => save({ jvmPreset: el.checked }), motion: el => save({ motion: el.checked })
  });
  const logText = () => S.logs.join('\n');
  const paintLogs = () => { const b = $('#logbox'); if (b) { b.textContent = logText() || 'Sin registros todavía.'; b.scrollTop = b.scrollHeight; } };
  Object.assign(acts, {
    detectRam: async () => { await save({ ramAuto: true }); toast('RAM automática activada. Cada instancia se ajustará a sus mods.'); views.settings(); },
    pickJavaGlobal: async () => { const f = await call('java:pick'); if (f) { await save({ java: f }); toast('Java seleccionado'); views.settings(); } },
    installJava: async b => { b.disabled = true; b.textContent = 'Instalando…'; try { S.java = await call('java:install', { major: +b.dataset.major }); toast('Java instalado'); } catch (e) { toast(msg(e), 'err', 9000); } views.settings(); },
    setAccent: async b => { await save({ accent: b.dataset.v }); views.settings(); },
    openDir: b => call('app:open', { what: b.dataset.what }), openLogs: () => call('app:open', { what: 'logs' }),
    loadLogs: async () => { S.logs = await call('log:tail'); paintLogs(); },
    copyLogs: async () => { await navigator.clipboard.writeText(logText()); toast('Registros copiados'); },
    clearLogs: async () => { if (await askConfirm({message:'¿Borrar todos los registros?',title:'Eliminar registros',confirmLabel:'Eliminar',danger:true})) { await call('log:clear'); S.logs = []; paintLogs(); toast('Registros borrados'); } }
  });
  api.on('log:line', l => { S.logs.push(l); if (S.logs.length > 500) S.logs.shift(); if (S.view === 'settings') paintLogs(); });
  const idleStatus = d => { if (S.play.phase !== 'idle') return; const s = $('#state'); s.className = 'pill acc'; s.innerHTML = '<i class="dot"></i>' + esc(String(d.label || '').slice(0, 56) + (d.total ? ` ${d.cur}/${d.total}` : '')); clearTimeout(X._tt); X._tt = setTimeout(X.paintPlay, 2500); };
  api.on('task', idleStatus); api.on('progress', idleStatus);

  /* ---------- eventos globales: todo botón y campo pasa por aquí ---------- */
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return; const f = acts[b.dataset.act];
    if (!f) { toast('Acción no implementada: ' + b.dataset.act, 'err'); return; }
    Promise.resolve().then(() => f(b, e)).catch(err => toast(msg(err), 'err', 8000));
  });
  const setPath = (o, p, v) => { const k = p.split('.'); let t = o; for (let i = 0; i < k.length - 1; i++) t = t[k[i]]; t[k[k.length - 1]] = v; };
  const val = t => t.type === 'checkbox' ? t.checked : (t.type === 'number' || t.type === 'range') ? +t.value : t.value;
  for (const ev of ['input', 'change']) document.addEventListener(ev, e => {
    const t = e.target; if (!t || !t.dataset) return; const run = (map, key) => { const f = map[key]; if (f) Promise.resolve().then(() => f(t)).catch(err => toast(msg(err), 'err', 8000)); else toast('Acción no implementada: ' + key, 'err'); };
    if (t.dataset.bind && S.editor) { setPath(S, t.dataset.bind, val(t)); if (t.dataset.after) run(chg, t.dataset.after); }
    if (ev === 'input' && t.dataset.inp) run(inp, t.dataset.inp);
    if (ev === 'change' && t.dataset.chg) run(chg, t.dataset.chg);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && S.editor) { S.editor = null; X.renderEditor(); }
    else if (e.key === 'Escape' && !$('#modal')?.hidden) acts.closeClientDialog?.();
    else if (e.key === 'Escape' && S.clientMenu) $('#top-brand')?.click();
    if (e.key === 'Enter' && e.target?.dataset?.inp === 'skinUsername' && S.view === 'skins') { e.preventDefault(); acts.lookupSkin(); }
  });

  /* ---------- inicio ---------- */
  (async () => {
    const results = await Promise.allSettled([X.reloadSettings(), X.reloadAccounts(), X.reloadProfiles(), call('app:info').then(i => { S.info = i; })]);
    const startupErrors = results.filter(result => result.status === 'rejected');
    $('#ver').textContent = 'v' + (S.info.version || '');
    if (S.profiles.length && !S.profiles.some(p => p.id === S.settings.activeProfile)) {
      const first = S.profiles[0];
      try { await call('settings:set', { activeProfile: first.id }); await X.reloadSettings(); }
      catch { startupErrors.push({ status: 'rejected' }); }
    }
    // Let account skins finish after startup and repaint Home instead of
    // getting stranded on its loading placeholder.
    S.booted = true;
    api.startupReady?.();
    X.go('home');
    call('play:state').then(playing => { if (playing) { S.play.phase = 'running'; X.render(); } }).catch(() => {});
    if (startupErrors.length) toast('Ruby abrió, pero algunos datos locales no pudieron cargarse. Puedes volver a intentarlo desde la sección correspondiente.', 'warn', 7000);
  })();
})();
