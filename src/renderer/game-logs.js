(() => {
  const api = window.api, box = document.getElementById('logs-content');
  const lines = []; let file = '', query = '', renderTimer = 0, source = 'game';
  const setStatus = (label, error = false) => { const el = document.getElementById('logs-status'); el.classList.toggle('error', error); el.lastChild.textContent = ' ' + label; };
  const redact = value => String(value).replace(/(--accessToken(?:=|\s+))\S+/gi, '$1[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED JWT]')
    .replace(/((?:access[_-]?token|refresh[_-]?token)\s*[:=]\s*["']?)[^\s,"']+/gi, '$1[REDACTED]');
  const render = () => {
    const follow = document.getElementById('logs-follow').checked, bottom = box.scrollHeight - box.scrollTop - box.clientHeight < 45;
    const filtered = query ? lines.filter(x => x.toLowerCase().includes(query.toLowerCase())) : lines;
    box.replaceChildren();
    if (!filtered.length) { const empty = document.createElement('div'); empty.className = 'logs-empty'; empty.textContent = query ? 'No hay líneas que coincidan con la búsqueda.' : source === 'game' ? 'No hay registros de Minecraft todavía. Inicia una instancia para crear su registro.' : 'El launcher todavía no ha escrito registros.'; box.append(empty); }
    else { const frag = document.createDocumentFragment(); for (const [i, raw] of filtered.entries()) { const line = document.createElement('div'); const error = /\/ERROR\]:|\[ERROR\]|^ERROR DE INICIO|^DIAGNÓSTICO DE CIERRE|^Código de salida:.*(?:0xC0000005|[1-9]\d*)|\b(?:EISDIR|EEXIST|ENOENT|EACCES):|\b0xC0000005\b|^Caused by:|^Exception in thread/i.test(raw); const warn = /\/WARN\]:|\[(?:WARN|WARNING)\]|^WARNING:/i.test(raw); line.className = 'log-line' + (error ? ' error' : warn ? ' warn' : /^Ruby |^Inicio del intento|^ID de instancia|^Servidor:|^Java:|^Memoria:|^Modo de inicio|^Ruby SAFE START/.test(raw) ? ' meta' : ''); line.textContent = String(i + 1).padStart(4, '0') + '  ' + redact(raw); frag.append(line); } box.append(frag); }
    document.getElementById('logs-count').textContent = filtered.length.toLocaleString('es') + ' líneas';
    document.getElementById('logs-file').textContent = file || 'Esperando la ruta del registro';
    if (follow && bottom) box.scrollTop = box.scrollHeight;
  };
  const queueRender = () => { if (document.hidden || renderTimer) return; renderTimer = setTimeout(() => { renderTimer = 0; if (!document.hidden) render(); }, 140); };
  let refreshId = 0;
  const refresh = async () => {
    const id = ++refreshId;
    try {
      const data = await api.invoke('logs:session'); if (id !== refreshId) return;
      const r = source === 'game' ? data.game : { file: data.launcherFile, lines: data.launcherLines }, next = (r.lines || []).map(redact), nextFile = r.file || '';
      const changed = file !== nextFile || lines.length !== next.length || lines[lines.length - 1] !== next[next.length - 1];
      file = nextFile; if (changed) { lines.splice(0, lines.length, ...next); render(); }
      document.getElementById('logs-subtitle').textContent = source === 'game' ? 'Registro de la última instancia; se actualiza mientras juegas.' : 'Registro interno del launcher, con fallos de instalación y sus trazas.';
      if (source === 'game') {
        const status = data.gameStatus || {}, failed = !!status.lastError || (data.game?.lines || []).some(line => /ERROR DE INICIO|DIAGNÓSTICO DE CIERRE/i.test(line));
        setStatus(status.playing ? 'En ejecución' : failed ? 'Cierre con error' : lines.length ? 'Última sesión' : 'Sin sesión', !status.playing && failed);
      }
    } catch (e) { document.getElementById('logs-subtitle').textContent = 'No se pudieron cargar los registros: ' + e.message; }
  };
  document.getElementById('logs-refresh').addEventListener('click', refresh);
  document.getElementById('logs-folder').addEventListener('click', () => api.invoke('app:open', { what: 'logs' }));
  document.getElementById('logs-copy').addEventListener('click', async e => { try { await navigator.clipboard.writeText([file, '', ...lines.map(redact)].join('\n')); e.currentTarget.textContent = 'Copiado'; } catch { e.currentTarget.textContent = 'Error al copiar'; } setTimeout(() => e.currentTarget.textContent = 'Copiar', 1400); });
  document.getElementById('logs-follow').addEventListener('change', render);
  document.querySelectorAll('[data-source]').forEach(b => b.addEventListener('click', () => { source = b.dataset.source; document.querySelectorAll('[data-source]').forEach(x => x.classList.toggle('on', x === b)); file = ''; lines.splice(0); render(); refresh(); }));
  api.on('game:logs:refresh', refresh);
  api.on('game:log-line', line => { if (source !== 'game') return; lines.push(redact(line)); if (lines.length > 2500) lines.splice(0, lines.length - 2500); queueRender(); });
  api.on('game:log-lines', batch => { if (source !== 'game' || !Array.isArray(batch)) return; for (const line of batch) lines.push(redact(line)); if (lines.length > 2500) lines.splice(0, lines.length - 2500); queueRender(); });
  api.on('play:step', d => { setStatus(d.label || 'Iniciando'); document.getElementById('logs-subtitle').textContent = 'Preparación de instancia en curso'; });
  api.on('play:running', () => { setStatus('En ejecución'); document.getElementById('logs-subtitle').textContent = 'Esta ventana sigue los mensajes de la sesión actual.'; refresh(); });
  api.on('play:error', d => { setStatus('Error al iniciar', true); document.getElementById('logs-subtitle').textContent = d.message || 'Revisa las últimas líneas del registro.'; refresh(); });
  api.on('play:closed', d => { setStatus(d.crashed ? 'Cierre inesperado' : 'Sesión finalizada', !!d.crashed); document.getElementById('logs-subtitle').textContent = d.crashed ? 'Minecraft se cerró con error. La traza queda guardada en este archivo.' : 'La sesión terminó correctamente.'; refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); refresh(); } }, { passive: true });
  api.on('log:line', l => { if (source === 'launcher') { lines.push(redact(l)); if (lines.length > 2500) lines.splice(0, lines.length - 2500); queueRender(); } });
  document.getElementById('logs-search')?.addEventListener('input', e => { query = e.target.value; render(); });
  refresh();
})();
