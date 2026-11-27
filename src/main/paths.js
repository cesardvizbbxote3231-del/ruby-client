const path = require('path'), os = require('os');
module.exports = function makePaths(base) {
  const p = (...a) => path.join(base, ...a);
  const officialMinecraft = process.platform === 'win32'
    ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), '.minecraft')
    : process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support', 'minecraft')
      : path.join(os.homedir(), '.minecraft');
  return {
    base, root: p('minecraft'), profiles: p('profiles'), java: p('java'), cache: p('cache'), logs: p('logs'), skins: p('cache', 'skins'),
    officialMinecraft, officialSaves: path.join(officialMinecraft, 'saves'),
    settings: p('settings.json'), accounts: p('accounts.json'),
    profileDir(id) { if (!/^[a-z0-9_-]{3,40}$/.test(String(id))) throw new Error('Perfil no válido'); return p('profiles', id); }
  };
};
