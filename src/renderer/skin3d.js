// Renderizador 2D de skins: compone la textura de Minecraft en un retrato
// estático de píxel. No crea canvases WebGL ni geometría 3D deformable.
const Skin = (() => {
  const imageCache = new Map();
  const renderCache = new Map();
  const renderGeneration = new WeakMap();
  const CACHE_LIMIT = 180;
  const RENDER_REVISION = 'flat-skin-cape-rear-v5';
  let canvas = null;

  const loadImage = src => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('No se pudo leer la textura PNG de la skin.'));
    image.src = src;
  });

  async function image(src) {
    if (!src) return null;
    let pending = imageCache.get(src);
    if (!pending) {
      pending = loadImage(src);
      imageCache.set(src, pending);
      pending.catch(() => imageCache.delete(src));
      if (imageCache.size > 20) imageCache.delete(imageCache.keys().next().value);
    }
    return pending;
  }

  const box = (u, v, w, h, d) => ({
    top: [u + d, v, w, d], bottom: [u + d + w, v, w, d],
    right: [u, v + d, d, h], front: [u + d, v + d, w, h],
    left: [u + d + w, v + d, d, h], back: [u + d + w + d, v + d, w, h]
  });

  function modelLayout(height, variant) {
    const legacy = Number(height) < 64;
    const slim = !legacy && String(variant).toUpperCase() === 'SLIM';
    const arm = slim ? 3 : 4;
    const parts = [
      { id: 'head', size: [8, 8, 8], uv: [0, 0], outer: legacy ? null : [32, 0], pos: [0, -12] },
      { id: 'body', size: [8, 12, 4], uv: [16, 16], outer: legacy ? null : [16, 32], pos: [0, -2] },
      { id: 'right-arm', size: [arm, 12, 4], uv: [40, 16], outer: legacy ? null : [40, 32], pos: [-(4 + arm / 2), -2] },
      { id: 'left-arm', size: [arm, 12, 4], uv: legacy ? [40, 16] : [32, 48], outer: legacy ? null : [48, 48], pos: [4 + arm / 2, -2], mirror: legacy },
      { id: 'right-leg', size: [4, 12, 4], uv: [0, 16], outer: legacy ? null : [0, 32], pos: [-2, 10] },
      { id: 'left-leg', size: [4, 12, 4], uv: legacy ? [0, 16] : [16, 48], outer: legacy ? null : [0, 48], pos: [2, 10], mirror: legacy }
    ];
    return { legacy, model: slim ? 'SLIM' : 'CLASSIC', slim, armWidth: arm, parts };
  }

  function drawRegion(ctx, source, rect, x, y, width, height, mirror = false) {
    if (!rect || rect[2] <= 0 || rect[3] <= 0) return;
    ctx.save();
    if (mirror) {
      ctx.translate(x + width, y);
      ctx.scale(-1, 1);
      ctx.drawImage(source, rect[0], rect[1], rect[2], rect[3], 0, 0, width, height);
    } else {
      ctx.drawImage(source, rect[0], rect[1], rect[2], rect[3], x, y, width, height);
    }
    ctx.restore();
  }

  function drawCapeBehind(ctx, cape, centerX, top, scale) {
    if (!cape || cape.width < 22 || cape.height < 17) return;
    // El atlas de capa de 64 × 32 separa las caras delantera y trasera:
    // para la vista de espalda se usa la cara trasera (x=12), no la delantera.
    const capeWidth = 10 * scale, capeHeight = 16 * scale;
    const x = Math.round(centerX - capeWidth / 2), y = Math.round(top + 8 * scale);
    drawRegion(ctx, cape, [12, 1, 10, 16], x, y, capeWidth, capeHeight);
  }

  function drawCapeOnBack(ctx, cape, centerX, top, scale) {
    if (!cape || cape.width < 22 || cape.height < 17) return;
    // En un sprite plano la capa detrás del cuerpo quedaría completamente
    // tapada. Componer su cara trasera solo sobre el torso la hace legible en
    // esta vista; la pestaña Skin y la vista frontal no se modifican.
    const torsoX = Math.round(centerX - 4 * scale);
    ctx.save();
    ctx.beginPath();
    ctx.rect(torsoX, top + 8 * scale, 8 * scale, 12 * scale);
    ctx.clip();
    drawRegion(ctx, cape, [12, 1, 10, 16], centerX - 5 * scale, top + 8 * scale, 10 * scale, 16 * scale);
    ctx.restore();
  }

  function renderSprite(ctx, skin, cape, variant, view, width, height) {
    const layout = modelLayout(skin.height, variant);
    const scale = Math.max(2, Math.floor(Math.min((height - 12) / 32, (width - 12) / (layout.armWidth * 2 + 8))));
    const torsoW = 8 * scale, armW = layout.armWidth * scale;
    const centerX = Math.round(width / 2), torsoX = centerX - torsoW / 2;
    const top = Math.round((height - 32 * scale) / 2);
    const front = view !== 'back';
    const faceName = front ? 'front' : 'back';
    const idPos = {
      head: [torsoX, top], body: [torsoX, top + 8 * scale],
      'right-arm': [torsoX - armW, top + 8 * scale], 'left-arm': [torsoX + torsoW, top + 8 * scale],
      'right-leg': [torsoX, top + 20 * scale], 'left-leg': [torsoX + 4 * scale, top + 20 * scale]
    };
    ctx.clearRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = false;

    // En la pestaña de capa se muestra la espalda: la capa queda detrás del
    // cuerpo, con su UV trasera estándar de Minecraft.
    if (!front && cape) drawCapeBehind(ctx, cape, centerX, top, scale);

    const drawLayer = outer => {
      for (const part of layout.parts) {
        const uv = outer ? part.outer : part.uv;
        if (!uv) continue;
        const [x, y] = idPos[part.id];
        const rects = box(uv[0], uv[1], ...part.size);
        const rect = rects[faceName];
        drawRegion(ctx, skin, rect, x, y, part.size[0] * scale, part.size[1] * scale, !!part.mirror);
      }
    };
    // Primero las texturas base y después overlays, para que las transparencias
    // de sombrero, chaqueta, mangas y pantalón respeten el atlas original.
    drawLayer(false);
    if (!layout.legacy) drawLayer(true);
    if (!front && cape) drawCapeOnBack(ctx, cape, centerX, top, scale);
  }

  const digest = value => {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(36);
  };

  async function thumbnail(src, variant = 'CLASSIC', capeSrc = null, options = {}) {
    if (!src) return null;
    const width = Math.max(64, Math.min(512, Number(options.width) || 192));
    const height = Math.max(80, Math.min(512, Number(options.height) || 288));
    const view = options.view === 'back' ? 'back' : 'front';
    const key = [RENDER_REVISION, digest(src), String(variant).toUpperCase(), capeSrc ? digest(capeSrc) : '-', view, width, height].join(':');
    if (renderCache.has(key)) {
      const cached = renderCache.get(key);
      renderCache.delete(key);
      renderCache.set(key, cached);
      return cached;
    }
    try {
      const [skin, cape] = await Promise.all([image(src), capeSrc ? image(capeSrc).catch(() => null) : null]);
      const target = canvas || (canvas = document.createElement('canvas'));
      target.width = width;
      target.height = height;
      const ctx = target.getContext('2d', { alpha: true });
      if (!ctx) return null;
      renderSprite(ctx, skin, cape, variant, view, width, height);
      const result = target.toDataURL('image/png');
      renderCache.set(key, result);
      while (renderCache.size > CACHE_LIMIT) renderCache.delete(renderCache.keys().next().value);
      return result;
    } catch (error) {
      console.warn('Ruby: no se pudo componer la imagen de skin.', error);
      return null;
    }
  }

  async function showImage(element, src, variant = 'CLASSIC', capeSrc = null, options = {}) {
    if (!element || !src) return null;
    const generation = (renderGeneration.get(element) || 0) + 1;
    renderGeneration.set(element, generation);
    const data = await thumbnail(src, variant, capeSrc, options);
    if (!data || !element.isConnected || renderGeneration.get(element) !== generation) return null;
    const picture = document.createElement('img');
    picture.className = options.className || 'skin-static-image';
    picture.src = data;
    picture.alt = options.alt || 'Skin de Minecraft';
    picture.draggable = false;
    picture.decoding = 'async';
    picture.dataset.model = modelLayout(64, variant).model;
    picture.dataset.view = options.view === 'back' ? 'back' : 'front';
    picture.dataset.hasCape = String(!!capeSrc);
    element.replaceChildren(picture);
    return picture;
  }

  async function head(src, px = 64) {
    const img = await image(src);
    if (!img) return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 8, 8, 8, 8, 0, 0, px, px);
    if (img.height >= 64) ctx.drawImage(img, 40, 8, 8, 8, 0, 0, px, px);
    return canvas.toDataURL('image/png');
  }

  function inspectLayout(width = 64, height = 64, variant = 'CLASSIC') {
    const layout = modelLayout(height, variant);
    const atlasWidth = Number(width) || 64, atlasHeight = Number(height) || 64;
    return {
      legacy: layout.legacy, model: layout.model, armWidth: layout.armWidth, outerDilation: .5,
      parts: layout.parts.map(part => ({ id: part.id, size: [...part.size], uv: box(part.uv[0], part.uv[1], ...part.size), outer: part.outer ? box(part.outer[0], part.outer[1], ...part.size) : null, mirror: !!part.mirror })),
      atlas: { width: atlasWidth, height: atlasHeight }
    };
  }

  function dispose(element) {
    if (element) renderGeneration.set(element, (renderGeneration.get(element) || 0) + 1);
  }

  return { head, thumbnail, showImage, dispose, inspectLayout };
})();
