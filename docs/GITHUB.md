# Publicar Ruby Client en GitHub

Sube el contenido de esta carpeta como raíz del repositorio principal. No incluyas `node_modules`, `dist*`, cachés, archivos `.env`, tokens ni certificados; `.gitignore` ya excluye dependencias, compilaciones y secretos comunes.

## Inicializar el repositorio

Desde esta carpeta (la que contiene `package.json`):

```powershell
git init -b main
git add -A
git status
git commit -m "Ruby Client 1.0.65"
git remote add origin https://github.com/TU_USUARIO/ruby-client.git
git push -u origin main
```

Antes del primer push, revisa `git status` y confirma que no aparezcan compilados, datos locales ni claves. No uses `--force`; si GitHub creó un README inicial, integra ese commit con `git pull --rebase origin main` y vuelve a subir.

## Primera Release actualizable

Activa GitHub Actions y sube una etiqueta que coincida con la versión de `package.json` y `package-lock.json`:

```powershell
git tag v1.0.65
git push origin v1.0.65
```

El flujo ejecuta las pruebas, compila Windows y Linux, y publica ambos instaladores en una sola Release. Windows recibe un instalador `.exe`; Linux recibe una AppImage y metadatos para `electron-updater`. Esta primera instalación se descarga manualmente; las versiones siguientes se entregan desde Ruby Client. Consulta [ACTUALIZACIONES.md](ACTUALIZACIONES.md) para publicar las próximas.

## Compilaciones de prueba

Un push a `main` ejecuta la matriz de compilación y deja artefactos de Windows, macOS y Linux en **Actions**. Esos artefactos sirven para probar; las Releases estables de Windows y Linux se crean con etiquetas `vX.Y.Z`.
