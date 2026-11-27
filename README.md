# Ruby Client

Launcher comunitario para Minecraft Java, con gestión de versiones, instancias, mods y modpacks. Ruby Client no está afiliado a Mojang Studios ni a Microsoft.

## Descargar

Abre la pestaña **Releases** de este repositorio y descarga el instalador más reciente de Windows. La primera versión que incluya el canal de actualización automático debe instalarse manualmente; las siguientes se descargarán desde Ruby Client y se aplicarán al cerrar el launcher.

## Desarrollo local

Requiere Node.js 20 o superior.

```powershell
npm ci
npm start
```

Para generar un instalador de Windows:

```powershell
npm run dist
```

La publicación de versiones se hace mediante etiquetas `vX.Y.Z`; el flujo de GitHub Actions valida la versión y publica el instalador de Windows junto con los metadatos del actualizador. El proceso está descrito en [docs/ACTUALIZACIONES.md](docs/ACTUALIZACIONES.md).

## Seguridad

No guardes tokens, claves de API ni certificados de firma en el repositorio. Las credenciales de publicación pertenecen al entorno de GitHub Actions y no al launcher instalado por los usuarios.
