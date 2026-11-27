# Ruby Mail y Discord Rich Presence

## Ruby Mail: estado y arquitectura

El launcher contiene el cliente del buzón, caché persistente (`mail-cache.json`), interfaz de administración, historial local de notificaciones y un cliente HTTPS. No incluye un servidor remoto: sin configurar un backend real, el launcher muestra el buzón como pendiente y no crea mensajes ficticios.

Configura la URL base HTTPS en **Ajustes → Ruby Mail y Discord**. HTTP solo se admite para `localhost` durante desarrollo. Si se habilita la opción para entregas dirigidas, Ruby envía el nombre del jugador activo mediante `X-Ruby-Player`; esa preferencia está desactivada por defecto. No se envían UUID, tokens de Microsoft, contraseña de administrador ni otros datos de cuenta.

### API que debe implementar el backend

Todas las respuestas deben ser JSON, con límites de petición, validación de contenido, TLS, rate limits y logs sin credenciales. Los endpoints de administración deben requerir roles verificados por el servidor. El JWT administrativo se conserva solo en memoria en el cliente y se descarta al cerrar sesión o salir de Ruby.

| Método y ruta | Propósito |
| --- | --- |
| `GET /v1/mail/inbox` | Devuelve `{ "messages": [{ "id", "title", "body", "sender", "type", "important", "publishedAt" }] }`. Acepta `If-None-Match` y puede responder `304`. El servidor aplica visibilidad; si recibe `X-Ruby-Player`, puede usar ese nick como destino no verificado. No utilices el nick como identidad segura. |
| `POST /v1/admin/session` | Recibe `{ "username", "password" }` por HTTPS y devuelve `{ "accessToken", "expiresAt" }`. Requiere MFA/roles y tokens cortos/revocables en producción. |
| `POST /v1/admin/session/revoke` | Revoca el bearer de la sesión actual al cerrar sesión; requiere bearer válido. |
| `POST /v1/admin/messages` | Requiere bearer admin. Acepta `{ "title", "body", "type", "important", "recipients": { "type": "all" } o { "type": "user", "id": "..." }, "publishAt": "ISO-8601" o null }`. Devuelve el anuncio persistido/aceptado. El backend gestiona destinatarios, programación, auditoría y distribución. |
| `GET /v1/admin/messages?limit=100` | Historial administrativo; requiere rol admin. |
| `DELETE /v1/admin/messages/:id` | Elimina/revoca un anuncio; requiere rol admin y registro de auditoría. |

El envío masivo, la segmentación, la programación, la autenticación administrativa y la distribución solo se vuelven reales al desplegar ese servidor. El cliente no contiene una clave de servicio ni una credencial administrativa.

## Discord Rich Presence

El cliente usa el IPC local de Discord (socket/pipe) desde el proceso principal, no un bot ni una API remota. Configura en [Discord Developer Portal](https://discord.com/developers/applications) una aplicación pública de Ruby Client, copia su Application ID en Ajustes y carga una imagen cuadrada con la clave `xtl_logo`. Rich Presence debe estar activado también en el cliente Discord del usuario.

Los estados usan la pestaña real del launcher y datos de perfil/versión/tiempo de sesión. No incluyen nombre de cuenta, UUID, tokens o mundo/servidor. El usuario puede apagar la integración en cualquier momento; un fallo o ausencia de Discord no bloquea Ruby. La integración está basada en el protocolo RPC local documentado por Discord; su biblioteca `discord-rpc` está marcada como obsoleta por el propio proyecto, por eso Ruby no la incorpora como dependencia. Referencias: [Rich Presence](https://discord.com/developers/docs/platform/rich-presence) y [protocolo RPC local](https://github.com/discord/discord-rpc/blob/master/documentation/hard-mode.md).

## Pendiente de despliegue

- Desplegar la API Ruby Mail con almacenamiento, colas de publicación, autenticación de usuarios/admin, permisos, retención y monitorización.
- Configurar la URL HTTPS en cada distribución del launcher.
- Crear la aplicación de Discord y cargar `xtl_logo` en sus assets.
- Probar envío/recepción entre dos usuarios contra el backend antes de anunciar la función como servicio disponible.
- Ruby Social, Activity y Statistics siguen pendientes; el cliente no muestra chats, amigos ni estadísticas inventadas. Ruby News se entrega como mensajes de tipo `news` cuando haya un backend Mail configurado. Ruby Updates y Ruby Themes usan las funciones existentes del launcher.
- “Quitar de mi buzón” oculta el mensaje en la caché local de ese dispositivo; la revocación/eliminación global corresponde al endpoint administrativo protegido.
- El estado leído/no leído también se conserva por dispositivo. Sin identidad de usuario verificada, el cliente no altera la lectura de otras sesiones.
