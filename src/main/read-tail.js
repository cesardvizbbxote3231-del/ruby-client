const fs = require('fs');

// Bound diagnostic reads so a long-running launcher cannot freeze its UI
// while the logs window refreshes.
module.exports = function readTail(file, maxLines = 500, maxBytes = 1024 * 1024) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    if (!size) return [];
    const length = Math.min(size, maxBytes), start = size - length, buffer = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buffer, 0, length, start);
    let text = buffer.subarray(0, bytesRead).toString('utf8');
    if (start > 0) { const newline = text.indexOf('\n'); text = newline < 0 ? '' : text.slice(newline + 1); }
    return text.split(/\r?\n/).slice(-Math.max(1, maxLines));
  } catch { return []; }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
};
