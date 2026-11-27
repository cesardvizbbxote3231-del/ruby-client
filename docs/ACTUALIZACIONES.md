# Actualizaciones públicas de Ruby Client

Ruby Client usa `electron-updater` y Releases públicas de GitHub. El instalador de una Release incluye el canal GitHub dentro de `resources/app-update.yml`; no contiene un token. GitHub Actions usa su token temporal solo para crear la Release y subir archivos.

## Primera versión actualizable

La versión anterior no tenía configurado un feed de actualizaciones. Los usuarios que ya tengan una versión anterior deberán instalar manualmente la primera Release creada con este flujo. Esa versión queda configurada para recibir las siguientes automáticamente.

1. Publica este código en la rama `main` del repositorio público de Ruby Client y activa GitHub Actions.
2. Confirma que `package.json` y `package-lock.json` tengan el mismo número de versión.
3. Crea y sube una etiqueta que coincida exactamente con la versión, por ejemplo `v1.0.65`:

   ```powershell
   git tag v1.0.65
   git push origin v1.0.65
   ```

4. El flujo valida la versión, ejecuta las pruebas y publica una Release estable de Windows con el instalador y `latest.yml` / `.blockmap`.
5. Comparte el enlace público de esa Release para la instalación inicial.

## Publicar cada actualización posterior

Incrementa `version` en `package.json` y `package-lock.json`, haz push de esos cambios a `main` y crea una etiqueta con el mismo número. Por ejemplo, para `1.0.66`:

```powershell
git tag v1.0.66
git push origin v1.0.66
```

Los launchers instalados desde una Release compatible buscan la actualización en segundo plano después de arrancar; la descarga se instala al cerrar Ruby Client. El botón **Buscar actualizaciones** permite comprobarla manualmente. No reemplaces una Release publicada usando la misma versión: publica siempre un número mayor.

## Seguridad y límites

- El repositorio de Releases debe ser público para que cualquier instalación pueda consultar el canal sin credenciales.
- No pongas `GH_TOKEN`, tokens personales ni claves de firma dentro del código, `package.json`, el instalador ni archivos del juego. El token de Actions solo se usa durante la publicación.
- El flujo publica el instalador de Windows. Los compilados macOS/Linux de la rama `main` siguen siendo artefactos de Actions y todavía no reciben este canal de autoactualización.
- Sin certificado de firma, Windows puede mostrar una advertencia de editor desconocido. La actualización automática no elimina esa advertencia.
