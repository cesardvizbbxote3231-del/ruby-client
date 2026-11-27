const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const IMAGE = /\.(?:png|jpe?g|webp|bmp)$/i;

module.exports = function makeScreenshots({ paths, profiles, platform }) {
  let references = new Map();
  const normalize = value => path.resolve(value);
  const samePath = (a, b) => process.platform === 'win32'
    ? normalize(a).toLowerCase() === normalize(b).toLowerCase()
    : normalize(a) === normalize(b);
  const isDirectory = target => {
    try { const stat = fs.lstatSync(target); return stat.isDirectory() && !stat.isSymbolicLink(); }
    catch { return false; }
  };
  const legacyMinecraftDir = () => process.platform === 'win32'
    ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), '.minecraft')
    : process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support', 'minecraft')
      : path.join(os.homedir(), '.minecraft');

  function locations() {
    const found = [], seen = new Set();
    const add = (dir, sourceId, sourceName, parent) => {
      const key = process.platform === 'win32' ? normalize(dir).toLowerCase() : normalize(dir);
      if (seen.has(key)) return;
      seen.add(key); found.push({ dir: normalize(dir), sourceId, sourceName, parent: normalize(parent) });
    };
    add(path.join(paths.root, 'screenshots'), 'minecraft', 'Minecraft base', paths.root);
    const legacyRoot = legacyMinecraftDir();
    add(path.join(legacyRoot, 'screenshots'), 'official', 'Minecraft oficial', legacyRoot);
    let profileList = [];
    try { profileList = profiles.list(); } catch {}
    for (const profile of profileList) {
      let parent;
      try { parent = paths.profileDir(profile.id); } catch { continue; }
      if (!isDirectory(parent)) continue;
      add(path.join(parent, 'screenshots'), 'profile:' + profile.id, profile.name + ' · ' + profile.mc, parent);
    }
    return found;
  }

  function safeReference(id) {
    const ref = references.get(String(id || ''));
    if (!ref) throw new Error('La captura ya no está disponible. Actualiza la galería.');
    const location = locations().find(item => samePath(item.dir, ref.dir));
    if (!location || !isDirectory(location.parent) || !isDirectory(location.dir) || !samePath(path.dirname(ref.file), location.dir)) {
      throw new Error('La ubicación de la captura ya no es válida.');
    }
    let stat;
    try { stat = fs.lstatSync(ref.file); } catch { throw new Error('La captura ya no existe.'); }
    if (!stat.isFile() || stat.isSymbolicLink() || !IMAGE.test(ref.file)) throw new Error('El archivo ya no es una captura válida.');
    return { ...ref, stat };
  }

  async function list() {
    const nextReferences = new Map(), captures = [];
    for (const location of locations()) {
      if (!isDirectory(location.parent) || !isDirectory(location.dir)) continue;
      let entries;
      try { entries = await fs.promises.readdir(location.dir, { withFileTypes: true }); }
      catch { continue; }
      const files = entries.filter(entry => entry.isFile() && IMAGE.test(entry.name));
      for (let offset = 0; offset < files.length; offset += 48) {
        const rows = await Promise.all(files.slice(offset, offset + 48).map(async entry => {
          const file = path.join(location.dir, entry.name);
          try {
            const stat = await fs.promises.lstat(file);
            if (!stat.isFile() || stat.isSymbolicLink()) return null;
            const id = crypto.createHash('sha256').update(normalize(file)).digest('hex').slice(0, 32);
            nextReferences.set(id, { file, dir: location.dir });
            return { id, name: entry.name, sourceId: location.sourceId, sourceName: location.sourceName, modified: stat.mtimeMs, bytes: stat.size, url: pathToFileURL(file).href };
          } catch { return null; }
        }));
        captures.push(...rows.filter(Boolean));
      }
    }
    references = nextReferences;
    captures.sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name));
    return captures;
  }

  function remove(id) {
    const ref = safeReference(id);
    fs.unlinkSync(ref.file);
    references.delete(String(id));
    return true;
  }

  function reveal(id) {
    const ref = safeReference(id);
    if (!platform.showItemInFolder) throw new Error('No se puede mostrar la captura en el explorador de archivos.');
    platform.showItemInFolder(ref.file);
    return true;
  }

  function openFolder() {
    const dir = path.join(paths.root, 'screenshots');
    fs.mkdirSync(dir, { recursive: true });
    return platform.openPath(dir);
  }

  return { list, remove, reveal, openFolder };
};
