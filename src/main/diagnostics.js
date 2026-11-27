const fs = require('fs');
const path = require('path');
const { analyzeCrash } = require('./crash-diagnosis');
module.exports = function makeDiagnostics({ paths, settings, accounts, profiles, versions, java, game }) {
  async function run() {
    const findings = [], add = (level, title, detail, action, data = {}) => findings.push({ level, title, detail, action: action || null, ...data });
    const S = settings.get(), account = accounts.list().accounts.find(a => a.id === S.activeAccount);
    if (!account) add('warn', 'Sin cuenta activa', 'Selecciona una cuenta Microsoft o crea un jugador offline antes de iniciar.', 'accounts');
    else if (account.type === 'premium' && account.status === 'reauth') add('warn', 'Sesión Microsoft pendiente', 'La sesión necesita autenticarse otra vez antes de jugar.', 'accounts');
    const profileList = profiles.list();
    const profile = profileList.find(p => p.id === S.activeProfile) || profileList[0];
    if (!profile) { add('warn', 'Sin perfil de juego', 'Crea una instancia para poder iniciar Minecraft.', 'profiles'); return { findings, profile: null, game: game.stats() }; }
    try { profiles.get(profile.id); } catch (e) { add('error', 'Perfil ilegible', e.message, 'profiles'); return { findings, profile: { id: profile.id, name: profile.name }, game: game.stats() }; }
    if (!(await versions.has(profile.mc))) add('error', 'Versión desconocida', 'La versión ' + profile.mc + ' no aparece en el manifiesto de Minecraft.', 'profiles');
    const gameDir = profiles.dir(profile.id); if (!fs.existsSync(gameDir)) add('warn', 'Carpeta del perfil ausente', 'Se volverá a crear al instalar contenido en esta instancia.', 'profile-folder', { profileId: profile.id });
    const session = game.readLogTail(1800), instanceLine = session.lines.find(line => /^ID de instancia:\s*/i.test(line));
    const failedProfileId = instanceLine && instanceLine.replace(/^ID de instancia:\s*/i, '').trim();
    const failedProfile = profileList.find(p => p.id === failedProfileId) || profile;
    const sodiumAmdNotice = session.lines.some(line => /AMD_GAME_OPTIMIZATION_BROKEN/i.test(line));
    if (sodiumAmdNotice) {
      const amdWorkaroundStarted = session.lines.some(line => /Modifying process environment to apply workarounds for the AMD graphics driver/i.test(line));
      const amdWorkaroundFailed = session.lines.some(line => /Failed to modify the process environment|workarounds for the AMD Graphics Driver did not apply correctly|may run into unexplained graphical issues/i.test(line));
      const graphicsLine = [...session.lines].reverse().find(line => /Found graphics adapter:|OpenGL Renderer:|OpenGL Version:/i.test(line));
      const detail = amdWorkaroundFailed
        ? 'El registro confirma que Sodium no pudo completar su protección AMD. No se debe desactivar: puede evitar que el terreno deje de renderizarse. Actualiza Sodium a una versión compatible con esta instancia y revisa overlays o herramientas que reescriban la línea de comandos.'
        : `Sodium activó su protección de compatibilidad AMD${amdWorkaroundStarted ? ' durante la creación de la ventana OpenGL' : ''}. Evita un fallo conocido de glMapBufferRange en ciertos controladores; este aviso por sí solo no significa que tu driver esté desactualizado ni prueba una caída de FPS.${graphicsLine ? '\n' + graphicsLine.trim() : ''}`;
      add(amdWorkaroundFailed ? 'error' : 'ok', amdWorkaroundFailed ? 'Sodium no pudo aplicar la protección AMD' : 'Protección AMD de Sodium activa', detail, null, { profileId: failedProfile.id, logFile: session.file });
    }
    const exitLine = [...session.lines].reverse().find(line => /Proceso de Minecraft cerrado.*c[oó]digo:\s*-?\d+/i.test(line));
    const exitMatch = exitLine && /c[oó]digo:\s*(-?\d+)/i.exec(exitLine);
    const crash = game.stats().lastDiagnosis || (exitMatch ? analyzeCrash(Number(exitMatch[1]), session.lines, process.platform) : null);
    if (crash) {
      const detail = [crash.summary, ...crash.causes, crash.graphics ? 'Gráficos detectados: ' + crash.graphics : '', 'Perfil del registro: ' + failedProfile.name + ' (' + failedProfile.mc + ').'].filter(Boolean).join('\n');
      const registryMismatch = crash.code === 'MOD_REGISTRY_MISMATCH';
      const action = crash.resourceReload ? 'repair-resources' : registryMismatch ? 'modules' : null;
      add(registryMismatch ? 'warn' : 'error', crash.title, detail, action, { profileId: failedProfile.id, logFile: session.file, code: crash.code });
    }
    if (profile.custom && !fs.existsSync(path.join(paths.root, 'versions', profile.custom, profile.custom + '.json'))) add('error', 'Cargador no instalado', 'Falta el JSON de ' + profile.loader + ' para esta versión.', 'modules', { profileId: profile.id });
    let required = null;
    try { required = await versions.javaMajor(profile.mc); } catch (e) { add('warn', 'No se pudo consultar Java requerido', e.message, 'settings'); }
    const selectedJava = profile.java && profile.java !== 'auto' ? profile.java : S.java;
    if (required != null) {
      const list = await java.list();
      if (selectedJava && !['auto'].includes(String(selectedJava)) && !/^\d+$/.test(String(selectedJava))) {
        if (!fs.existsSync(String(selectedJava)) || !(await java.probe(String(selectedJava)))) add('error', 'Java personalizado no válido', 'El ejecutable elegido no responde como Java.', 'settings');
      } else {
        const major = selectedJava && selectedJava !== 'auto' ? +selectedJava : required;
        const available = [...list.managed, ...list.system].some(j => j.major === major && j.installed);
        if (!available) add('warn', 'Java ' + major + ' no está instalado', 'El launcher lo puede descargar de Eclipse Temurin antes de jugar.', 'install-java', { javaMajor: major });
        else if (major !== required) add('warn', 'Java seleccionado no coincide', 'Minecraft ' + profile.mc + ' requiere Java ' + required + '; el perfil selecciona Java ' + major + '.', 'settings', { requiredJava: required });
      }
    }
    const mem = profile.ram || S.ramMb, total = require('os').totalmem(), free = require('os').freemem();
    if (mem * 1048576 > total * .8) add('warn', 'RAM elevada', 'La asignación actual supera el 80% de la memoria total del sistema.', 'settings');
    else add('ok', 'Memoria dentro del límite', Math.round(mem / 1024 * 10) / 10 + ' GB asignados; ' + Math.round(free / 1073741824 * 10) / 10 + ' GB libres ahora.', null);
    const mods = path.join(gameDir, 'mods');
    if (fs.existsSync(mods)) {
      const jars = fs.readdirSync(mods).filter(x => x.toLowerCase().endsWith('.jar'));
      const disabled = jars.filter(x => x.endsWith('.disabled')).length;
      add('ok', 'Mods revisados', jars.length + ' archivos JAR en la carpeta del perfil; ' + disabled + ' desactivados.', 'modules', { profileId: profile.id });
    } else add('ok', 'Carpeta de mods lista', 'No hay mods instalados en este perfil.', 'modules', { profileId: profile.id });
    add('ok', 'Estado de Minecraft', game.isPlaying() ? 'Minecraft está en ejecución.' : 'No hay una instancia ejecutándose ahora.', null);
    return { findings, profile: { id: profile.id, name: profile.name, mc: profile.mc, loader: profile.loader }, game: game.stats() };
  }
  return { run };
};
