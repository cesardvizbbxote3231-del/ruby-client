const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { pipeline } = require('stream/promises'), { Readable, Transform } = require('stream');
const UA = { 'User-Agent': `ruby-client/${require('../../package.json').version}` };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function withTimeout(ms, parentSignal, fn) {
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    const error = new Error(`La solicitud superó ${ms} ms.`);
    error.name = 'TimeoutError'; error.code = 'ETIMEDOUT'; controller.abort(error);
  }, ms);
  timeout.unref?.();
  const abort = () => controller.abort(parentSignal.reason);
  if (parentSignal?.aborted) abort();
  else parentSignal?.addEventListener('abort', abort, { once: true });
  try { return await fn(controller.signal); }
  finally { clearTimeout(timeout); parentSignal?.removeEventListener('abort', abort); }
}
async function retry(fn, n = 3, base = 400) {
  let err;
  for (let i = 0; i < n; i++) { try { return await fn(i); } catch (e) { err = e; if (e.noRetry) throw e; await sleep(base * (i + 1) ** 2); } }
  throw err;
}
function friendlyConnectionError(url, error) {
  const code = error.cause?.code || error.code || '';
  const host = (() => { try { return new URL(url).host; } catch { return 'el servicio remoto'; } })();
  const reason = /ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED/i.test(code + ' ' + error.message)
    ? `No se pudo resolver ${host}. Revisa DNS, Internet, VPN o proxy.`
    : /Timeout|timed out|aborted/i.test(error.name + ' ' + error.message)
      ? `${host} tardó demasiado en responder. Comprueba la conexión e inténtalo de nuevo.`
      : `No se pudo conectar con ${host}. Comprueba Internet, VPN, proxy o firewall.`;
  const friendly = new Error(reason); friendly.code = code || 'NETWORK_ERROR'; friendly.cause = error; return friendly;
}
async function json(url, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs) || 12000, attempts = Number(opts.attempts) || 2;
  const { timeoutMs: _timeout, attempts: _attempts, ...fetchOpts } = opts;
  try {
    return await retry(async () => {
      return withTimeout(timeoutMs, fetchOpts.signal, async signal => {
        const r = await fetch(url, { ...fetchOpts, signal, headers: { ...UA, ...(fetchOpts.headers || {}) } });
        if (!r.ok) {
          const t = await r.text().catch(() => ''), e = new Error(`HTTP ${r.status} (${new URL(url).host})${t ? ': ' + t.slice(0, 160) : ''}`);
          e.status = r.status; if (r.status >= 400 && r.status < 500 && r.status !== 429) e.noRetry = true; throw e;
        }
        return r.json();
      });
    }, attempts, 300);
  } catch (error) {
    if (error.status) throw error;
    throw friendlyConnectionError(url, error);
  }
}
const hashFile = (f, algo = 'sha1') => new Promise((res, rej) => {
  const h = crypto.createHash(algo); fs.createReadStream(f).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej);
});
// Descarga a un .part, verifica el hash y renombra: una descarga interrumpida nunca deja un archivo corrupto.
async function download(url, dest, { sha1, md5, onProgress } = {}) {
  const validExisting = async () => {
    if (!sha1 && !md5) return false;
    if (!fs.existsSync(dest)) return false;
    if (sha1 && (await hashFile(dest, 'sha1')) !== sha1) return false;
    if (md5 && (await hashFile(dest, 'md5')) !== md5) return false;
    return true;
  };
  if (await validExisting()) return false;
  try {
    return await retry(async () => withTimeout(60000, null, async signal => {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const tmp = dest + '.part', r = await fetch(url, { headers: UA, signal });
      if (!r.ok) { const e = new Error(`Descarga fallida (${r.status}): ${path.basename(dest)}`); e.status = r.status; if (r.status < 500 && r.status !== 429) e.noRetry = true; throw e; }
      const total = Number(r.headers.get('content-length')) || 0; let received = 0;
      const meter = new Transform({ transform(chunk, enc, cb) { received += chunk.length; if (onProgress) onProgress({ received, total, pct: total ? Math.floor(received * 100 / total) : null }); cb(null, chunk); } });
      try {
        await pipeline(Readable.fromWeb(r.body), meter, fs.createWriteStream(tmp), { signal });
        if (sha1 && (await hashFile(tmp, 'sha1')) !== sha1) throw new Error('Hash SHA-1 incorrecto: ' + path.basename(dest));
        if (md5 && (await hashFile(tmp, 'md5')) !== md5) throw new Error('Hash MD5 incorrecto: ' + path.basename(dest));
        fs.renameSync(tmp, dest); return true;
      } catch (error) { fs.rmSync(tmp, { force: true }); if (/^Hash /.test(error.message || '')) error.noRetry = true; throw error; }
    }), 3, 300);
  } catch (error) {
    if (error.status || /^Hash /.test(error.message)) throw error;
    throw friendlyConnectionError(url, error);
  }
}
async function pool(items, fn, n = 6) {
  let i = 0, failure = null;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (!failure && i < items.length) {
      const item = items[i++];
      try { await fn(item); } catch (error) { failure ||= error; }
    }
  });
  // Wait for already-running requests before returning the first error. This
  // avoids downloads continuing in the background after the UI unlocks.
  await Promise.all(workers);
  if (failure) throw failure;
}
function safeJoin(base, rel) { const t = path.resolve(base, rel); if (t !== path.resolve(base) && !t.startsWith(path.resolve(base) + path.sep)) throw new Error('Ruta no permitida: ' + rel); return t; }
module.exports = { UA, sleep, retry, json, download, hashFile, pool, safeJoin };
