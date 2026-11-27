const fs = require('fs'), path = require('path'), readTail = require('./read-tail');
module.exports = function makeLog(dir, emit) {
  fs.mkdirSync(dir, { recursive: true });
  const file = () => path.join(dir, `xtl-${new Date().toISOString().slice(0, 10)}.log`);
  const redact = value => String(value).replace(/(--accessToken(?:=|\s+))\S+/gi, '$1[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED JWT]')
    .replace(/((?:access[_-]?token|refresh[_-]?token)\s*[:=]\s*["']?)[^\s,"']+/gi, '$1[REDACTED]');
  const w = (lvl, msg) => { const line = `${new Date().toISOString()} [${lvl}] ${redact(msg)}`; try { fs.appendFileSync(file(), line + '\n'); } catch {} if (emit) emit('log:line', line); return line; };
  return {
    dir, file, info: m => w('INFO', m), warn: m => w('WARN', m), error: m => w('ERROR', m),
    tail(n = 300) { return readTail(file(), n, 1024 * 1024).map(redact); },
    clear() { for (const f of fs.readdirSync(dir)) if (f.endsWith('.log')) fs.rmSync(path.join(dir, f)); }
  };
};
