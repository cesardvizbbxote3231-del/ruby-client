# Arquitectura y alcance actual

- Electron con contexto aislado: `main.js`, `preload.js`, handlers IPC en `src/main/app.js` y UI en `src/renderer/`.
- Cuentas multiusuario Premium Microsoft/Xbox con `msmc`, renovaci?n al iniciar y token cifrado con `safeStorage`. Si el cifrado del sistema no est? disponible, solicita autenticaci?n en cada sesi?n.
- Cuentas offline m?ltiples en `src/main/accounts.js`; UUID offline est?ndar, sin contrase?as ni tokens.
- Skins oficiales para vista previa y skins PNG locales opcionales, con validaci?n de dimensiones y previsualizaci?n 3D.
- Perfiles de juego separados, cat?logo de versiones, cargadores, mods y opciones de Java/RAM por perfil.

Las cuentas offline no validan la licencia Minecraft Java y no acceden a servidores que exigen autenticaci?n oficial. Las skins PNG importadas no cambian la skin oficial.
