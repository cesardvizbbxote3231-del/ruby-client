'use strict';

function isNativeAccessViolation(code) {
  const n = Number(code);
  return Number.isFinite(n) && (n >>> 0) === 0xC0000005;
}

function lastLineIndex(lines, pattern) {
  for (let i = lines.length - 1; i >= 0; i--) if (pattern.test(String(lines[i]))) return i;
  return -1;
}

function analyzeCrash(code, lines = [], platform = process.platform) {
  const text = lines.join('\n');
  if (/Only one quick play option can be specified/i.test(text)) {
    return {
      code: 'QUICK_PLAY_ARGUMENT_CONFLICT',
      title: 'Argumentos Quick Play duplicados',
      summary: 'Minecraft se cerró al analizar los argumentos, antes de crear la ventana. El registro confirma que recibió más de una opción Quick Play.',
      causes: ['El manifiesto nuevo de Minecraft marca esos argumentos con funciones opcionales; minecraft-launcher-core 3.18 podía tratar una lista vacía de funciones como si coincidieran todas. Ruby ahora omite esa lista cuando no hay funciones activas y solo entrega la opción multijugador cuando se pidió entrar a un servidor.'],
      quickPlayConflict: true,
      platform
    };
  }
  // A registry remap rejection happens after Minecraft has started and can
  // exit with code 0. Diagnose it separately from a JVM crash so users can
  // identify a mismatched server pack without changing or downloading mods.
  if (/Registry remapping failed|Received\s+\d+\s+registry entries that are unknown to this client|unknown registry entries/i.test(text)) {
    const missingNamespaces = [...new Set([...text.matchAll(/Registry entry\s+\(([a-z0-9_.-]+):[a-z0-9_.-]+\)\s+is missing from local registry/gi)]
      .map(match => match[1].toLowerCase()).filter(namespace => namespace !== 'minecraft'))].slice(0, 8);
    const count = text.match(/Received\s+(\d+)\s+registry entries that are unknown to this client/i)?.[1];
    const runtime = text.match(/Loading Minecraft\s+([^\s]+)\s+with\s+([A-Za-z]+)/i);
    const versionLabel = runtime ? `${runtime[1]} / ${runtime[2]}` : null;
    const causes = [];
    if (missingNamespaces.length) causes.push(`El registro nombra contenido de estos mods ausentes o distintos: ${missingNamespaces.join(', ')}.`);
    if (count) causes.push(`El servidor envió ${count} registros que esta instancia no conoce.`);
    causes.push(`Importa o selecciona el modpack exacto del servidor${versionLabel ? ` (${versionLabel})` : ''}, con las mismas versiones de mods. La versión de Minecraft por sí sola no basta.`);
    causes.push('Ruby no descarga automáticamente los mods desde el servidor: usa el modpack publicado por sus responsables para evitar archivos no verificados o versiones incompatibles.');
    return {
      code: 'MOD_REGISTRY_MISMATCH',
      title: 'El modpack no coincide con el servidor',
      summary: 'Minecraft inició, pero el servidor rechazó la conexión porque faltan registros de mods o sus versiones no coinciden.',
      causes,
      missingNamespaces,
      platform
    };
  }
  if (!isNativeAccessViolation(code)) return null;

  const connectionIndex = lastLineIndex(lines, /\bConnecting to\s+[^\s,]+(?:,\s*\d+)?/i);
  const connectionLine = connectionIndex >= 0 ? String(lines[connectionIndex]) : '';
  const connection = connectionLine.match(/\bConnecting to\s+([^\s,]+)(?:,\s*(\d+))?/i);
  // ResourceManager/font/atlas messages from initial boot are normal. They
  // are not enough to blame resource packs unless Minecraft logs a reload
  // after it has started connecting (for example, after a server pack arrives).
  const resourceIndex = lastLineIndex(lines, /Reloading ResourceManager/i);
  const resourceLine = resourceIndex >= 0 ? String(lines[resourceIndex]) : '';
  const resourceList = resourceLine.match(/Reloading ResourceManager\s*:\s*(.*)$/i)?.[1]?.trim() || '';
  const resourcePacks = resourceList.split(',').map(value => value.trim()).filter(Boolean);
  const builtInPackLabels = { programmer_art: 'Programmer Art (pack integrado)', high_contrast: 'High Contrast (pack integrado)', bundled: 'pack integrado' };
  const notablePacks = resourcePacks.filter(name => !/^vanilla$/i.test(name)).map(name => builtInPackLabels[name.toLowerCase()] || name);
  const textureIndex = lastLineIndex(lines, /unifont|font|texture atlas|atlas\/|\.png-atlas/i);
  const resourceReload = connectionIndex >= 0 && resourceIndex > connectionIndex;
  const fontOrTexture = connectionIndex >= 0 && textureIndex > connectionIndex;
  // A first ResourceManager/font load is ordinary startup work, but if the
  // process dies there it is useful to distinguish it from an online pack
  // reload. It must never trigger resource-pack quarantine by itself.
  const initialResourceLoad = connectionIndex < 0 && resourceIndex >= 0 && textureIndex > resourceIndex;
  // Newer logs keep the profile display name and game/loader on separate
  // lines; older builds used "Instancia: Minecraft <version> / <loader>".
  // Read both formats so recovery guidance names the real loader and version.
  const legacyInstance = text.match(/^Instancia:\s*Minecraft\s+([^\s/]+)\s*\/\s*([^\s]+)/im);
  const modernInstance = text.match(/^Minecraft:\s*([^\s·]+)\s*·\s*Loader:\s*([^\s]+)/im);
  const runtimeLine = text.match(/Loading Minecraft\s+([^\s]+)\s+with\s+([A-Za-z]+)/i);
  const minecraftVersion = legacyInstance?.[1] || modernInstance?.[1] || runtimeLine?.[1] || null;
  const parsedGameVersion = /^(\d+)\.(\d+)/.exec(String(minecraftVersion || ''));
  const usesModernStackPages = !!parsedGameVersion && (Number(parsedGameVersion[1]) > 26 || (Number(parsedGameVersion[1]) === 26 && Number(parsedGameVersion[2]) >= 3));
  const loader = (legacyInstance?.[2] || modernInstance?.[2] || runtimeLine?.[2] || 'unknown').toLowerCase();
  const outOfMemory = /OutOfMemoryError|Could not reserve enough space|GC overhead limit exceeded/i.test(text);
  const graphics = [...lines].reverse().find(line => /Using graphics device:|OpenGL Renderer:|OpenGL Version:|Using graphics backend/i.test(line)) || '';
  const openGlBackend = [...lines].reverse().find(line => /Using graphics backend.*OpenGL/i.test(line)) || '';
  const amdOpenGlDetected = /AMD Radeon|ATI Technologies|Advanced Micro Devices/i.test(text) && (!!openGlBackend || /OpenGL (?:Renderer|Version):/i.test(text));
  const sodiumAmdWorkaround = /AMD_GAME_OPTIMIZATION_BROKEN/i.test(text);
  const sodiumAmdWorkaroundFailed = /Failed to modify the process environment|workarounds for the AMD Graphics Driver did not apply correctly|may run into unexplained graphical issues/i.test(text);
  let inventory = null;
  const inventoryLine = [...lines].reverse().find(line => /Contenido activo del perfil:\s*\{/.test(line));
  if (inventoryLine) try { inventory = JSON.parse(inventoryLine.slice(inventoryLine.indexOf('{'))); } catch {}
  const rendererMods = Array.isArray(inventory?.renderers) ? inventory.renderers.filter(name => typeof name === 'string' && /^[a-z0-9_-]{2,32}$/i.test(name)) : [];
  const noExternalContent = !!(inventory && !inventory.mods && !inventory.resourcepacks && !inventory.shaderpacks);
  const afterQuickPlay = connectionIndex >= 0;
  const server = connection ? connection[1] + (connection[2] ? ':' + connection[2] : '') : null;
  const causes = [];

  if (resourceReload || fontOrTexture) {
    causes.push('Minecraft volvió a cargar recursos después de conectar. El orden temporal coincide con el cierre, pero no demuestra por sí solo que ese pack sea la causa nativa.');
    if (resourceReload && notablePacks.length) causes.push('En esa recarga aparecen estos packs: ' + notablePacks.join(', ') + '. Prueba primero con “Vanilla” y vuelve a activar uno por uno.');
  }
  if (initialResourceLoad) {
    causes.push('El proceso se cerró durante la carga inicial de ResourceManager y fuentes, antes de conectarse. Esta fase por sí sola no demuestra que un resource pack sea la causa.');
    if (usesModernStackPages) causes.push('Minecraft 26.3 y posteriores necesitan -XX:StackShadowPages=32 para evitar un cierre de la JVM durante la carga de fuentes; Ruby lo añade automáticamente con Java 25.');
    if (inventory && (inventory.resourcepacks || inventory.shaderpacks) === 0) causes.push('El inicio seguro ya dejó los resource packs y shaders externos fuera del perfil; volver a apartarlos no aportaría otra prueba.');
    if (loader !== 'vanilla') causes.push(`El registro identifica ${loader}${minecraftVersion ? ` en Minecraft ${minecraftVersion}` : ''}. Usa “Probar sin ${loader}” para crear una instancia Vanilla aislada de la misma versión; el perfil y los mods actuales se conservan.`);
    if (/Microsoft Direct3D12.*missing: \[VK_KHR_push_descriptor\]/i.test(text) && openGlBackend) causes.push('El aviso de extensión VK pertenece al sondeo de Direct3D12; Minecraft terminó seleccionando OpenGL. El registro no prueba que ese aviso sea el cierre.');
  }
  if (afterQuickPlay) causes.push(`El juego llegó a iniciar el cliente y comenzó a conectar con ${server}. Prueba abrir primero el menú sin conexión automática y después entra manualmente al servidor para separar el Quick Play del cierre gráfico.`);
  if (noExternalContent) causes.push('El perfil no tenía mods, resource packs ni shaders externos activos; esos componentes no explican este cierre.');
  if (initialResourceLoad) causes.push('0xC0000005 ocurrió antes de conectarse y el registro no demuestra que Fabric, un pack o el controlador sean la causa. Compara con el perfil Vanilla aislado de la misma versión; si también falla, el problema está fuera del cargador.');
  else causes.push('0xC0000005 es una excepción nativa que Java no pudo capturar. El registro muestra el backend gráfico usado; compara con una versión Vanilla y revisa el controlador del fabricante si el fallo se reproduce allí.');
  if (!initialResourceLoad && amdOpenGlDetected) {
    if (sodiumAmdWorkaroundFailed) causes.push('Sodium informó que no pudo aplicar su protección para AMD; el fallo de esta sesión sí requiere revisar esa integración y los programas que interfieren con la línea de comandos.');
    else if (sodiumAmdWorkaround) causes.push('Sodium detectó AMD y registró su protección de compatibilidad. El aviso AMD_GAME_OPTIMIZATION_BROKEN no demuestra que el controlador esté desactualizado ni que haya causado este cierre.');
    else causes.push('El registro identifica OpenGL sobre AMD Radeon. Esto hace relevante comprobar el controlador AMD, pero no confirma que sea la causa única.');
    if (rendererMods.length) causes.push('Mods de renderizado activos en el perfil: ' + rendererMods.join(', ') + '. Comprueba que Iris/Sodium estén en versiones compatibles con Minecraft y con el resto del modpack.');
  }
  if (!afterQuickPlay) causes.push('Las bibliotecas LWJGL se extrajeron en una carpeta exclusiva de esta instancia y sesión; este registro no muestra una colisión de nativos.');
  causes.push(outOfMemory ? 'También aparece un error de memoria Java; reduce la RAM asignada y cierra aplicaciones antes de probar.' : 'No aparece OutOfMemoryError; aumentar el heap no es la primera prueba recomendada.');

  const title = resourceReload || fontOrTexture
    ? 'Cierre nativo durante una recarga de recursos'
    : initialResourceLoad ? 'Cierre nativo durante la carga inicial'
      : afterQuickPlay ? 'Cierre nativo al conectar al servidor' : 'Cierre nativo de Minecraft';
  const summary = resourceReload
    ? `Minecraft terminó con 0xC0000005 durante una recarga de recursos posterior al inicio${server ? `, después de conectar a ${server}` : ''}${resourceList ? `. ResourceManager informó: ${resourceList}` : ''}. El registro no confirma que ese pack sea la causa única.`
    : fontOrTexture
      ? `Minecraft terminó con 0xC0000005 durante la carga de fuentes o texturas posterior al inicio${server ? `, después de conectar a ${server}` : ''}. El registro no identifica con certeza qué componente falló.`
      : initialResourceLoad
        ? `Minecraft terminó con 0xC0000005 durante la carga inicial de recursos o fuentes${minecraftVersion ? ` (${minecraftVersion}${loader !== 'unknown' ? ` / ${loader}` : ''})` : ''}, antes de conectar. El registro apunta a una excepción nativa; no identifica un paquete concreto como causa.`
      : afterQuickPlay
        ? `Minecraft terminó con 0xC0000005 después de inicializar el cliente e intentar conectar a ${server}. Los atlas se habían creado antes de la conexión; el registro no demuestra que un resource pack causara el fallo.`
      : 'Minecraft terminó con una excepción nativa de Windows que Java no pudo capturar.';

  return {
    code: '0xC0000005',
    title,
    summary,
    causes,
    resourceReload: resourceReload || fontOrTexture,
    initialResourceLoad,
    resourcePacks,
    afterQuickPlay,
    minecraftVersion,
    loader,
    safeVanillaProbe: initialResourceLoad && loader !== 'vanilla',
    server,
    graphics: graphics || null,
    platform
  };
}

module.exports = { isNativeAccessViolation, analyzeCrash };
