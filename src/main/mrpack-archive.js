const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const yauzl = require('yauzl');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { safeJoin } = require('./net');

const MAX_ENTRIES = 100000;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const MAX_OVERRIDE_BYTES = 8 * 1024 * 1024 * 1024;

function openArchive(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, autoClose: false, validateEntrySize: true }, (error, zip) => error ? reject(error) : resolve(zip));
  });
}

function cleanArchivePath(raw) {
  const name = String(raw || '').replace(/\\/g, '/');
  if (!name || name.includes('\0') || name.includes(':') || name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').some(part => part === '..' || /[ .]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part))) {
    throw new Error(`El modpack contiene una ruta no segura: ${String(raw).slice(0, 120)}`);
  }
  return name;
}

function readEntry(zip, entry, limit = MAX_MANIFEST_BYTES) {
  return new Promise((resolve, reject) => {
    if (entry.uncompressedSize > limit) return reject(new Error('El manifiesto del modpack supera el tamaño permitido.'));
    zip.openReadStream(entry, (error, stream) => {
      if (error) return reject(error);
      const chunks = []; let size = 0;
      stream.on('data', chunk => {
        size += chunk.length;
        if (size > limit) { stream.destroy(new Error('El manifiesto del modpack supera el tamaño permitido.')); return; }
        chunks.push(chunk);
      });
      stream.once('error', reject);
      stream.once('end', () => resolve(Buffer.concat(chunks, size)));
    });
  });
}

async function inspect(file) {
  const zip = await openArchive(file);
  return new Promise((resolve, reject) => {
    const entries = []; let manifestEntry = null, manifestError = null, settled = false;
    const fail = error => { if (settled) return; settled = true; try { zip.close(); } catch {} reject(error); };
    zip.on('error', fail);
    zip.on('entry', entry => {
      if (entries.length >= MAX_ENTRIES) return fail(new Error('El modpack contiene demasiados archivos.'));
      let name;
      try { name = cleanArchivePath(entry.fileName); } catch (error) { return fail(error); }
      entries.push({ name, isDir: name.endsWith('/'), size: Number(entry.uncompressedSize) || 0 });
      if (name === 'modrinth.index.json') {
        if (manifestEntry) return fail(new Error('El modpack contiene más de un manifiesto.'));
        manifestEntry = readEntry(zip, entry).then(data => {
          try { return JSON.parse(data.toString('utf8')); }
          catch { throw new Error('El índice del modpack está dañado y no se pudo leer.'); }
        }).catch(error => { manifestError = error; return null; });
      }
      zip.readEntry();
    });
    zip.once('end', async () => {
      if (settled) return;
      try {
        if (manifestError) throw manifestError;
        if (!manifestEntry) throw new Error('El archivo no es un modpack de Modrinth (.mrpack)');
        const index = await manifestEntry;
        if (!index) throw new Error('No se pudo leer el manifiesto del modpack.');
        settled = true; zip.close(); resolve({ entries, index });
      } catch (error) { fail(error); }
    });
    zip.readEntry();
  });
}

async function extractOverrides(file, entries, dest, emit) {
  const prefixes = ['overrides/', 'client-overrides/'];
  const targets = entries.filter(entry => prefixes.some(prefix => entry.name.startsWith(prefix)));
  const total = targets.reduce((sum, entry) => sum + entry.size, 0);
  if (total > MAX_OVERRIDE_BYTES) throw new Error('Los archivos incluidos en el modpack superan el límite de extracción de Ruby Client.');
  if (!targets.length) return;

  const zip = await openArchive(file);
  await new Promise((resolve, reject) => {
    let extracted = 0, settled = false; const seenTargets = new Set();
    const closeWithError = error => {
      if (settled) return;
      settled = true;
      try { zip.close(); } catch {}
      reject(error);
    };
    zip.on('error', closeWithError);
    zip.on('entry', entry => {
      let name;
      try { name = cleanArchivePath(entry.fileName); } catch (error) { return closeWithError(error); }
      const prefix = prefixes.find(value => name.startsWith(value));
      if (!prefix) { zip.readEntry(); return; }
      const relative = name.slice(prefix.length);
      if (!relative) { zip.readEntry(); return; }
      let target;
      try { target = safeJoin(dest, relative); } catch (error) { return closeWithError(error); }
      const targetKey = path.resolve(target).toLowerCase();
      if (seenTargets.has(targetKey)) return closeWithError(new Error(`El modpack repite una ruta de instalación: ${relative}`));
      seenTargets.add(targetKey);
      const isDir = name.endsWith('/');
      const fileType = ((Number(entry.externalFileAttributes) || 0) >>> 16) & 0xF000;
      if (fileType === 0xA000) return closeWithError(new Error(`Ruby no extrae enlaces simbólicos del modpack: ${relative}`));
      if (isDir) {
        try { fs.mkdirSync(target, { recursive: true }); zip.readEntry(); }
        catch (error) { closeWithError(error); }
        return;
      }
      try { fs.mkdirSync(path.dirname(target), { recursive: true }); }
      catch (error) { return closeWithError(error); }
      const temp = `${target}.ruby-${crypto.randomBytes(5).toString('hex')}.part`;
      zip.openReadStream(entry, (error, stream) => {
        if (error) return closeWithError(error);
        let entryBytes = 0, lastReport = 0;
        const meter = new Transform({ transform(chunk, encoding, callback) {
          entryBytes += chunk.length; extracted += chunk.length;
          const now = Date.now();
          if (emit && (now - lastReport >= 150 || (total && extracted >= total))) {
            lastReport = now;
            emit('progress', { label: `Instalando archivos del pack · ${path.basename(relative)}`, cur: extracted, total });
          }
          callback(null, chunk);
        } });
        let writing;
        try { writing = pipeline(stream, meter, fs.createWriteStream(temp, { flags: 'wx' })); }
        catch (writeError) { try { stream.destroy(); } catch {} return closeWithError(writeError); }
        writing.then(() => {
          if (entryBytes !== Number(entry.uncompressedSize)) throw new Error(`El archivo ${path.basename(relative)} no pasó la verificación de tamaño.`);
          fs.renameSync(temp, target);
          zip.readEntry();
        }).catch(extractError => {
          try { fs.rmSync(temp, { force: true }); } catch {}
          closeWithError(extractError);
        });
      });
    });
    zip.once('end', () => { if (!settled) { settled = true; zip.close(); resolve(); } });
    zip.readEntry();
  });
}

module.exports = { inspect, extractOverrides };
