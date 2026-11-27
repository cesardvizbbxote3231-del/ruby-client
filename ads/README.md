# Anuncios patrocinados de Ruby Client

La portada puede mostrar hasta dos tarjetas pequeñas de patrocinadores o campañas de afiliado. No carga scripts de anuncios ni recopila datos del jugador. El enlace de afiliado o de campaña puede proporcionar al patrocinador sus propias métricas de clics y conversiones.

## Publicar una campaña

Edita `campaigns.json` en la rama `main` del repositorio público. Ruby Client consulta el archivo al abrir Inicio y conserva en caché la última versión válida durante 30 minutos. No hace falta publicar una nueva versión del launcher para cambiar una campaña.

```json
{
  "version": 1,
  "campaigns": [
    {
      "id": "patrocinador-2026-12",
      "enabled": true,
      "sponsor": "Nombre del patrocinador",
      "title": "Título breve de la promoción",
      "description": "Una descripción clara y corta.",
      "cta": "Ver promoción",
      "targetUrl": "https://patrocinador.example/campana?utm_source=ruby-client",
      "imageUrl": "https://raw.githubusercontent.com/cesardvizbbxote3231-del/ruby-client/main/ads/media/patrocinador.webp",
      "startsAt": "2026-12-01T00:00:00Z",
      "endsAt": "2026-12-31T23:59:59Z"
    }
  ]
}
```

Sube la creatividad a `ads/media/` y usa su URL `raw.githubusercontent.com` en `imageUrl`. El enlace de destino debe ser HTTPS. Para retirar una campaña, pon `enabled` en `false` o quítala del arreglo.

Publica anuncios solo con autorización del patrocinador y etiqueta claramente las tarjetas como patrocinadas. Ruby Client no registra impresiones ni datos personales; usa un enlace de afiliado o una herramienta del patrocinador para medir conversiones. El repositorio público por sí solo no crea ingresos: necesitas un acuerdo comercial o una cuenta de afiliado aprobada.
