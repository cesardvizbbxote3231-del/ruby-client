'use strict';

// La etiqueta de GitHub Actions fija el repositorio de actualizaciones dentro
// del instalador. No se incluye ningún token en la aplicación distribuida.
const repoPath = String(process.env.GITHUB_REPOSITORY || '').trim();
const match = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(repoPath);
if (!match) {
  throw new Error('GITHUB_REPOSITORY debe tener el formato propietario/repositorio para crear un instalador actualizable.');
}

const appBuild = require('../package.json').build;
module.exports = {
  ...appBuild,
  publish: [{
    provider: 'github',
    owner: match[1],
    repo: match[2],
    releaseType: process.env.RUBY_RELEASE_TYPE === 'draft' ? 'draft' : 'release',
    publishAutoUpdate: true
  }]
};
