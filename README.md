# Ruby Client

Launcher comunitario para Minecraft Java, con gestión de versiones, instancias, mods y modpacks. Ruby Client no está afiliado a Mojang Studios ni a Microsoft.

## Descargar

Abre la pestaña **Releases** de este repositorio y descarga el archivo para tu sistema:

- **Windows:** ejecuta `Ruby-Client-Setup-*.exe`. La primera versión que incluya el canal de actualización debe instalarse manualmente; las siguientes se descargarán desde Ruby Client y se aplicarán al cerrarlo.
- **CachyOS, Arch y derivados:** instala `Ruby-Client-*.pkg.tar.zst` con `sudo pacman -U ./Ruby-Client-*.pkg.tar.zst`. El paquete evita montar la AppImage cada vez que abres el launcher. El destino Pacman de electron-builder sigue en beta.
- **Otras distribuciones Linux:** descarga la AppImage, hazla ejecutable con `chmod +x Ruby-Client-*.AppImage` y ábrela. La AppImage conserva las actualizaciones automáticas integradas.

## Desarrollo local

Requiere Node.js 22.12 o superior.

```powershell
npm ci
npm start
```

Para generar instaladores de Windows y Linux:

```powershell
npm run dist
npm run dist:linux
```

La publicación de versiones se hace mediante etiquetas `vX.Y.Z`; el flujo de GitHub Actions valida la versión, ejecuta las pruebas y publica los instaladores para Windows y Linux. El proceso está descrito en [docs/ACTUALIZACIONES.md](docs/ACTUALIZACIONES.md).

## Seguridad

No guardes tokens, claves de API ni certificados de firma en el repositorio. Las credenciales de publicación pertenecen al entorno de GitHub Actions y no al launcher instalado por los usuarios.
