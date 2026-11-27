// Galería local de capturas de Minecraft en el directorio global y en cada perfil.
(() => {
  const { S, call, views, acts, chg, inp } = X;
  const state = { items: [], query: '', source: 'all', loading: false, visible: 48, generation: 0, selected: null };
  const formatSize = bytes => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  const formatDate = time => Number.isFinite(Number(time)) ? new Date(Number(time)).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : 'Fecha desconocida';
  const normalized = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  function filtered() {
    const query = normalized(state.query);
    return state.items.filter(item => (state.source === 'all' || item.sourceId === state.source) &&
      (!query || normalized(`${item.name} ${item.sourceName}`).includes(query)));
  }

  function card(item) {
    return `<article class="capture-card" role="listitem" data-id="${esc(item.id)}">
      <button class="capture-view" data-act="previewCapture" data-id="${esc(item.id)}" aria-label="Ver ${esc(item.name)}">
        <span class="capture-image"><img class="capture-thumb" src="${esc(item.url)}" alt="Vista previa de ${esc(item.name)}" loading="lazy" decoding="async"><span class="capture-thumb-fallback">▧</span></span>
      </button>
      <div class="capture-copy"><b title="${esc(item.name)}">${esc(item.name)}</b><span>${esc(item.sourceName)}</span><small>${formatDate(item.modified)} · ${formatSize(item.bytes)}</small></div>
      <div class="capture-actions"><button class="btn g s" data-act="previewCapture" data-id="${esc(item.id)}">Ver</button><button class="btn g s" data-act="revealCapture" data-id="${esc(item.id)}" title="Mostrar en el Explorador">Ubicación</button><button class="btn r s" data-act="deleteCapture" data-id="${esc(item.id)}" aria-label="Eliminar ${esc(item.name)}">Eliminar</button></div>
    </article>`;
  }

  function draw() {
    const root = $('#screenshots'); if (!root) return;
    const allSources = [...new Map(state.items.map(item => [item.sourceId, item.sourceName])).entries()];
    const items = filtered(), shown = items.slice(0, state.visible);
    root.innerHTML = `<div class="capture-heading"><div><span class="eyebrow">BIBLIOTECA LOCAL</span><h1>Capturas</h1><p>Imágenes de Minecraft de la carpeta global y todas tus instancias.</p></div><span class="pill capture-count">${state.items.length} ${state.items.length === 1 ? 'captura' : 'capturas'}</span></div>
      <div class="capture-toolbar"><label class="capture-search">${ic('search')}<input type="search" id="capture-query" data-inp="captureQuery" placeholder="Buscar por nombre o instancia…" value="${esc(state.query)}" aria-label="Buscar capturas"></label>
        <select data-chg="captureSource" aria-label="Filtrar por instancia"><option value="all">Todas las ubicaciones</option>${allSources.map(([id, name]) => `<option value="${esc(id)}" ${state.source === id ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select>
        <button class="btn g s" data-act="refreshCaptures" ${state.loading ? 'disabled' : ''}>${state.loading ? 'Actualizando…' : 'Actualizar'}</button><button class="btn s" data-act="openCaptureFolder">Abrir carpeta</button></div>
      ${state.loading && !state.items.length ? '<div class="capture-empty"><span class="capture-loader"></span><b>Buscando capturas…</b></div>' : items.length ? `<div class="capture-summary">${items.length} ${items.length === 1 ? 'resultado' : 'resultados'}${state.source === 'all' ? ' · ordenadas por fecha' : ''}</div><div class="capture-grid" role="list">${shown.map(card).join('')}</div>${shown.length < items.length ? `<div class="capture-more"><button class="btn g" data-act="moreCaptures">Cargar más · ${items.length - shown.length} restantes</button></div>` : ''}` : `<div class="capture-empty"><span class="capture-empty-icon">▧</span><b>${state.query || state.source !== 'all' ? 'No hay resultados' : 'Aún no hay capturas'}</b><span>${state.query || state.source !== 'all' ? 'Prueba otra búsqueda o ubicación.' : 'Las capturas de Minecraft aparecerán aquí al guardarlas. Ruby revisa la carpeta global, las instancias y la carpeta estándar de Minecraft.'}</span><button class="btn g s" data-act="openCaptureFolder">Abrir carpeta de Minecraft</button></div>`}`;
  }

  async function refresh() {
    const generation = ++state.generation;
    state.loading = true; draw();
    try {
      const rows = await call('screenshot:list');
      if (generation !== state.generation) return;
      state.items = Array.isArray(rows) ? rows : [];
      if (state.source !== 'all' && !state.items.some(item => item.sourceId === state.source)) state.source = 'all';
      state.visible = 48;
    } catch (error) { if (generation === state.generation) toast(msg(error), 'err', 8000); }
    finally { if (generation === state.generation) { state.loading = false; draw(); } }
  }

  views.screenshots = refresh;
  Object.assign(chg, { captureSource: element => { state.source = element.value; state.visible = 48; draw(); } });
  Object.assign(inp, { captureQuery: debounce(element => {
    state.query = element.value; state.visible = 48;
    const position = element.selectionStart; draw();
    const input = $('#capture-query'); input?.focus(); input?.setSelectionRange(position, position);
  }, 120) });

  function closePreview() {
    const modal = $('#modal'); if (!modal) return;
    modal.hidden = true; modal.replaceChildren(); modal.onclick = null; state.selected = null;
  }
  function preview(id) {
    const item = state.items.find(entry => entry.id === id); if (!item) return toast('Actualiza la galería para volver a cargar esa captura.', 'warn');
    const modal = $('#modal'); if (!modal) return;
    state.selected = id;
    modal.innerHTML = `<article class="dlg capture-preview" role="dialog" aria-modal="true" aria-label="${esc(item.name)}"><header class="capture-preview-head"><div><b>${esc(item.name)}</b><small>${esc(item.sourceName)} · ${formatDate(item.modified)} · ${formatSize(item.bytes)}</small></div><button class="btn g s" data-act="closeCapturePreview" aria-label="Cerrar vista previa">✕</button></header><img src="${esc(item.url)}" alt="${esc(item.name)}"><footer><button class="btn g s" data-act="revealCapture" data-id="${esc(item.id)}">Mostrar ubicación</button><button class="btn r s" data-act="deleteCapture" data-id="${esc(item.id)}">Eliminar captura</button></footer></article>`;
    modal.hidden = false; modal.onclick = event => { if (event.target === modal) closePreview(); };
    $('[data-act="closeCapturePreview"]', modal)?.focus();
  }

  Object.assign(acts, {
    refreshCaptures: refresh,
    moreCaptures: () => { state.visible += 48; draw(); },
    openCaptureFolder: async () => { await call('screenshot:folder'); },
    previewCapture: button => preview(button.dataset.id),
    closeCapturePreview: closePreview,
    revealCapture: async button => { await call('screenshot:reveal', { id: button.dataset.id }); },
    deleteCapture: async button => {
      const item = state.items.find(entry => entry.id === button.dataset.id); if (!item) return;
      const wasPreviewing = state.selected === item.id, modal = $('#modal'); if (modal) modal.onclick = null;
      if (!await askConfirm({ title: 'Eliminar captura', message: `¿Eliminar permanentemente “${item.name}”?`, confirmLabel: 'Eliminar', danger: true })) {
        if (wasPreviewing) { state.selected = null; draw(); }
        return;
      }
      try {
        await call('screenshot:remove', { id: item.id });
        state.items = state.items.filter(entry => entry.id !== item.id);
        if (state.selected === item.id) closePreview();
        draw(); toast('Captura eliminada.');
      } catch (error) { toast(msg(error), 'err', 8000); }
    }
  });

  document.addEventListener('load', event => {
    const image = event.target;
    if (image?.classList?.contains('capture-thumb')) image.classList.add('capture-thumb-loaded');
  }, true);
  document.addEventListener('error', event => {
    const image = event.target;
    if (image?.classList?.contains('capture-thumb')) image.classList.add('capture-thumb-failed');
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && state.selected) { state.selected = null; const modal = $('#modal'); if (modal) modal.onclick = null; }
  });
})();
