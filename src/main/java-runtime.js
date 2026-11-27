'use strict';

const normalizeArch = value => {
  const arch = String(value || '').trim().toLowerCase().replace(/[\s-]/g, '_');
  if (/^(?:x64|amd64|x86_64|x86_64h)$/.test(arch)) return 'x64';
  if (/^(?:ia32|x86|i[3-6]86|win32)$/.test(arch)) return 'x86';
  if (/^(?:arm64|aarch64|armv8|armv8l)$/.test(arch)) return 'arm64';
  return null;
};

function hostArch(platform = process.platform, env = process.env, nodeArch = process.arch) {
  const native = platform === 'win32'
    ? (env.PROCESSOR_ARCHITEW6432 || env.PROCESSOR_ARCHITECTURE || nodeArch)
    : nodeArch;
  return normalizeArch(native) || normalizeArch(nodeArch);
}

function adoptiumArch(arch) {
  return ({ x64: 'x64', x86: 'x86', arm64: 'aarch64' })[normalizeArch(arch)] || null;
}

function javaArch(properties = {}) {
  const name = normalizeArch(properties['os.arch']);
  if (name) return name;
  const bits = String(properties['sun.arch.data.model'] || '');
  return bits === '32' ? 'x86' : bits === '64' ? 'x64' : null;
}

function isArchCompatible(info, expected = hostArch()) {
  const actual = normalizeArch(info && info.arch);
  return !!expected && !!actual && actual === expected;
}

function javaMajorFallback(versionId) {
  const id = String(versionId || '');
  let major, minor, patch;
  let match = /^1\.(\d+)(?:\.(\d+))?(?:$|[-+])/.exec(id);
  if (match) { major = 1; minor = Number(match[1]); patch = Number(match[2] || 0); }
  else {
    match = /^(\d+)\.(\d+)(?:\.(\d+))?(?:$|[-+])/.exec(id);
    if (!match) return 8;
    major = Number(match[1]); minor = Number(match[2]); patch = Number(match[3] || 0);
  }
  if (major >= 26) return 25;
  if (major > 1 || (major === 1 && (minor >= 21 || (minor === 20 && patch >= 5)))) return 21;
  if (major === 1 && minor >= 18) return 17;
  if (major === 1 && minor === 17) return 16;
  return 8;
}

module.exports = { normalizeArch, hostArch, adoptiumArch, javaArch, isArchCompatible, javaMajorFallback };
