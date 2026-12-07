// Smoke test of the real renderer with the same IPC handlers used by Electron.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');
const { boot, FakeClient, tmp } = require('./helpers');

(async () => {
  const errors = [];
  let browser, x, page, browserProfile, capeSource;
  try {
    x = boot({ client: FakeClient, onEvent: (channel, data) => {
      if (page) page.evaluate(([c, d]) => window.__emit?.(c, d), [channel, data]).catch(() => {});
    } });
    const account = await x.call('acc:offline', { name: 'TestPlayer' });
    const profile = await x.call('profile:create', { name: 'Perfil diagnóstico', mc: '1.20.1', loader: 'vanilla' });
    const alternateProfile = await x.call('profile:create', { name: 'Perfil alternativo', mc: '1.20.1', loader: 'vanilla' });
    const profileDir = x.app.services.paths.profileDir(profile.id);
    fs.writeFileSync(path.join(profileDir, 'resourcepacks', 'test-pack.zip'), 'kept for quarantine');

    const repoRoot = path.resolve(__dirname, '..');
    const browserExe = process.env.PLAYWRIGHT_EXECUTABLE_PATH || [
      chromium.executablePath(),
      ...(process.platform === 'win32' ? [
        path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
      ] : process.platform === 'darwin' ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium'
      ] : [
        '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable', '/snap/bin/chromium'
      ])
    ].find(candidate => candidate && fs.existsSync(candidate));
    if (!browserExe) throw new Error('No se encontró Chromium. Instálalo con `npx playwright-core install chromium` o define PLAYWRIGHT_EXECUTABLE_PATH.');
    browserProfile = tmp('ruby-client-ui-');
    browser = await chromium.launchPersistentContext(browserProfile, { executablePath: browserExe, headless: true, viewport: { width: 1280, height: 800 }, ...(process.env.XTL_TEST_WEBGL?{args:['--enable-webgl','--ignore-gpu-blocklist','--use-angle=swiftshader','--use-gl=angle']}: {}) });
    page = await browser.newPage();
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('pageerror', error => errors.push(error.message));
    await page.exposeFunction('__invoke', async (channel, args) => {
      const result = await x.app.invoke(channel, args);
      return result.ok ? result : { ok: false, error: result.error, code: result.code, log: result.log, diagnosis: result.diagnosis };
    });
    await page.addInitScript(() => {
      const listeners = {};
      window.__emit = (channel, data) => (listeners[channel] || []).forEach(fn => fn(data));
      window.api = {
        async invoke(channel, args) {
          const result = await window.__invoke(channel, args);
          if (!result.ok) {
            const error = new Error(result.error); error.code = result.code; error.log = result.log; error.diagnosis = result.diagnosis; throw error;
          }
          return result.data;
        },
        on(channel, callback) { (listeners[channel] = listeners[channel] || []).push(callback); return () => {}; }
      };
    });
    await page.goto(pathToFileURL(path.resolve(__dirname, '../src/renderer/index.html')).href);
    await page.waitForFunction(([accountId, profileIds]) => window.X?.S.accounts.some(account => account.id === accountId) && profileIds.every(id => window.X.S.profiles.some(profile => profile.id === id)), [account.id, [profile.id, alternateProfile.id]], { timeout: 15000 });
    assert.equal(await page.textContent('#pt'), 'Inicio');
    // The startup bridge resolves before the renderer's queued async view paint.
    // Wait for the view itself so this smoke test doesn't race the initial render.
    await page.waitForFunction(() => window.X?.S.booted === true, null, { timeout: 15000 });
    await page.waitForSelector('#home #home-profile-trigger', { state: 'visible', timeout: 10000 });
    assert.match(await page.textContent('#home'), /TestPlayer/);
    assert.match(await page.textContent('#home'), /Perfil diagnóstico/);
    assert.equal(await page.locator('#home #home-profile-trigger').count(), 1, 'el hero ofrece cambio rápido de instancia');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--acc').trim()), '#e53950', 'la interfaz usa el acento carmesí');
    await page.click('#home-profile-trigger');
    await page.waitForSelector('#home-profile-options [role="option"]', { state: 'visible' });
    await page.click(`#home-profile-options [data-id="${alternateProfile.id}"]`);
    await page.waitForFunction(id => X.S.settings.activeProfile === id, alternateProfile.id);
    await page.click('#home-profile-trigger');
    await page.waitForSelector('#home-profile-options [role="option"]', { state: 'visible' });
    await page.click(`#home-profile-options [data-id="${profile.id}"]`);
    await page.waitForFunction(id => X.S.settings.activeProfile === id, profile.id);
    await page.setViewportSize({ width: 1024, height: 640 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'inicio sin desbordamiento horizontal en ventana compacta');

    FakeClient.mode = 'nativeCrashAfterResourceReload';
    await page.click('#playbtn');
    await page.waitForFunction(() => window.X?.S.play.phase === 'error' && /0xC0000005/.test(window.X.S.play.error || ''), null, { timeout: 15000 });
    assert.match(await page.textContent('#home'), /0xC0000005/);
    assert.equal(await page.locator('#home [data-act="goLogs"]').count(), 1, 'el acceso al registro está disponible desde el error');

    FakeClient.mode = 'ok';
    assert.equal(await page.locator('.nb[data-v="autofix"]').count(), 0, 'Auto Fix ya no aparece en la barra lateral');

    await page.evaluate(() => X.go('versions'));
    await page.waitForFunction(() => X.S.versionCatalog?.some(v => v.id === '1.20.1'), null, { timeout: 10000 });
    await page.waitForSelector('#versions .version-card', { state: 'visible', timeout: 10000 });
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#versions .version-card')).animationName), 'none', 'el catálogo evita animar todas las tarjetas a la vez');
    const versionArt = page.locator('#versions .version-card .version-art-image').first();
    assert.equal(await versionArt.getAttribute('loading'), 'lazy', 'las portadas fuera de pantalla se cargan a demanda');
    assert.equal(await versionArt.getAttribute('decoding'), 'async', 'las portadas no bloquean el pintado de la interfaz');
    assert.doesNotMatch(await versionArt.getAttribute('src'), /-4k\.jpg$/, 'las tarjetas usan miniaturas en lugar de texturas 4K');
    assert.equal(await page.evaluate(() => typeof X.ensureVersions), 'function');
    assert.equal(await page.evaluate(async () => (await X.ensureVersiones()).some(v => v.id === '1.20.1')), true, 'el alias español mantiene compatibilidad con módulos existentes');
    assert.doesNotMatch(await page.textContent('#versions'), /X\.ensureVersions is not a function|No se pudieron cargar versiones/);

    await page.evaluate(() => X.go('skins'));
    await page.waitForSelector('#skin-current');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Skin Studio se adapta al modo ventana');
    await page.evaluate(async id => {
      const skin=document.createElement('canvas');skin.width=64;skin.height=64;const sx=skin.getContext('2d');sx.clearRect(0,0,64,64);const fill=(x,y,w,h,color)=>{sx.fillStyle=color;sx.fillRect(x,y,w,h);};
      fill(0,0,32,16,'#292533');fill(8,8,8,8,'#f1d4c8');fill(10,10,1,1,'#28202b');fill(14,10,1,1,'#28202b');fill(12,13,2,1,'#b55666');
      fill(16,16,24,16,'#eee9e1');fill(20,20,8,12,'#7f2440');fill(40,16,16,16,'#b44354');fill(0,16,12,16,'#263f67');fill(32,48,18,16,'#62c78c');fill(16,48,12,16,'#513b72');fill(4,28,4,4,'#e8e7df');fill(20,60,4,4,'#e8e7df');for(const [x,y,w,h] of [[32,0,32,16],[16,32,24,16],[40,32,16,16],[48,48,16,16],[0,32,16,16],[0,48,16,16]])sx.clearRect(x,y,w,h);
      const data=skin.toDataURL('image/png');await window.api.invoke('skin:store',{id,data,model:'SLIM',name:'Skin de prueba'});await X.reloadAccounts();
      return data;
    }, account.id);
    await page.waitForFunction(id=>!!X.S.skins[id]?.png,account.id,{timeout:10000});
    await page.waitForSelector('#skin-current img.skin-static-image',{state:'visible',timeout:10000});
    await page.evaluate(()=>X.go('home'));
    await page.waitForSelector('#home .home-account-pill',{state:'visible',timeout:10000});
    assert.match(await page.locator('#home .home-account-pill').textContent(),/TestPlayer/,'Inicio conserva el acceso a la cuenta después de guardar una skin');
    await page.evaluate(()=>X.go('skins'));
    await page.waitForSelector('#skin-current img.skin-static-image',{state:'visible',timeout:10000});
    const layouts = await page.evaluate(() => ({
      slim: Skin.inspectLayout(64,64,'SLIM'),
      classic: Skin.inspectLayout(64,64,'CLASSIC'),
      legacy: Skin.inspectLayout(64,32,'SLIM')
    }));
    assert.equal(layouts.slim.armWidth,3,'Slim usa brazos de 3 px');
    assert.equal(layouts.classic.armWidth,4,'Classic usa brazos de 4 px');
    assert.equal(layouts.slim.parts.find(part=>part.id==='left-arm').size[0],3,'las UV de la manga Slim corresponden al brazo estrecho');
    assert.equal(layouts.slim.parts.find(part=>part.id==='left-arm').outer.front[2],3,'el overlay Slim conserva su ancho de 3 px');
    assert.equal(layouts.slim.outerDilation,.5,'las capas exteriores sobresalen 0.25 unidades por lado');
    assert.equal(layouts.legacy.legacy,true);
    assert.equal(layouts.legacy.model,'CLASSIC','el atlas 64×32 usa geometría Classic aunque se solicite Slim');
    assert.equal(layouts.legacy.armWidth,4);
    assert.equal(layouts.legacy.parts.find(part=>part.id==='left-arm').mirror,true,'el brazo ausente se deriva reflejando el UV antiguo');
    assert.equal(layouts.legacy.parts.find(part=>part.id==='left-leg').mirror,true,'la pierna ausente se deriva reflejando el UV antiguo');
    assert.equal(layouts.legacy.parts.find(part=>part.id==='head').outer,null,'las skins legacy no fabrican capa exterior');
    for(const layout of [layouts.slim,layouts.classic,layouts.legacy]) for(const part of layout.parts) for(const faces of [part.uv,part.outer]) if(faces) for(const rect of Object.values(faces)){
      assert.ok(rect[0]>=0&&rect[1]>=0&&rect[0]+rect[2]<=layout.atlas.width&&rect[1]+rect[3]<=layout.atlas.height,`UV ${part.id} queda dentro del atlas`);
    }
    const legacyThumb=await page.evaluate(async()=>{
      const skin=document.createElement('canvas');skin.width=64;skin.height=32;const c=skin.getContext('2d');c.fillStyle='#d95761';c.fillRect(0,0,64,32);
      const data=await Skin.thumbnail(skin.toDataURL('image/png'),'SLIM',null,{width:112,height:144,yaw:32,pitch:15});const image=new Image();image.src=data;await image.decode();
      const sample=document.createElement('canvas');sample.width=image.width;sample.height=image.height;const ctx=sample.getContext('2d');ctx.drawImage(image,0,0);const pixels=ctx.getImageData(0,0,sample.width,sample.height).data;let subjectPixels=0;for(let i=0;i<pixels.length;i+=4)if(!(pixels[i]===22&&pixels[i+1]===24&&pixels[i+2]===29))subjectPixels++;return {width:image.width,height:image.height,subjectPixels};
    });
    assert.equal(legacyThumb.width,112);assert.equal(legacyThumb.height,144);assert.ok(legacyThumb.subjectPixels>250,'la skin legacy produce una miniatura de cuerpo completo visible');
    const thumb = await page.evaluate(async () => { const skin=document.createElement('canvas'); skin.width=64; skin.height=64; const c=skin.getContext('2d'); c.fillStyle='#51aaff'; c.fillRect(0,0,64,64); const cape=document.createElement('canvas'); cape.width=64; cape.height=32; cape.getContext('2d').fillStyle='#ff44aa'; cape.getContext('2d').fillRect(0,0,64,32); const data=await Skin.thumbnail(skin.toDataURL('image/png'),'SLIM',cape.toDataURL('image/png'),{width:132,height:148,yaw:32,pitch:15}); const image=new Image(); image.src=data; await image.decode(); return {data,width:image.naturalWidth,height:image.naturalHeight}; });
    assert.match(thumb.data,/^data:image\/png;base64,/,'la miniatura compone la textura de la skin en un PNG estático'); assert.equal(thumb.width,132); assert.equal(thumb.height,148);
    const previewImage=page.locator('#skin-current img.skin-static-image');
    assert.equal(await previewImage.count(),1,'Skin Studio muestra una sola imagen PNG estática');
    assert.equal(await previewImage.getAttribute('data-view'),'front','la vista Skin muestra el frente');
    assert.equal(await previewImage.getAttribute('data-model'),'SLIM','la imagen conserva el modelo seleccionado');
    assert.equal(await page.locator('#skin-current canvas, #skin-current .sc, .skin-camera-controls, .skin-motion-controls').count(),0,'no se monta WebGL, geometría CSS ni controles 3D');
    const previewBox=await previewImage.boundingBox(),stageBox=await page.locator('#skin-current').boundingBox();
    assert.ok(previewBox.width<=stageBox.width&&previewBox.height<=stageBox.height,`la imagen se contiene en el panel sin recortarse (${JSON.stringify({previewBox,stageBox})})`);
    await page.locator('#skins .skin-history-card').first().click();
    await page.waitForFunction(()=>!!document.querySelector('#skin-current img.skin-static-image'),null,{timeout:10000});
    assert.equal(await page.locator('#skins [data-act="applySkin"]').isEnabled(),true,'seleccionar una skin la deja lista para Aplicar skin');
    assert.equal(await page.locator('#skins .skin-profile-title b').textContent(),await page.locator('#skins .skin-history-card').first().locator('b').textContent(),'la skin elegida actualiza la imagen y el nombre de vista previa');
    const selectedSkin = await page.evaluate(() => X.S.skinPreview.png);
    await page.click('#skins [data-act="applySkin"]');
    await page.waitForFunction(([id, data])=>!X.S.skinPreview&&X.S.skins[id]?.png===data,[account.id,selectedSkin],{timeout:10000});
    const appliedSkin=await x.call('acc:skin',{id:account.id});
    assert.equal(appliedSkin.data,await page.evaluate(id=>X.S.skins[id].png,account.id),'Aplicar skin persiste y vuelve a cargar la skin seleccionada de la cuenta');
    await page.click('#skins [data-act="skinTab"][data-tab="cape"]');
    await page.waitForSelector('#skins .skin-cape-grid');
    assert.match(await page.locator('#skins .skin-work-card').textContent(),/cuenta offline/i,'la pestaña Capa explica el límite de sincronización para cuentas locales');
    await page.waitForFunction(()=>document.querySelector('#skin-current img.skin-static-image')?.dataset.view==='back',null,{timeout:10000});
    assert.equal(await page.locator('#skin-current img.skin-static-image').getAttribute('data-view'),'back','la pestaña Capa muestra la vista trasera estática');
    if(process.env.XTL_TEST_SKIN_CAPTURE){await page.waitForTimeout(150);await page.locator('.skin-preview-stage').screenshot({path:path.resolve(repoRoot,process.env.XTL_TEST_SKIN_CAPTURE)});}
    await page.click('#skins .skin-save-look');
    await page.waitForSelector('#modal:not([hidden]) #text-entry-value',{timeout:5000});
    await page.fill('#text-entry-value','Look de prueba');
    await page.click('#modal button[type="submit"]');
    await page.waitForSelector('#skins .skin-look-card',{timeout:10000});
    assert.equal(await page.locator('#modal').isHidden(),true,'el diálogo propio guarda el look sin usar prompt()');
    assert.equal(await page.locator('#skins .skin-look-card b').first().textContent(),'Look de prueba','el look queda disponible en la pestaña Looks');
    assert.deepEqual(errors, [], 'el renderer no debe producir excepciones ni errores de consola');
    console.log('UI: Inicio, versiones, diagnóstico, imagen de skin/capa estática, cambio de vista y guardado de looks — OK');
    await page.close();
  } finally {
    FakeClient.mode = 'ok';
    if (browser) await browser.close();
    if (browserProfile) fs.rmSync(browserProfile, { recursive: true, force: true });
    if (capeSource && path.resolve(capeSource).startsWith(path.resolve(__dirname, '..') + path.sep)) fs.rmSync(capeSource, { force: true });
    if (x) { try { x.app.services.shutdown(); } catch {} x.restore(); }
  }
})().catch(error => { console.error('UI test failed:', error); process.exitCode = 1; });

async function waitForQuarantine(profileDir) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try { if (fs.readdirSync(path.join(profileDir, '.xtl', 'quarantine')).length > 0) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('La UI no movió el pack a la cuarentena');
}
