const fs = require('fs'), path = require('path');
const { json, download, hashFile, pool, safeJoin, UA } = require('./net');
const { inspect: inspectMrpack, extractOverrides } = require('./mrpack-archive');
const MR = 'https://api.modrinth.com/v2', Q = a => encodeURIComponent(JSON.stringify(a));
const FABRIC_API_PROJECT = 'P7dR8mSH';
const DIRS = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks' };
const LOADER_CATEGORIES = new Set(['fabric', 'forge', 'neoforge', 'quilt', 'liteloader', 'modloader', 'rift', 'canvas']);
const PACK_LOADERS = [['fabric-loader', 'fabric'], ['quilt-loader', 'quilt'], ['neoforge', 'neoforge'], ['forge', 'forge']];
module.exports = function makeModrinth({ paths, profiles, versions, java, log, catalog }) {
  const loadersFor = l => l === 'quilt' ? ['quilt', 'fabric'] : [l];
  const loaderPreference = l => l === 'quilt' ? [['quilt'], ['fabric']] : [l && l !== 'vanilla' ? [l] : null];
  const catCache = {}, searchCache = new Map(), searchPending = new Map(), projectVersionCache = new Map(), projectVersionPending = new Map();

  async function search({ q, type = 'mod', mc, loader, category, sort = 'relevance', offset = 0 }) {
    const args = { q: String(q || '').trim(), type, mc: mc || '', loader: loader || '', category: category || '', sort, offset: Math.max(0, Number(offset) | 0) };
    const cacheKey = JSON.stringify(args), now = Date.now(), cached = searchCache.get(cacheKey);
    if (cached && cached.expiresAt > now) { searchCache.delete(cacheKey); searchCache.set(cacheKey, cached); return cached.value; }
    if (cached && cached.staleUntil <= now) searchCache.delete(cacheKey);
    if (searchPending.has(cacheKey)) return searchPending.get(cacheKey);
    const f = [[`project_type:${type}`]];
    if (mc) f.push([`versions:${mc}`]);
    if (type === 'mod' && loader && loader !== 'vanilla') f.push(loadersFor(loader).map(l => `categories:${l}`));
    if (type === 'modpack' && loader && loader !== 'all') f.push([`categories:${loader}`]);
    if (category) f.push([`categories:${category}`]);
    const pending = (async () => {
      try {
        const r = await json(`${MR}/search?limit=24&offset=${args.offset}&index=${encodeURIComponent(sort)}&query=${encodeURIComponent(args.q)}&facets=${encodeURIComponent(JSON.stringify(f))}`, { timeoutMs: 8000, attempts: 1 });
        // Loader tags are already represented by the active filter in the UI;
        // remove them from project categories so chips stay useful and unique.
        const value = { total: r.total_hits, hits: r.hits.map(h => ({ id: h.project_id, slug: h.slug, title: h.title, desc: h.description, icon: h.icon_url, dl: h.downloads, author: h.author, cats: (h.display_categories || h.categories || []).filter(category => !LOADER_CATEGORIES.has(String(category).toLowerCase())).slice(0, 3) })) };
        const savedAt = Date.now();
        searchCache.set(cacheKey, { value, expiresAt: savedAt + 45_000, staleUntil: savedAt + 10 * 60_000 });
        while (searchCache.size > 80) searchCache.delete(searchCache.keys().next().value);
        return value;
      } catch (error) {
        if (cached && cached.staleUntil > Date.now()) {
          log.warn(`Modrinth no respondió; se muestran resultados recientes de la búsqueda: ${error.message}`);
          return { ...cached.value, stale: true };
        }
        throw error;
      }
    })();
    searchPending.set(cacheKey, pending);
    try { return await pending; } finally { searchPending.delete(cacheKey); }
  }
  async function categories(type) {
    if (!catCache.all) catCache.all = await json(`${MR}/tag/category`, { timeoutMs: 8000, attempts: 1 });
    return catCache.all.filter(c => c.project_type === type && ['categories', 'features'].includes(c.header)).map(c => c.name);
  }
  async function projectVersions(id, mc, loaders) {
    const key = JSON.stringify([String(id), mc || '', loaders || []]), cached = projectVersionCache.get(key), now = Date.now();
    if (cached && cached.expiresAt > now) return cached.value;
    if (cached) projectVersionCache.delete(key);
    if (projectVersionPending.has(key)) return projectVersionPending.get(key);
    const qs = ['include_changelog=false'];
    if (loaders?.length) qs.push('loaders=' + Q(loaders));
    if (mc) qs.push('game_versions=' + Q([mc]));
    const pending = json(`${MR}/project/${encodeURIComponent(id)}/version?${qs.join('&')}`, { timeoutMs: 8000, attempts: 1 }).then(value => {
      projectVersionCache.set(key, { value, expiresAt: Date.now() + 5 * 60_000 });
      while (projectVersionCache.size > 240) projectVersionCache.delete(projectVersionCache.keys().next().value);
      return value;
    });
    projectVersionPending.set(key, pending);
    try { return await pending; } finally { projectVersionPending.delete(key); }
  }
  async function pickVersion(id, { mc, loaders }) {
    const groups = Array.isArray(loaders?.[0]) ? loaders : [loaders];
    const available = [];
    for (const group of groups) {
      const versions = await projectVersions(id, mc, group);
      available.push(...versions);
      // On Quilt, prefer a build explicitly tagged for Quilt. Fabric fallback
      // is considered only when no compatible Quilt release exists.
      if (versions.some(v => v.version_type === 'release')) break;
    }
    // Prefer a stable build when the project has one for this exact game/loader.
    // A newer preview may be incompatible with adjacent render mods such as Iris.
    return available.find(v => v.version_type === 'release') || available.find(v => v.version_type === 'beta') || available.find(v => v.version_type === 'alpha') || available[0] || null;
  }
  const primary = v => v.files.find(f => f.primary) || v.files[0];
  const catalogFile = id => path.join(profiles.dir(id), 'mods-catalog.json'), catalogLoads = new Map();
  const readCatalogIndex = id => { try { const data = JSON.parse(fs.readFileSync(catalogFile(id), 'utf8')); return data && data.files && typeof data.files === 'object' ? data.files : {}; } catch { return {}; } };
  function writeCatalogIndex(id, files) { const target = catalogFile(id), temp = target + '.tmp'; fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(temp, JSON.stringify({ version: 1, files }, null, 1)); try { fs.renameSync(temp, target); } catch { fs.writeFileSync(target, JSON.stringify({ version: 1, files }, null, 1)); fs.rmSync(temp, { force: true }); } }
  const catalogProjects = row => {
    const projects = Array.isArray(row?.projects) ? row.projects.slice() : [];
    if (row?.projectId) {
      const association = { provider: row.provider || 'modrinth', projectId: String(row.projectId), title: row.title || '', icon: row.icon || '' };
      if (!projects.some(item => item.provider === association.provider && String(item.projectId) === association.projectId)) projects.push(association);
    }
    return projects;
  };
  const hasCatalogProject = (row, provider, projectId) => catalogProjects(row).some(item => item.provider === provider && String(item.projectId) === String(projectId));
  function recordCatalogFile(id, file, record) {
    const name = path.basename(file), normal = path.join(modsDir(id), name), disabled = `${normal}.disabled`;
    const target = fs.existsSync(normal) ? normal : fs.existsSync(disabled) ? disabled : ''; if (!target) return;
    const actualName = path.basename(target), stat = fs.statSync(target), index = readCatalogIndex(id);
    const previous = index[actualName] || {}, projects = catalogProjects(previous);
    if (record.projectId) {
      const item = { provider: record.provider || 'modrinth', projectId: String(record.projectId), title: record.title || '', icon: record.icon || '' }, at = projects.findIndex(existing => existing.provider === item.provider && String(existing.projectId) === item.projectId);
      if (at < 0) projects.push(item); else projects[at] = { ...projects[at], ...item, title: item.title || projects[at].title, icon: item.icon || projects[at].icon };
    }
    const keepPrimary = previous.provider && previous.projectId && record.provider && previous.provider !== record.provider;
    index[actualName] = { ...previous, ...record, ...(keepPrimary ? { provider: previous.provider, projectId: previous.projectId, title: previous.title || record.title || '', icon: previous.icon || record.icon || '' } : {}), projects, sha1: record.sha1 || previous.sha1 || '', size: stat.size, mtimeMs: stat.mtimeMs };
    writeCatalogIndex(id, index); catalogLoads.delete(id);
  }
  const modSignature = (id, files) => files.map(entry => { try { const st = fs.statSync(path.join(modsDir(id), entry.file)); return `${entry.file}:${st.size}:${st.mtimeMs}`; } catch { return `${entry.file}:missing`; } }).join('|');
  async function catalogFiles(id) {
    const files = listFiles(id), signature = modSignature(id, files), cached = catalogLoads.get(id);
    if (cached?.signature === signature) return cached.promise;
    const promise = (async () => {
      const index = readCatalogIndex(id), rows = [], unresolved = [];
      for (const entry of files) {
        let stat; try { stat = fs.statSync(path.join(modsDir(id), entry.file)); } catch { continue; }
        const saved = index[entry.file];
        if (saved && saved.size === stat.size && saved.mtimeMs === stat.mtimeMs) {
          const row = { ...saved, file: entry.file, enabled: entry.enabled };
          rows.push(row);
          const hasModrinthLink = catalogProjects(row).some(project => project.provider === 'modrinth');
          if (!hasModrinthLink && !row.checkedAt && row.sha1) unresolved.push({ row, hash: row.sha1, file: entry.file, stat });
          else if (!hasModrinthLink && !row.checkedAt) unresolved.push({ row, file: entry.file, stat });
          continue;
        }
        unresolved.push({ row: { file: entry.file, enabled: entry.enabled }, file: entry.file, stat });
      }
      let hashesToResolve = [];
      if (unresolved.length) {
        await pool(unresolved, async item => {
          if (!item.hash) item.hash = await hashFile(path.join(modsDir(id), item.file));
          item.row.sha1 = item.hash;
        }, 4);
        hashesToResolve = [...new Set(unresolved.map(item => item.hash).filter(Boolean))];
      }
      let versionsByHash = {}, resolved = true;
      try {
        for (let i = 0; i < hashesToResolve.length; i += 100) {
          const hashes = hashesToResolve.slice(i, i + 100);
          const result = await json(`${MR}/version_files`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes, algorithm: 'sha1' }), timeoutMs: 9000, attempts: 1 });
          versionsByHash = { ...versionsByHash, ...result };
        }
      } catch (error) { resolved = false; log.warn(`No se pudieron comprobar los mods de ${id} en Modrinth: ${error.message}`); }
      const projectIds = [...new Set([...rows.flatMap(row => catalogProjects(row).filter(project => project.provider === 'modrinth').map(project => project.projectId)), ...unresolved.map(item => versionsByHash[item.hash]?.project_id)].filter(Boolean).map(String))];
      let projectsById = {};
      if (projectIds.length) {
        try {
          for (let i = 0; i < projectIds.length; i += 50) {
            const ids = projectIds.slice(i, i + 50), projects = await json(`${MR}/projects?ids=${Q(ids)}`, { timeoutMs: 9000, attempts: 1 });
            for (const project of projects || []) projectsById[project.id] = project;
          }
        } catch (error) { log.warn(`No se pudieron cargar los iconos de mods de ${id}: ${error.message}`); }
      }
      for (const row of rows) {
        const projects = catalogProjects(row).map(item => {
          const project = item.provider === 'modrinth' ? projectsById[String(item.projectId)] : null;
          return project ? { ...item, title: item.title || project.title || '', icon: item.icon || project.icon_url || '' } : item;
        });
        const modrinth = projects.find(item => item.provider === 'modrinth');
        row.projects = projects;
        row.title = row.title || modrinth?.title || '';
        row.icon = row.icon || modrinth?.icon || '';
      }
      for (const item of unresolved) {
        const version = versionsByHash[item.hash], projectId = version?.project_id ? String(version.project_id) : null, project = projectId ? projectsById[projectId] : null;
        const st = item.stat || fs.statSync(path.join(modsDir(id), item.file));
        const projects = catalogProjects(item.row);
        if (projectId && !projects.some(existing => existing.provider === 'modrinth' && String(existing.projectId) === projectId)) projects.push({ provider: 'modrinth', projectId, title: project?.title || '', icon: project?.icon_url || '', gameVersions: version?.game_versions || [], loaders: version?.loaders || [] });
        const primary = item.row.provider && item.row.projectId;
        item.row = { ...item.row, file: item.file, enabled: files.find(entry => entry.file === item.file)?.enabled ?? true, ...(primary ? {} : { projectId, provider: projectId ? 'modrinth' : null }), projects, title: item.row.title || project?.title || '', icon: item.row.icon || project?.icon_url || '', sha1: item.hash || item.row.sha1 || '', ...(projectId && !primary ? { gameVersions: version?.game_versions || [], loaders: version?.loaders || [] } : {}), size: st.size, mtimeMs: st.mtimeMs, checkedAt: resolved ? Date.now() : 0 };
        rows.push(item.row);
      }
      const updated = { ...index };
      for (const row of rows) updated[row.file] = { file: row.file, sha1: row.sha1 || '', projectId: row.projectId || null, provider: row.provider || null, projects: catalogProjects(row), title: row.title || '', icon: row.icon || '', gameVersions: row.gameVersions || [], loaders: row.loaders || [], size: row.size, mtimeMs: row.mtimeMs, checkedAt: row.checkedAt || 0 };
      writeCatalogIndex(id, updated);
      return { files: rows, resolved };
    })().catch(error => ({ files: files.map(entry => ({ ...entry, ...(readCatalogIndex(id)[entry.file] || {}) })), resolved: false, error: error.message }));
    catalogLoads.set(id, { signature, promise });
    return promise;
  }
  function indexedProjectFile(id, projectId, provider = 'modrinth') {
    const index = readCatalogIndex(id), dir = modsDir(id), wanted = String(projectId);
    const matches = Object.entries(index).filter(([file, record]) => record && hasCatalogProject(record, provider, wanted) && fs.existsSync(path.join(dir, path.basename(file))));
    const found = matches.find(([file]) => !/\.jar\.disabled$/i.test(path.basename(file))) || matches[0];
    return found ? path.basename(found[0]) : '';
  }
  async function installFile(v, dest, emit) {
    const f = primary(v); if (!f || !f.url) throw new Error('Modrinth no devolvió un archivo descargable.');
    const fn = path.basename(f.filename), disabled = dest + '.disabled', existing = fs.existsSync(dest) ? dest : fs.existsSync(disabled) ? disabled : '';
    if (existing) {
      const expected = f.hashes && f.hashes.sha1;
      if (expected && await hashFile(existing) === expected) return { file: fn, enabled: existing === dest, created: false };
      throw new Error(`Ya existe un archivo distinto llamado «${path.basename(existing)}» en esta instancia; Ruby lo conservó para evitar sobrescribir otro mod.`);
    }
    await download(f.url, dest, { sha1: f.hashes && f.hashes.sha1, onProgress: d => emit && emit('progress', { label: 'Descargando ' + fn, cur: d.received, total: d.total }) });
    return { file: fn, enabled: true, created: true };
  }
  function setResourcePackEnabled(profile, filename, enabled) {
    const file = path.join(profiles.dir(profile), 'options.txt'), marker = 'file/' + path.basename(filename);
    let lines = []; try { lines = fs.readFileSync(file, 'utf8').split(/\r?\n/); } catch {}
    const at = lines.findIndex(line => line.startsWith('resourcePacks:'));
    let packs = ['vanilla'];
    if (at >= 0) { try { const parsed = JSON.parse(lines[at].slice('resourcePacks:'.length)); if (Array.isArray(parsed)) packs = parsed.filter(x => typeof x === 'string'); } catch { throw new Error('No pude leer la lista resourcePacks de options.txt; no la modifiqué.'); } }
    packs = packs.filter(x => x !== marker);
    if (enabled) packs.push(marker);
    const updated = 'resourcePacks:' + JSON.stringify(packs);
    if (at >= 0) lines[at] = updated; else lines.push(updated);
    fs.writeFileSync(file, lines.filter((line, i, all) => i < all.length - 1 || line !== '').join('\n'), 'utf8');
  }

  // Instala un proyecto en un perfil (con sus dependencias obligatorias). Devuelve los archivos instalados.
  const activeProjectInstalls = new Set();
  async function installProject(args, emit, seen = new Set(), out = []) {
    const { profile, id, type = 'mod', skipIfInstalled = false } = args, isRoot = seen.size === 0, lock = `${profile}:modrinth:${id}`;
    if (!Object.hasOwn(DIRS, type)) throw new Error('Tipo de contenido no compatible.');
    const transaction = [], outStart = out.length;
    const rollback = error => {
      const removed = [], restored = [], cleanupErrors = [];
      for (const item of [...transaction].reverse()) {
        const { filename, directory, catalog } = item;
        if (path.basename(filename) !== filename || !Object.values(DIRS).includes(directory)) continue;
        const folder = path.join(profiles.dir(profile), directory), target = safeJoin(folder, filename);
        try {
          if (item.action === 'restore') {
            const previous = safeJoin(folder, item.restoreAs);
            if (fs.existsSync(target)) throw new Error(`«${filename}» ya existe; no se sobrescribió al restaurar`);
            const stat = fs.lstatSync(previous);
            if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`«${item.restoreAs}» dejó de ser un archivo normal`);
            fs.renameSync(previous, target);
            restored.push(filename);
            continue;
          }
          const stat = fs.lstatSync(target);
          if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`«${filename}» dejó de ser un archivo normal`);
          fs.rmSync(target);
          removed.push(item);
        } catch (cleanupError) {
          if (cleanupError.code !== 'ENOENT') cleanupErrors.push(`${filename}: ${cleanupError.message}`);
        }
      }
      if (removed.length) {
        try {
          const modFiles = removed.filter(item => item.catalog).map(item => item.filename);
          if (modFiles.length) {
            const index = readCatalogIndex(profile);
            for (const filename of modFiles) delete index[filename];
            writeCatalogIndex(profile, index);
          }
        } catch (cleanupError) { cleanupErrors.push('índice de mods: ' + cleanupError.message); }
      }
      if (removed.length || restored.length) {
        catalogLoads.delete(profile);
        log.warn(`Instalación incompleta de ${id}: se retiraron los archivos nuevos ${removed.map(item => item.filename).join(', ') || 'ninguno'}${restored.length ? ` y se restauraron ${restored.join(', ')}` : ''}.`);
      }
      if (transaction.length) out.splice(outStart);
      if (removed.length || restored.length) {
        if (removed.length) error.message += `\nRuby retiró ${removed.length} archivo(s) nuevo(s) de este intento`;
        if (restored.length) error.message += `${removed.length ? ' y ' : '\nRuby '}restauró ${restored.length} mod(s) anteriores`;
        error.message += ' para dejar la instancia en su estado anterior.';
      }
      if (cleanupErrors.length) {
        log.warn(`No se pudo completar la limpieza tras el fallo de instalación de ${id}: ${cleanupErrors.join('; ')}`);
        error.message += `\nRuby no pudo completar toda la limpieza de esta operación: ${cleanupErrors.join('; ')}.`;
      }
      return error;
    };
    if (isRoot && type === 'mod') {
      if (activeProjectInstalls.has(lock)) throw new Error('Este mod ya se está instalando en esta instancia.');
      activeProjectInstalls.add(lock);
      try {
        const current = await catalogFiles(profile);
        if (!current.resolved) throw new Error('Ruby no pudo comprobar los mods de esta instancia. Revisa tu conexión y vuelve a intentarlo para evitar instalar un duplicado.');
        const already = current.files.find(file => hasCatalogProject(file, 'modrinth', id));
        if (already) {
          // Reusing a module that the player turned off should reactivate its
          // existing jar instead of reporting a duplicate or downloading it again.
          if (!already.enabled && /\.jar\.disabled$/i.test(already.file)) {
            const disabled = path.join(modsDir(profile), path.basename(already.file));
            const enabled = disabled.slice(0, -'.disabled'.length);
            if (fs.existsSync(disabled) && !fs.existsSync(enabled)) {
              fs.renameSync(disabled, enabled);
              catalogLoads.delete(profile);
              out.push(path.basename(enabled));
              return out;
            }
          }
          if (skipIfInstalled) return out;
          throw new Error(`«${already.title || args.catalog?.title || id}» ya está instalado en esta instancia (${already.file}).`);
        }
        return await installProjectFiles(args, emit, seen, out, skipIfInstalled, transaction);
      } catch (error) {
        throw rollback(error);
      } finally { activeProjectInstalls.delete(lock); catalogLoads.delete(profile); }
    }
    try { return await installProjectFiles(args, emit, seen, out, skipIfInstalled, transaction); }
    catch (error) { throw rollback(error); }
  }
  async function ensureFabricApi(profile, emit) {
    const p = profiles.get(profile);
    if (p.loader !== 'fabric') throw new Error('Fabric API solo se puede instalar en una instancia Fabric.');
    const current = await catalogFiles(profile);
    if (!current.resolved) throw new Error('No se pudo comprobar la carpeta de mods antes de añadir Fabric API. Revisa la conexión e inténtalo de nuevo.');
    const linked = current.files.find(file => hasCatalogProject(file, 'modrinth', FABRIC_API_PROJECT));
    if (linked?.enabled) return [linked.file];
    if (linked) return installProject({ profile, id: FABRIC_API_PROJECT, type: 'mod', catalog: { title: 'Fabric API' } }, emit);
    // Recognize an existing local/manual copy even if it has no Modrinth index
    // entry, so profile creation never writes a second Fabric API JAR.
    const named = current.files.find(file => /^fabric-api-[\w.+-]+\.jar(?:\.disabled)?$/i.test(file.file));
    if (named?.enabled) return [named.file];
    if (named) { toggle(profile, named.file); return [named.file.slice(0, -'.disabled'.length)]; }
    return installProject({ profile, id: FABRIC_API_PROJECT, type: 'mod', catalog: { title: 'Fabric API' } }, emit);
  }
  async function installProjectFiles({ profile, id, type = 'mod', catalog }, emit, seen, out, skipIfInstalled = false, transaction = []) {
    if (seen.has(id)) return out;
    if (type === 'mod') {
      const linked = indexedProjectFile(profile, id);
      if (linked) {
        if (/\.jar\.disabled$/i.test(linked)) {
          const folder = modsDir(profile), from = safeJoin(folder, linked), enabledName = linked.slice(0, -'.disabled'.length), to = safeJoin(folder, enabledName);
          if (fs.existsSync(to)) throw new Error(`La dependencia obligatoria «${id}» está desactivada y ya existe una copia activa «${enabledName}». Revisa esa instancia antes de instalar el mod.`);
          const stat = fs.lstatSync(from);
          if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`No se pudo activar la dependencia «${id}»: el archivo no es un JAR normal.`);
          fs.renameSync(from, to);
          transaction.push({ filename: enabledName, directory: DIRS.mod, catalog: true, action: 'restore', restoreAs: linked, restoreIndex: true });
          const index = readCatalogIndex(profile), record = index[linked];
          if (record) { delete index[linked]; index[enabledName] = { ...record, file: enabledName, size: stat.size, mtimeMs: stat.mtimeMs }; writeCatalogIndex(profile, index); }
          catalogLoads.delete(profile);
          log.info(`Se activó ${linked} porque es una dependencia obligatoria del mod ${id}.`);
          emit && emit('task', { label: 'Activada dependencia requerida: ' + enabledName });
        }
        return out;
      }
    }
    seen.add(id);
    const isRoot = seen.size === 1;
    const p = profiles.get(profile);
    if (type === 'mod' && p.loader === 'vanilla') throw new Error('Este perfil es Vanilla. Cambia el cargador a Fabric, Quilt, Forge o NeoForge para usar mods.');
    const v = await pickVersion(id, { mc: p.mc, loaders: type === 'mod' ? loaderPreference(p.loader) : null });
    if (!v) throw new Error(`No hay versión compatible con Minecraft ${p.mc}${type === 'mod' ? ' + ' + p.loader : ''}`);
    const d = path.join(profiles.dir(profile), DIRS[type]), fn = path.basename(primary(v)?.filename || '');
    if (!fn) throw new Error('El proyecto no contiene un archivo instalable.');
    if (type === 'mod' && primary(v)?.hashes?.sha1) {
      const current = await catalogFiles(profile), expectedHash = String(primary(v).hashes.sha1).toLowerCase();
      if (!current.resolved) throw new Error('Ruby no pudo comprobar los mods de esta instancia. Revisa tu conexión y vuelve a intentarlo para evitar duplicados.');
      const duplicate = current.files.find(file => String(file.sha1 || '').toLowerCase() === expectedHash);
      if (duplicate) {
        recordCatalogFile(profile, duplicate.file, { projectId: String(id), provider: 'modrinth', title: String(catalog?.title || duplicate.title || ''), icon: /^https:\/\//i.test(String(catalog?.icon || '')) ? String(catalog.icon) : duplicate.icon || '', gameVersions: v.game_versions || [], loaders: v.loaders || [] });
        if (isRoot && !skipIfInstalled) throw new Error(`«${catalog?.title || duplicate.title || id}» ya está instalado en esta instancia (${duplicate.file}).`);
        return out;
      }
    }
    emit && emit('task', { label: 'Preparando descarga: ' + fn });
    const lower = fn.toLowerCase(), renderFamily = type === 'mod' ? /^(sodium|iris|embeddium|rubidium|optifine)(?:[-_.].*)?\.jar$/i.exec(fn)?.[1]?.toLowerCase() : null;
    const present = type === 'mod' ? listFiles(profile).filter(x => x.enabled).map(x => x.file.toLowerCase()) : [];
    const conflictFamilies = renderFamily === 'sodium' ? ['optifine', 'embeddium', 'rubidium']
      : renderFamily === 'iris' ? ['optifine']
        : renderFamily === 'embeddium' || renderFamily === 'rubidium' ? ['sodium', 'optifine', 'iris', renderFamily === 'embeddium' ? 'rubidium' : 'embeddium']
          : renderFamily === 'optifine' ? ['sodium', 'embeddium', 'rubidium', 'iris'] : [];
    const conflicts = present.filter(file => { const family = /^(sodium|iris|embeddium|rubidium|optifine)(?:[-_.].*)?\.jar$/i.exec(file)?.[1]?.toLowerCase(); return family && conflictFamilies.includes(family); });
    if (conflicts.length) throw new Error(`No se puede instalar ${fn} junto con ${conflicts.join(', ')}. Quita o desactiva el otro renderer primero; Sodium, Embeddium, Rubidium y OptiFine no se deben mezclar.`);
    const installed = await installFile(v, safeJoin(d, fn), emit);
    if (installed.created) transaction.push({ filename: fn, directory: DIRS[type], catalog: type === 'mod' });
    if (type === 'mod') recordCatalogFile(profile, installed.file, { projectId: String(id), provider: 'modrinth', title: String(catalog?.title || ''), icon: /^https:\/\//i.test(String(catalog?.icon || '')) ? String(catalog.icon) : '', gameVersions: v.game_versions || [], loaders: v.loaders || [] });
    if (type === 'resourcepack') setResourcePackEnabled(profile, fn, true);
    out.push(fn); log.info(`Instalado ${fn} en ${p.name}`); emit && emit('task', { label: 'Instalado: ' + fn });
    if (type === 'mod') for (const dep of v.dependencies || []) if (dep.dependency_type === 'required') {
      const pid = dep.project_id || (dep.version_id && (await json(`${MR}/version/${dep.version_id}`)).project_id);
      if (pid) await installProjectFiles({ profile, id: pid, type }, emit, seen, out, true, transaction);
    }
    // Keep the old renderer enabled until every required dependency is ready.
    // If any step fails, the transaction can restore these old jars as well as
    // remove only the new files downloaded by this attempt.
    if (renderFamily) {
      for (const old of listFiles(profile).filter(x => x.enabled && x.file.toLowerCase() !== fn.toLowerCase() && new RegExp('^' + renderFamily + '(?:[-_.].*)?\\.jar$', 'i').test(x.file))) {
        const oldPath = path.join(d, old.file), disabledPath = oldPath + '.disabled';
        try {
          fs.renameSync(oldPath, disabledPath);
          transaction.push({ filename: old.file, directory: DIRS.mod, catalog: true, action: 'restore', restoreAs: path.basename(disabledPath) });
          log.info(`Se desactivó ${old.file} al instalar la versión compatible ${fn}.`);
        } catch (error) {
          throw new Error(`No se pudo sustituir de forma segura el renderer anterior ${old.file}; Ruby revertirá los archivos de esta instalación. ${error.message}`);
        }
      }
    }
    return out;
  }

  /* ---------- Gestión de mods instalados y actualizaciones (API de hashes de Modrinth) ---------- */
  const modsDir = id => path.join(profiles.dir(id), 'mods');
  const isModJar = file => /\.jar(?:\.disabled)?$/i.test(file);
  const isDisabledMod = file => /\.disabled$/i.test(file);
  const listFiles = id => { try { return fs.readdirSync(modsDir(id)).filter(isModJar).map(file => ({ file, enabled: !isDisabledMod(file) })); } catch { return []; } };
  const toggle = (id, file) => {
    const name = path.basename(String(file || '')); if (!isModJar(name)) throw new Error('Archivo de mod no válido.');
    const dir = modsDir(id), from = path.join(dir, name), targetName = isDisabledMod(name) ? name.slice(0, -9) : name + '.disabled', to = path.join(dir, targetName);
    if (!fs.existsSync(from)) throw new Error('El archivo ya no está en esta instancia. Actualiza la lista e inténtalo de nuevo.');
    if (fs.existsSync(to)) throw new Error(`No se puede cambiar el estado: ya existe «${targetName}».`);
    fs.renameSync(from, to);
  };
  const removeFile = (id, file) => fs.rmSync(path.join(modsDir(id), path.basename(file)), { force: true });
  function listContent(id, type) {
    if (!['resourcepack', 'shader'].includes(type)) throw new Error('Tipo de contenido no válido.');
    const dir = path.join(profiles.dir(id), DIRS[type]);
    try { return fs.readdirSync(dir).filter(f => /\.zip(?:\.disabled)?$/i.test(f)).map(file => ({ file, enabled: !/\.disabled$/i.test(file) })); } catch { return []; }
  }
  function toggleContent(id, type, filename) {
    if (!['resourcepack', 'shader'].includes(type)) throw new Error('Tipo de contenido no válido.');
    const dir = path.join(profiles.dir(id), DIRS[type]), file = path.basename(String(filename || ''));
    if (!/\.zip(?:\.disabled)?$/i.test(file)) throw new Error('Archivo de contenido no válido.');
    const from = safeJoin(dir, file), disabled = /\.disabled$/i.test(file), targetName = disabled ? file.slice(0, -9) : file + '.disabled', to = safeJoin(dir, targetName);
    if (fs.existsSync(to)) throw new Error(`No se puede cambiar el estado: ya existe «${targetName}».`);
    fs.renameSync(from, to);
    if (type === 'resourcepack') setResourcePackEnabled(id, disabled ? file.slice(0, -9) : file, disabled);
    return listContent(id, type);
  }
  function removeContent(id, type, filename) {
    if (!['resourcepack', 'shader'].includes(type)) throw new Error('Tipo de contenido no válido.');
    const dir = path.join(profiles.dir(id), DIRS[type]), file = path.basename(String(filename || ''));
    if (!/\.zip(?:\.disabled)?$/i.test(file)) throw new Error('Archivo de contenido no válido.');
    fs.rmSync(safeJoin(dir, file), { force: true });
    fs.rmSync(safeJoin(dir, file.replace(/\.disabled$/i, '') + '.disabled'), { force: true });
    if (type === 'resourcepack') setResourcePackEnabled(id, file.replace(/\.disabled$/i, ''), false);
    return listContent(id, type);
  }
  function addLocal(id, src) {
    if (!/\.jar$/i.test(String(src || ''))) throw new Error('Solo se pueden añadir archivos .jar');
    const profile = profiles.get(id); if (profile.loader === 'vanilla') throw new Error('Esta instancia es Vanilla y no puede cargar mods. Cámbiala a Fabric, Quilt, Forge o NeoForge.');
    const dir = modsDir(id), destination = path.join(dir, path.basename(src)); fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(destination)) throw new Error(`Ya existe un archivo llamado «${path.basename(src)}» en esta instancia.`);
    fs.copyFileSync(src, destination, fs.constants.COPYFILE_EXCL);
  }
  async function checkUpdates(id) {
    const p = profiles.get(id), files = listFiles(id).filter(f => f.enabled), byHash = {};
    // A bounded pool avoids serially hashing a large Fabric mod folder, without opening every file at once.
    await pool(files, async f => { byHash[await hashFile(path.join(modsDir(id), f.file))] = f.file; }, 4);
    const hashes = Object.keys(byHash); if (!hashes.length) return [];
    const opts = b => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const cur = await json(`${MR}/version_files`, opts({ hashes, algorithm: 'sha1' }));
    const latest = await json(`${MR}/version_files/update`, opts({ hashes, algorithm: 'sha1', loaders: loadersFor(p.loader), game_versions: [p.mc], version_types: ['release'] }));
    const ups = hashes.filter(h => cur[h] && latest[h] && latest[h].id !== cur[h].id);
    let titles = {}; if (ups.length) for (const pr of await json(`${MR}/projects?ids=${Q([...new Set(ups.map(h => cur[h].project_id))])}`)) titles[pr.id] = pr.title;
    return ups.map(h => ({ file: byHash[h], project: cur[h].project_id, title: titles[cur[h].project_id] || byHash[h], from: cur[h].version_number, to: latest[h].version_number, version: latest[h] }));
  }
  async function applyUpdates(id, only) {
    const ups = (await checkUpdates(id)).filter(u => !only || only.includes(u.file)); let n = 0;
    for (const u of ups) { const f = primary(u.version); await download(f.url, path.join(modsDir(id), path.basename(f.filename)), { sha1: f.hashes && f.hashes.sha1 }); if (path.basename(f.filename) !== u.file) removeFile(id, u.file); n++; log.info(`Actualizado ${u.title}: ${u.from} → ${u.to}`); }
    return n;
  }

  /* ---------- Módulos rápidos (catálogo curado de mods de Modrinth) ---------- */
  const MF = id => path.join(profiles.dir(id), 'modules.json');
  const getMF = id => { try { return JSON.parse(fs.readFileSync(MF(id), 'utf8')); } catch { return {}; } };
  const projectIdCache = new Map();
  async function resolveItem(it, p) {
    if (it.s) {
      const key = String(it.s).toLowerCase();
      if (projectIdCache.has(key)) return projectIdCache.get(key);
      const project = await json(`${MR}/project/${encodeURIComponent(it.s)}`);
      projectIdCache.set(key, project.id);
      return project.id;
    }
    if (it.q) { const r = await search({ q: it.q, type: 'mod', mc: p.mc, loader: p.loader }); return r.hits[0] && r.hits[0].id; }
    return null;
  }
  const moduleList = id => { const mf = getMF(id); return catalog.modules.map(m => ({ id: m.id, cat: m.cat, name: m.name, desc: m.desc, on: !!(mf[m.id] && mf[m.id].on) })); };
  async function setModule({ profile, id, on }, emit) {
    const mod = catalog.modules.find(x => x.id === id), p = profiles.get(profile), mf = getMF(profile);
    if (!mod) throw new Error('Módulo desconocido');
    if (!['fabric', 'quilt'].includes(p.loader)) throw new Error('Los módulos rápidos requieren un perfil Fabric o Quilt.');
    if (on) {
      const files = new Set(); let ok = 0;
      // Each top-level mod needs its own dependency graph. Sharing `seen`
      // across roots makes a failed dependency look installed to later roots,
      // leaving a partial quick module in Fabric profiles.
      for (const it of mod.mods) { try { const pid = await resolveItem(it, p); if (!pid) throw 0; (await installProject({ profile, id: pid }, emit, new Set())).forEach(f => files.add(f)); ok++; } catch (error) { log.warn(`Módulo ${id}: no disponible ${it.s || it.q} para ${p.mc}: ${error.message}`); } }
      if (!ok) throw new Error(`Ningún mod de «${mod.name}» existe para Minecraft ${p.mc}.`);
      mf[id] = { on: true, files: [...files] };
    } else {
      const used = new Set(); for (const [k, v] of Object.entries(mf)) if (k !== id && v.on) v.files.forEach(f => used.add(f));
      for (const f of (mf[id] ? mf[id].files : [])) if (!used.has(f)) { const a = path.join(modsDir(profile), f); if (fs.existsSync(a)) fs.renameSync(a, a + '.disabled'); }
      if (mf[id]) mf[id].on = false;
    }
    fs.writeFileSync(MF(profile), JSON.stringify(mf)); return moduleList(profile);
  }
  /* ---------- Modpacks (.mrpack) ---------- */
  async function importPack(file, fallbackName, emit, eventMetadata = {}) {
    const { entries: archiveEntries, index: idx } = await inspectMrpack(file);
    const dep = idx.dependencies || {};
    if (!/^\d+(?:\.\d+)+$/.test(String(dep.minecraft || '')) || !Array.isArray(idx.files)) throw new Error('El modpack no declara una versión de Minecraft ni una lista válida de archivos.');
    const hit = PACK_LOADERS.find(([k]) => dep[k]);
    if (hit && typeof dep[hit[0]] !== 'string') throw new Error('La versión del cargador en el modpack no es válida.');
    const loader = hit ? hit[1] : 'vanilla', lv = hit ? dep[hit[0]] : null;
    if ((eventMetadata.minecraft && dep.minecraft !== eventMetadata.minecraft) || (eventMetadata.loader && loader !== eventMetadata.loader)) throw new Error('La versión de Minecraft o el cargador del pack no coincide con el servidor del evento.');
    const overrideFiles = archiveEntries.filter(entry => !entry.isDir && /^(?:client-)?overrides\//.test(entry.name));
    const overrideModPaths = new Set(overrideFiles.map(entry => entry.name.replace(/^(?:client-)?overrides\//, '').replace(/\\/g, '/').toLowerCase()).filter(name => /^mods\/[^/]+\.jar$/i.test(name)));
    const optionalFiles = idx.files.filter(x => x?.env?.client === 'optional');
    const candidates = idx.files.filter(x => x?.env?.client !== 'unsupported' && x?.env?.client !== 'optional');
    const files = [], destinations = new Map(), modHashes = new Set(); let duplicateCount = 0;
    const modFiles = candidates.filter(file => /^mods\/[^/]+\.jar$/i.test(String(file?.path || '').replace(/\\/g, '/')));
    const hashesToResolve = [...new Set(modFiles.map(file => String(file.hashes?.sha1 || '').toLowerCase()).filter(hash => /^[a-f\d]{40}$/.test(hash)))];
    const versionsByHash = {};
    // Modrinth guarda el project ID por hash: esto detecta, por ejemplo, dos
    // versiones/renombres del mismo Fabric API dentro de un pack exportado.
    if (hashesToResolve.length > 1) {
      try {
        for (let i = 0; i < hashesToResolve.length; i += 100) {
          const hashes = hashesToResolve.slice(i, i + 100);
          Object.assign(versionsByHash, await json(`${MR}/version_files`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes, algorithm: 'sha1' }), timeoutMs: 9000, attempts: 1 }));
        }
      } catch (error) { log.warn(`No se pudieron deduplicar proyectos repetidos del modpack: ${error.message}`); }
    }
    const seenModProjects = new Set();
    for (const file of candidates) {
      if (!file || typeof file.path !== 'string') continue;
      const normalizedPath = file.path.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
      const previousHash = destinations.get(normalizedPath), currentHash = String(file.hashes?.sha1 || '').toLowerCase();
      if (previousHash !== undefined) {
        if (previousHash && currentHash && previousHash === currentHash) { duplicateCount++; continue; }
        throw new Error(`El modpack repite la ruta «${file.path}» con archivos distintos; no se creó una instancia que pudiera sobrescribir mods.`);
      }
      destinations.set(normalizedPath, currentHash);
      if (/^mods\//i.test(normalizedPath) && /^[a-f\d]{40}$/.test(currentHash)) {
        if (modHashes.has(currentHash)) { duplicateCount++; continue; }
        modHashes.add(currentHash);
        const projectId = versionsByHash[currentHash]?.project_id;
        if (projectId && seenModProjects.has(String(projectId))) { duplicateCount++; continue; }
        if (projectId) seenModProjects.add(String(projectId));
      }
      files.push(file);
    }
    if (files.some(x => !x || typeof x.path !== 'string' || !Array.isArray(x.downloads) || !x.downloads.some(u => typeof u === 'string' && /^https:\/\//i.test(u)))) throw new Error('El índice del modpack contiene un archivo sin ruta o sin descarga HTTPS válida.');
    const p = await profiles.create({ name: (idx.name || fallbackName || 'Modpack').slice(0, 40), mc: dep.minecraft, loader, loaderVersion: lv, shareSaves: false, modpack: true, worldsModeExplicit: true, eventServerId: eventMetadata.eventServerId, eventPackVersion: eventMetadata.eventPackVersion, eventPackSha256: eventMetadata.eventPackSha256, icon: { type: 'emoji', v: '📦' } }, emit);
    const d = profiles.dir(p.id); let n = 0;
    try {
      await pool(files, async x => {
        const dest = safeJoin(d, x.path); let err;
        for (const u of x.downloads) { try { await download(u, dest, { sha1: x.hashes && x.hashes.sha1 }); err = null; break; } catch (e) { err = e; } }
        if (err) throw err; emit && emit('progress', { label: 'Modpack', cur: ++n, total: files.length });
      });
      await extractOverrides(file, archiveEntries, d, emit);
    } catch (e) { await profiles.remove(p.id); throw e; }
    const installedMods = files.filter(file => /^mods\/[^/]+\.jar$/i.test(String(file.path).replace(/\\/g, '/'))).length + overrideModPaths.size;
    return { profile: profiles.get(p.id), importSummary: { provider: 'modrinth', installed: installedMods, files: files.length + overrideFiles.length, optional: optionalFiles.length, duplicates: duplicateCount } };
  }
  async function installPackUrl(descriptor, emit) {
    const url = new URL(String(descriptor?.url || ''));
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password) throw new Error('La descarga del modpack del evento no tiene un origen HTTPS permitido.');
    if (!/^[a-f\d]{64}$/i.test(String(descriptor.sha256 || '')) || !Number.isSafeInteger(Number(descriptor.size)) || Number(descriptor.size) < 1) throw new Error('El manifiesto del modpack del evento no tiene una verificación válida.');
    const filename = path.basename(String(descriptor.filename || ''));
    if (!filename || !/\.mrpack(?:\.zip)?$/i.test(filename)) throw new Error('El archivo del evento no es un modpack de Modrinth válido.');
    const expectedHash = String(descriptor.sha256).toLowerCase();
    const target = path.join(paths.cache, 'packs', `sarexsafio-${expectedHash}.mrpack`);
    emit && emit('task', { label: `Descargando ${descriptor.title || 'el modpack del evento'} (${(Number(descriptor.size) / 1024 / 1024).toFixed(0)} MB)…` });
    await download(url.toString(), target, {
      sha256: expectedHash,
      expectedSize: Number(descriptor.size),
      timeoutMs: 45 * 60 * 1000,
      onProgress: progress => emit && emit('progress', { label: 'Descargando modpack del evento', cur: progress.received, total: progress.total || Number(descriptor.size) })
    });
    emit && emit('task', { label: 'Verificando e instalando el pack del evento…' });
    const result = await importPack(target, descriptor.title, emit, {
      eventServerId: descriptor.serverId,
      eventPackVersion: descriptor.version,
      eventPackSha256: expectedHash,
      minecraft: descriptor.minecraft,
      loader: descriptor.loader
    });
    try { fs.rmSync(target, { force: true }); } catch (error) { log.warn(`El perfil de Sarexsafio quedó instalado, pero no se pudo liberar el archivo temporal del modpack: ${error.message}`); }
    return result;
  }
  async function installPackProject(id, title, emit) {
    const v = await pickVersion(id, {}); if (!v) throw new Error('Este modpack no tiene versiones disponibles');
    const f = primary(v), tmp = path.join(paths.cache, 'packs', path.basename(f.filename));
    emit && emit('task', { label: 'Descargando modpack…' }); await download(f.url, tmp, { sha1: f.hashes && f.hashes.sha1 }); return (await importPack(tmp, title, emit)).profile;
  }
  return { search, categories, installProject, ensureFabricApi, listFiles, catalogFiles, toggle, removeFile, listContent, toggleContent, removeContent, addLocal, checkUpdates, applyUpdates, moduleList, setModule, importPack, installPackProject, installPackUrl };
};
