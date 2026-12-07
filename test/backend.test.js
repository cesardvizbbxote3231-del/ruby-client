const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const H = require('./helpers'), { boot, PID, FakeClient, tmp, sha1 } = H;
const authed = async t => { const x = boot(); t.after(x.restore); return x; };
const login = async x => x.call('acc:offline', { name: 'Notch' });
const crc32 = data => { let c = 0xffffffff; for (const b of data) { c ^= b; for (let n = 0; n < 8; n++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return (c ^ 0xffffffff) >>> 0; };
const png64 = (width=64,height=64,color=[52,140,230]) => { const chunk=(type,data)=>{const name=Buffer.from(type),len=Buffer.alloc(4),crc=Buffer.alloc(4);len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([name,data])));return Buffer.concat([len,name,data,crc]);};const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=6;const pixels=Buffer.alloc((width*4+1)*height);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const p=y*(width*4+1)+1+x*4;pixels[p]=color[0];pixels[p+1]=color[1];pixels[p+2]=color[2];pixels[p+3]=255;}return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('IDAT',require('zlib').deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);};
const zipOf = (dir, entries) => {
  const file = path.join(dir, 'p.zip'), local = [], central = []; let offset = 0;
  for (const [name, value] of Object.entries(entries)) {
    const n = Buffer.from(name), data = Buffer.from(value), crc = crc32(data), lh = Buffer.alloc(30), ch = Buffer.alloc(46);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(0, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    local.push(lh, n, data);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(0, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, n); offset += lh.length + n.length + data.length;
  }
  const centralSize = central.reduce((sum, b) => sum + b.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(entries).length, 8); end.writeUInt16LE(Object.keys(entries).length, 10); end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...local, ...central, end])); return file;
};

/* ---------- ajustes ---------- */
test('seguridad: oculta credenciales de Microsoft, Minecraft y cabeceras en errores y registros', () => {
  const redact = require('../src/main/redact');
  const secret = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature';
  const source = `--accessToken=${secret} Authorization: Bearer bearer-secret access_token: mc|minecraft-secret refresh_token=refresh-secret client_secret: client-secret https://login.test/callback?code=oauth-code&state=oauth-state JSON {"access_token":"json-access-secret","refresh_token":"json-refresh-secret"}`;
  const safe = redact(source);
  for (const value of [secret, 'bearer-secret', 'minecraft-secret', 'refresh-secret', 'client-secret', 'oauth-code', 'oauth-state', 'json-access-secret', 'json-refresh-secret']) assert.equal(safe.includes(value), false, `no debe persistir ${value}`);
  assert.match(safe, /REDACTED/);
});
test('ajustes: valida y recomienda RAM', t => {
  const x = boot(); t.after(x.restore); const S = x.app.services.settings;
  assert.equal(S.get().ramMb, 4096);                        // default conservador para dejar margen al driver/GPU
  assert.equal(S.get().accent, '#e53950');
  assert.throws(() => S.set({ ram: 100 }), /fuera de rango/); assert.throws(() => S.set({ accent: 'rojo' }), /Color/);
  assert.equal(S.set({ msClientId: 'abc' }).msClientId, undefined); // no se conserva una opción de autenticación obsoleta
  assert.equal(S.set({ ram: 4096, motion: false, bogus: 1 }).ramMb, 4096); assert.equal(S.get().bogus, undefined);
});
test('apariencia: migra el acento azul anterior a carmesí y conserva colores personalizados', t => {
  const dir = tmp(), file = path.join(dir, 'settings.json'), makeSettings = require('../src/main/settings');
  fs.writeFileSync(file, JSON.stringify({ accent: '#6ea8ff', ram: 2048 }));
  const settings = makeSettings({ settings: file }, { totalMem: () => 8 * 1073741824 });
  assert.equal(settings.get().accent, '#e53950');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).accent, '#e53950');
  fs.writeFileSync(file, JSON.stringify({ accent: '#7cf5c4' }));
  assert.equal(makeSettings({ settings: file }, { totalMem: () => 8 * 1073741824 }).get().accent, '#7cf5c4');
});
/* ---------- zip y descargas ---------- */
test('zip: lee, extrae y bloquea zip-slip', t => {
  const d = tmp(), { readZip, extractZip } = require('../src/main/zip');
  const ok = zipOf(d, { 'a/b.txt': 'hola', 'c.txt': 'x'.repeat(5000) });
  assert.deepEqual(readZip(fs.readFileSync(ok)).map(e => e.name).sort(), ['a/b.txt', 'c.txt']);
  const out = path.join(d, 'out'); extractZip(fs.readFileSync(ok), out); assert.equal(fs.readFileSync(path.join(out, 'a/b.txt'), 'utf8'), 'hola');
  const evil = zipOf(tmp(), { '../../evil.txt': 'x' }); assert.throws(() => extractZip(fs.readFileSync(evil), path.join(d, 'o2')), /Ruta no permitida/);
});
test('descargas: verifica SHA-1, reintenta en 5xx y no deja archivos corruptos', async t => {
  const x = boot(); t.after(x.restore); const { download } = require('../src/main/net'), d = tmp(), f = path.join(d, 'a.bin');
  x.w.files.set('https://cdn.test/a', Buffer.from('contenido'));
  await assert.rejects(download('https://cdn.test/a', f, { sha1: 'deadbeef' }), /Hash SHA-1/); assert.ok(!fs.existsSync(f) && !fs.existsSync(f + '.part'));
  assert.equal(await download('https://cdn.test/a', f, { sha1: sha1('contenido') }), true); assert.equal(await download('https://cdn.test/a', f, { sha1: sha1('contenido') }), false);   // caché
  let n = 0; const orig = global.fetch; global.fetch = async (u, i) => (++n < 3 ? new Response('x', { status: 503 }) : orig(u, i));
  x.w.files.set('https://cdn.test/b', Buffer.from('b')); await download('https://cdn.test/b', path.join(d, 'b.bin')); assert.equal(n, 3);
  await assert.rejects(download('https://cdn.test/zzz', path.join(d, 'z')), /404/);
});
/* ---------- Java ---------- */
test('java: selecciona runtime compatible y repara una instalación gestionada ausente', async t => {
  const x = boot(); t.after(x.restore), J = x.app.services.java;
  assert.equal(J.parseMajor('openjdk version "1.8.0_392"'), 8); assert.equal(J.parseMajor('openjdk version "21.0.1" 2023'), 21);
  const sys = await J.detectSystem(); assert.ok(sys.every(j => j.compatible), 'no debe ofrecer Java de arquitectura incompatible');
  const real = sys.find(j => j.major === 21); assert.ok(real); assert.equal(await J.resolve(21, 'auto'), real.path);
  const p = await J.resolve(17, 'auto'); assert.ok(p.includes(path.join('java', '17'))); assert.ok(x.w.calls.some(c => c.url.includes('adoptium')));
  assert.equal(await J.resolve(17, 'auto'), p); // el runtime compatible se conserva para el siguiente inicio
  await assert.rejects(J.resolve(17, '/no/existe/java'), /no es válido/);
  const l = await J.list(); assert.equal(l.managed.find(m => m.major === 17).installed, true);
});
test('java: busca solo hasta encontrar la versión requerida y resuelve el binario dentro de PATH', async () => {
  const java = require('../src/main/java'), calls = [], dir = tmp('java-path-'), executable = path.join(dir, process.platform === 'win32' ? 'java.exe' : 'java');
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(executable, 'runtime placeholder');
  assert.equal(java.findJavaInPath(dir), executable);
  const match = await java.findCompatibleJava(['17-a', '17-b', '21-a', '17-c', '21-late'], 21, async candidate => {
    calls.push(candidate); return { path: candidate, major: candidate.startsWith('21') ? 21 : 17, compatible: true };
  });
  assert.equal(match.path, '21-a'); assert.equal(calls.length, 4); assert.ok(!calls.includes('21-late'));
});
/* ---------- versiones ---------- */
test('versiones: lista todas, Java por versión y caché sin conexión', async t => {
  const x = boot(); t.after(x.restore), V = x.app.services.versions;
  const l = await V.list(); assert.deepEqual([...new Set(l.map(v => v.type))].sort(), ['old_beta', 'release', 'snapshot']);
  const manifestCalls = () => x.w.calls.filter(c => c.url.endsWith('version_manifest_v2.json')).length;
  const beforeRefresh = manifestCalls(); await x.call('versions:list', { refresh: true }); assert.equal(manifestCalls(), beforeRefresh + 1, 'el IPC reintenta la lista remota al pedir refresh');
  assert.equal(await V.javaMajor('1.21.1'), 21); assert.equal(await V.javaMajor('1.20.1'), 17); assert.equal(await V.javaMajor('1.16.5'), 8); assert.equal(await V.javaMajor('b1.7.3'), 8);
  const y = boot(); y.w.offline = false; await y.call('versions:list'); y.w.offline = true;
  const z = require('../src/main/versions')({ paths: y.app.services.paths, log: y.app.services.log, runInstaller: async () => {} }); assert.ok((await z.list()).length === 6);   // lee la caché
  y.restore();
});
test('versiones: descarga solo el clasificador nativo oficial cuando no hay artefacto Maven general', async t => {
  const versionModule = require('../src/main/versions');
  const x = boot({ versionsPlatformInfo: () => versionModule.platformInfo('win32', {}, 'x64') }); t.after(x.restore), V = x.app.services.versions, client = Buffer.from('minecraft-client'), native = Buffer.from('windows-jinput-native');
  const clientUrl = 'https://cdn.test/minecraft-1.16.5.jar', nativeUrl = 'https://libraries.minecraft.net/net/java/jinput/jinput-platform/2.0.5/jinput-platform-2.0.5-natives-windows.jar';
  x.w.files.set(clientUrl, client); x.w.files.set(nativeUrl, native);
  x.w.versionMetadata['1.16.5'] = { id: '1.16.5', javaVersion: { majorVersion: 8 }, downloads: { client: { url: clientUrl, sha1: sha1(client) } }, libraries: [{
    name: 'net.java.jinput:jinput-platform:2.0.5', url: 'https://libraries.minecraft.net/', natives: { windows: 'natives-windows-${arch}' }, downloads: { classifiers: { 'natives-windows-64': { path: 'net/java/jinput/jinput-platform/2.0.5/jinput-platform-2.0.5-natives-windows.jar', url: nativeUrl, sha1: sha1(native) } } }
  }] };
  await V.installVanilla('1.16.5');
  assert.ok(x.w.calls.some(c => c.url === nativeUrl));
  assert.ok(!x.w.calls.some(c => /jinput-platform-2\.0\.5\.jar$/.test(c.url)), 'no inventa un URL sin clasificador que responde 404');
  assert.ok(await V.installed('1.16.5'));
});
test('java runtime: mapea versiones y distingue arquitectura nativa del SO y del proceso', async () => {
  const R = require('../src/main/java-runtime');
  assert.deepEqual(['1.8.9','1.16.5','1.17.1','1.18.2','1.20.4','1.20.5','1.21.1','26.3','26.4'].map(R.javaMajorFallback), [8,8,16,17,17,21,21,25,25]);
  assert.equal(R.hostArch('win32', { PROCESSOR_ARCHITEW6432: 'AMD64', PROCESSOR_ARCHITECTURE: 'x86' }, 'ia32'), 'x64');
  assert.equal(R.hostArch('win32', { PROCESSOR_ARCHITECTURE: 'ARM64' }, 'x64'), 'arm64');
  assert.equal(R.adoptiumArch('arm64'), 'aarch64');
  assert.equal(R.isArchCompatible({ arch: 'amd64' }, 'x64'), true); assert.equal(R.isArchCompatible({ arch: 'x86' }, 'x64'), false);
  const versions = require('../src/main/versions');
  const win64 = { name: 'windows', javaArch: 'amd64', release: '10.0', arch: 'x64' };
  assert.equal(versions.libraryAllowed({ rules: [{ action: 'allow', os: { name: 'windows', arch: 'amd64' }, features: { has_custom_resolution: true } }] }, { has_custom_resolution: true }, win64), true);
  assert.equal(versions.libraryAllowed({ rules: [{ action: 'allow', os: { name: 'windows', arch: 'amd64' }, features: { has_custom_resolution: true } }] }, { has_custom_resolution: false }, win64), false);
  assert.equal(versions.libraryAllowed({ rules: [{ action: 'allow', os: { name: 'linux' } }] }, {}, win64), false);
  assert.equal(versions.libraryAllowed({ rules: [{ action: 'allow' }, { action: 'disallow', os: { name: 'windows' } }] }, {}, win64), false, 'aplica la última regla coincidente');
  const { installManifestRuleMatcher } = require('../src/main/game'), mock = { handler: { parseRule: () => true } };
  assert.equal(installManifestRuleMatcher(mock, { has_custom_resolution: true }, win64), true);
  assert.equal(mock.handler.parseRule({ rules: [{ action: 'allow', os: { name: 'windows', arch: 'amd64' }, features: { has_custom_resolution: true } }] }), false, 'MCLC recibe el resultado correcto para incluir la biblioteca');
  assert.equal(mock.handler.parseRule({ rules: [{ action: 'allow', os: { name: 'windows' }, features: { has_custom_resolution: false } }] }), true, 'MCLC excluye dependencias con feature incompatible');
  const nativeDir = path.join(tmp(), 'private-natives'); let nativeSetupCalls = 0;
  const nativeClient = { handler: { async getNatives() { nativeSetupCalls++; return path.join(tmp(), 'working-directory'); } } };
  assert.equal(require('../src/main/game').isolateNativeDirectory(nativeClient, nativeDir), true);
  assert.equal(await nativeClient.handler.getNatives(), nativeDir); assert.equal(nativeSetupCalls, 1, 'conserva la extracción antigua y devuelve la ruta nativa aislada');
});
/* ---------- cuentas locales ---------- */
test('autenticación: reintenta cortes TLS transitorios y no repite errores de cuenta', async () => {
  const { retryTransientAuth, isTransientAuthNetworkError } = require('../src/main/auth-retry');
  const tls = new Error('request to https://api.minecraftservices.com/authentication/login_with_xbox failed, reason: Client network socket disconnected before secure TLS connection was established');
  assert.equal(isTransientAuthNetworkError(tls), true);
  assert.equal(isTransientAuthNetworkError(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })), true);
  let calls = 0; const delays = [], retries = [];
  const result = await retryTransientAuth(async () => { if (++calls < 3) throw tls; return 'token refreshed'; }, {
    attempts: 3, delayMs: 700, sleep: async ms => delays.push(ms), onRetry: (_error, attempt, max) => retries.push([attempt, max])
  });
  assert.equal(result, 'token refreshed'); assert.equal(calls, 3); assert.deepEqual(delays, [700, 1400]); assert.deepEqual(retries, [[1, 3], [2, 3]]);
  let authCalls = 0;
  await assert.rejects(retryTransientAuth(async () => { authCalls++; throw new Error('invalid_grant'); }, { sleep: async () => {} }), /invalid_grant/);
  assert.equal(authCalls, 1, 'unauthorized/expired account errors are not retried');
});
test('cuentas: jugador offline válido, autorización y rechazo de nombres inválidos', async t => {
  const x = boot(); t.after(x.restore);
  await assert.rejects(x.call('acc:offline', { name: 'a' }), /3 a 16 caracteres/);
  await assert.rejects(x.call('acc:offline', { name: 'No spaces' }), /3 a 16 caracteres/);
  const account = await login(x); assert.equal(account.name, 'Notch'); assert.equal(account.type, 'offline');
  const auth = await x.app.services.accounts.authorization(account.id); assert.equal(auth.name, 'Notch'); assert.equal(auth.meta.type, 'offline');
  const saved = JSON.parse(fs.readFileSync(x.app.services.paths.accounts, 'utf8')); assert.equal(saved.list[0].id, account.id);
});
test('skins: favoritos se guardan en la biblioteca de la cuenta y alternan de forma persistente',async t=>{
  const x=boot();t.after(x.restore);const account=await login(x),data='data:image/png;base64,'+png64().toString('base64');
  const skin=await x.call('skin:store',{id:account.id,data,model:'SLIM',name:'Favorita'});assert.equal(skin.model,'SLIM');
  assert.equal((await x.call('skin:history',{id:account.id}))[0].favorite,false);
  assert.deepEqual(await x.call('skin:history:favorite',{id:account.id,file:skin.id}),{file:skin.id,favorite:true});
  assert.equal((await x.call('skin:history',{id:account.id}))[0].favorite,true);
  assert.equal((await x.call('skin:history:favorite',{id:account.id,file:skin.id})).favorite,false);
});
test('skins: los looks Microsoft solo se sincronizan con Aplicar y la biblioteca local no sustituye el perfil oficial',async t=>{
  let testWorld;const x=boot({microsoftAuthFactory:()=>({refresh:async token=>{const id=String(token).split('|')[1];return {save:()=>`rt|${id}|1`,getMinecraft:async()=>({profile:testWorld.profiles[id],mclc:()=>({access_token:'mc|'+id})})};}})});t.after(x.restore);testWorld=x.w;const account=await login(x),localBytes=png64(64,64,[35,90,210]),officialBytes=png64(64,64,[220,45,65]),lookBytes=png64(64,64,[40,190,110]);
  const local=await x.call('skin:store',{id:account.id,data:'data:image/png;base64,'+localBytes.toString('base64'),model:'CLASSIC',name:'Solo biblioteca'});
  const db=JSON.parse(fs.readFileSync(x.app.services.paths.accounts,'utf8')),record=db.list.find(a=>a.id===account.id);record.type='premium';record.authClientId='test-public-client';record.enc=x.pf.safeStorage.encrypt('rt|'+account.id+'|0');fs.writeFileSync(x.app.services.paths.accounts,JSON.stringify(db));
  x.w.profiles[account.id]={id:account.id,name:account.name,skins:[{id:'before',state:'ACTIVE',url:'https://textures.minecraft.net/texture/before',variant:'CLASSIC'}],capes:[]};
  const textures={textures:{SKIN:{url:'https://textures.minecraft.net/texture/before',metadata:{model:'classic'}}}};x.w.sessionProfile={properties:[{name:'textures',value:Buffer.from(JSON.stringify(textures)).toString('base64')}]};x.w.skinPng=officialBytes;
  const look=await x.call('skin:save',{id:account.id,data:'data:image/png;base64,'+lookBytes.toString('base64'),model:'SLIM',name:'Look Microsoft'});
  const preview=await x.call('skin:look:apply',{id:account.id,lookId:look.lookId});assert.equal(preview.model,'SLIM');assert.equal(preview.data,'data:image/png;base64,'+lookBytes.toString('base64'));
  let saved=JSON.parse(fs.readFileSync(x.app.services.paths.accounts,'utf8')).list.find(a=>a.id===account.id);assert.equal(saved.skinFile,local.id,'previsualizar no cambia la skin activa ni marca un archivo local');
  assert.equal((await x.call('acc:skin',{id:account.id})).data,'data:image/png;base64,'+officialBytes.toString('base64'),'la vista de una cuenta premium lee la textura oficial, no una skin guardada localmente');
  const applied=await x.call('skin:apply',{id:account.id,data:preview.data,model:preview.model,name:preview.name});assert.equal(applied.applied,'official');assert.equal(applied.confirmed,true);
  assert.equal(x.w.skinUploads.length,1);assert.equal(x.w.skinUploads[0].id,account.id);assert.equal(x.w.skinUploads[0].authorization,'Bearer mc|'+account.id);assert.equal(x.w.skinUploads[0].variant,'slim');assert.deepEqual(x.w.skinUploads[0].bytes,lookBytes);
  assert.equal(x.w.profiles[account.id].skins[0].state,'ACTIVE');assert.equal(x.w.profiles[account.id].skins[0].variant,'SLIM');
  saved=JSON.parse(fs.readFileSync(x.app.services.paths.accounts,'utf8')).list.find(a=>a.id===account.id);assert.equal(saved.skinFile,null,'tras aplicar, Microsoft es la fuente y no queda una selección local activa');
  assert.equal((await x.call('acc:skin',{id:account.id})).data,preview.data,'la siguiente lectura muestra la textura subida al perfil oficial');
});
test('skins: legacy 64×32 usa y conserva Classic al guardar, editar, buscar y reabrir looks',async t=>{
  const x=boot();t.after(x.restore);const account=await login(x),data='data:image/png;base64,'+png64(64,32).toString('base64');
  const skin=await x.call('skin:store',{id:account.id,data,model:'SLIM',name:'Legacy'});assert.equal(skin.model,'CLASSIC');
  assert.equal(await x.call('skin:model',{id:account.id,model:'SLIM'}),'CLASSIC','no permite marcar slim una textura sin atlas slim');
  assert.equal((await x.call('skin:history',{id:account.id}))[0].model,'CLASSIC');
  const look=await x.call('skin:save',{id:account.id,data,cape:null,model:'SLIM',name:'Legacy look'});assert.equal(look.model,'CLASSIC');
  assert.equal((await x.call('skin:looks',{id:account.id}))[0].model,'CLASSIC');
  assert.equal((await x.call('skin:look:apply',{id:account.id,lookId:look.lookId})).model,'CLASSIC');
  assert.equal((await x.call('acc:skin',{id:account.id})).model,'CLASSIC');
});
test('capas: valida capas PNG locales, conserva la selección y muestra las oficiales',async t=>{
  const x=boot();t.after(x.restore);const account=await login(x),skins=x.app.services.paths.skins;
  fs.mkdirSync(skins,{recursive:true});const legacy=account.id+'-cape-legacy.png';fs.writeFileSync(path.join(skins,legacy),png64(64,32));fs.writeFileSync(path.join(skins,legacy.replace(/\.png$/,'.json')),JSON.stringify({kind:'cape',name:'Capa antigua'}));
  const stored=JSON.parse(fs.readFileSync(x.app.services.paths.accounts,'utf8'));stored.list[0].capeFile=legacy;stored.list[0].capeMode='local';fs.writeFileSync(x.app.services.paths.accounts,JSON.stringify(stored));
  const options=await x.call('skin:cape:options',{id:account.id});assert.equal(options.mode,'none');assert.equal(options.activeFile,null);assert.deepEqual(options.options.map(item=>item.mode),['none'],'las capas locales heredadas no se vuelven a ofrecer');
  await assert.rejects(x.call('skin:cape:select',{id:account.id,mode:'local',file:legacy}),/Selecciona una capa oficial vinculada/i);
  await assert.rejects(x.call('skin:cape:select',{id:account.id,mode:'official'}),/cuenta Microsoft/);
  assert.equal(typeof x.app.services.accounts.importCape,'function');await assert.rejects(x.app.services.accounts.importCape(account.id),/solo admite capas oficiales/i);assert.equal(fs.existsSync(path.join(skins,legacy)),true,'no borra archivos antiguos, pero ya no los activa');
});
test('capas: rechaza PNG locales y los Looks solo conservan la capa oficial de la cuenta',async t=>{
  const x=boot();t.after(x.restore);const account=await login(x),skin='data:image/png;base64,'+png64().toString('base64');
  await x.call('skin:store',{id:account.id,data:skin,model:'CLASSIC',name:'Skin'});
  const source=path.join(tmp(),'cape-local.png');fs.writeFileSync(source,png64(64,32));x.pf.dialog.openFile=async()=>source;
  await assert.rejects(x.call('skin:cape:import',{id:account.id}),/solo admite capas oficiales/i);
  const options=await x.call('skin:cape:options',{id:account.id});assert.equal(options.mode,'none');assert.deepEqual(options.options.map(item=>item.mode),['none']);
  const look=await x.call('skin:save',{id:account.id,data:skin,cape:'data:image/png;base64,ignored',model:'CLASSIC',name:'Sin capa'});assert.equal(look.capeMode,'none');assert.equal(look.capeFile,null);
  const loaded=await x.call('skin:look:apply',{id:account.id,lookId:look.lookId});assert.equal(loaded.capeMode,'none');assert.equal(loaded.capeFile,null);assert.equal(loaded.cape,null);
  assert.equal((await x.call('acc:skin',{id:account.id})).cape,null);
});
test('cuentas: persiste varias identidades, permite cambiar y elimina sin perder la instancia', async t => {
  const x = boot(); t.after(x.restore); const a = await login(x), b = await x.call('acc:offline', { name: 'AlexPro' });
  assert.equal((await x.call('acc:list')).accounts.length, 2); await x.call('acc:switch', { id: a.id }); assert.equal((await x.call('acc:list')).active, a.id);
  await x.call('acc:remove', { id: a.id }); const list = await x.call('acc:list'); assert.equal(list.accounts.length, 1); assert.equal(list.active, b.id);
});
/* ---------- perfiles y cargadores ---------- */
test('perfiles: crear con cada cargador, editar, duplicar, eliminar y aislarse', async t => {
  const x = boot(); t.after(x.restore);
  const van = await x.call('profile:create', { name: 'Vanilla', mc: '1.21.1', loader: 'vanilla', ram: 3072, resW: 1280, resH: 720, jvm: '-Dfoo=1' });
  assert.equal(van.vtype, 'release'); assert.equal(van.ram, 3072); assert.equal(x.app.services.settings.get().activeProfile, van.id);
  const fab = await x.call('profile:create', { name: 'Fabric', mc: '1.20.1', loader: 'fabric' }); assert.equal(fab.custom, 'fabric-loader-0.15.11-1.20.1');
  assert.ok(fs.existsSync(path.join(x.app.services.paths.root, 'versions', fab.custom, fab.custom + '.json')));
  const qui = await x.call('profile:create', { name: 'Quilt', mc: '1.20.1', loader: 'quilt' }); assert.equal(qui.custom, 'quilt-loader-0.26.0-1.20.1');
  await assert.rejects(x.call('profile:create', { name: 'x', mc: '9.9.9' }), /no válida/); await assert.rejects(x.call('profile:create', { name: 'x', mc: '1.20.1', loader: 'optifine' }), /Cargador/);
  assert.ok(!fs.readdirSync(x.app.services.paths.profiles).some(d => !fs.existsSync(path.join(x.app.services.paths.profiles, d, 'profile.json'))), 'un fallo no deja carpetas a medias');
  const up = await x.call('profile:update', { id: van.id, patch: { name: 'Renombrado', ram: 0, resW: 9999999 } }); assert.equal(up.name, 'Renombrado'); assert.equal(up.resW, 7680);
  await assert.rejects(x.call('profile:update', { id: van.id, patch: { ram: 50 } }), /fuera de rango/); await assert.rejects(x.call('profile:update', { id: van.id, patch: { name: '  ' } }), /nombre/);
  fs.writeFileSync(path.join(x.app.services.paths.profileDir(fab.id), 'mods', 'a.jar'), 'a');
  const dup = await x.call('profile:dup', { id: fab.id }); assert.notEqual(dup.id, fab.id); assert.equal(dup.mods, 2, 'la copia incluye Fabric API y el mod del usuario');
  fs.rmSync(path.join(x.app.services.paths.profileDir(dup.id), 'mods', 'a.jar')); assert.equal((await x.call('profile:list')).find(p => p.id === fab.id).mods, 2, 'borrar en la copia no toca el original ni Fabric API');
  await x.call('profile:remove', { id: dup.id }); assert.ok(!fs.existsSync(x.app.services.paths.profileDir(dup.id)));
  await assert.rejects(x.call('profile:update', { id: '../../etc', patch: {} }), /no válido/);
});
test('perfiles: Forge y NeoForge usan el instalador oficial y detectan la versión creada', async t => {
  const x = boot({ installerVersions: ['1.20.1-forge-47.2.0'] }); t.after(x.restore);
  const root = x.app.services.paths.root;
  const forge = await x.call('profile:create', { name: 'Forge', mc: '1.20.1', loader: 'forge' }); assert.equal(forge.custom, '1.20.1-forge-47.2.0'); assert.equal(forge.loaderVersion, '47.2.0');
  assert.ok(x.w.calls.some(c => c.url.includes('forge-1.20.1-47.2.0-installer.jar'))); assert.ok(fs.existsSync(path.join(root, 'launcher_profiles.json')));
  const y = boot({ installerVersions: ['neoforge-20.4.100'] }); t.after(y.restore);
  const neo = await y.call('profile:create', { name: 'Neo', mc: '1.20.4', loader: 'neoforge' }); assert.equal(neo.custom, 'neoforge-20.4.100');   // elige la versión de NeoForge que corresponde a 1.20.4
  await assert.rejects(y.call('profile:create', { name: 'Neo', mc: '1.16.5', loader: 'neoforge' }), /No hay NeoForge/);
  const z = boot(); t.after(z.restore); await assert.rejects(z.call('profile:create', { name: 'F', mc: '1.20.1', loader: 'forge' }), /no se encontró la versión instalada/);
});
test('perfiles: cambiar de cargador y mantener identidad sin icono personalizado', async t => {
  const x = boot(); t.after(x.restore); const p = await x.call('profile:create', { name: 'P', mc: '1.20.1', loader: 'vanilla' });
  const q = await x.call('profile:loader', { id: p.id, loader: 'fabric' }); assert.equal(q.loader, 'fabric'); assert.ok(q.custom);
  assert.equal(Object.hasOwn(q, 'icon'), false, 'el perfil ya no persiste iconos PNG');
  await assert.rejects(x.call('profile:icon', { id: p.id }), /Acción desconocida/);
});
test('perfiles: resource packs y shaders se aíslan con respaldo reversible; otras carpetas no se tocan', async t => {
  const x = boot(); t.after(x.restore); const p = await x.call('profile:create', { name: 'Recursos', mc: '1.20.1', loader: 'fabric' });
  const d = x.app.services.paths.profileDir(p.id), pack = path.join(d, 'resourcepacks', 'custom.zip'), shader = path.join(d, 'shaderpacks', 'shader.zip'), mod = path.join(d, 'mods', 'keep.jar');
  fs.writeFileSync(pack, 'pack'); fs.writeFileSync(shader, 'shader'); fs.writeFileSync(mod, 'keep'); fs.writeFileSync(path.join(d, 'options.txt'), 'resourcePacks:["file/custom.zip"]\nincompatibleResourcePacks:["file/custom.zip"]\nshaderPack:old.zip\n');
  const result = await x.call('profile:resources:repair', { id: p.id });
  assert.deepEqual(result.moved.sort(), ['resourcepacks', 'shaderpacks']); assert.ok(fs.existsSync(path.join(result.quarantine, 'resourcepacks', 'custom.zip'))); assert.ok(fs.existsSync(path.join(result.quarantine, 'shaderpacks', 'shader.zip')));
  assert.match(fs.readFileSync(path.join(d, 'options.txt'), 'utf8'), /resourcePacks:\["vanilla"\]/); assert.match(fs.readFileSync(result.backup, 'utf8'), /file\/custom.zip/);
  assert.equal(fs.readFileSync(mod, 'utf8'), 'keep'); assert.deepEqual(fs.readdirSync(path.join(d, 'resourcepacks')), []);
  await x.call('app:open', { what: 'profile', id: p.id, subdir: 'quarantine' }); assert.ok(x.pf.paths.at(-1).endsWith(path.join('.xtl', 'quarantine')));
});
test('perfiles: reparación no mueve resource packs si options.txt no es un archivo seguro', async t => {
  const x = boot(); t.after(x.restore); const p = await x.call('profile:create', { name: 'Sin cambios parciales', mc: '1.20.1', loader: 'vanilla' }), d = x.app.services.paths.profileDir(p.id);
  const sourcePack = path.join(d, 'resourcepacks', 'keep.zip'); fs.writeFileSync(sourcePack, 'pack sin tocar'); fs.rmSync(path.join(d, 'options.txt'), { force: true }); fs.mkdirSync(path.join(d, 'options.txt'));
  await assert.rejects(x.call('profile:resources:repair', { id: p.id }), /options\.txt no es un archivo seguro/);
  assert.equal(fs.readFileSync(sourcePack, 'utf8'), 'pack sin tocar'); assert.deepEqual(fs.readdirSync(path.join(d, 'resourcepacks')), ['keep.zip']);
});
/* ---------- Modrinth ---------- */
const withProfile = async (t, loader = 'fabric') => { const x = boot(); t.after(x.restore); const p = await x.call('profile:create', { name: 'M', mc: '1.20.1', loader }); return { x, p, mods: () => fs.readdirSync(path.join(x.app.services.paths.profileDir(p.id), 'mods')).sort() }; };
test('modrinth: búsqueda con filtros de versión, cargador y categoría', async t => {
  const { x, p } = await withProfile(t, 'quilt');
  const r = await x.call('mr:search', { q: 'sod', type: 'mod', mc: p.mc, loader: p.loader, category: 'optimization', sort: 'downloads', offset: 24 });
  assert.equal(r.hits[0].title, 'Sodium'); const s = x.w.lastSearch; assert.match(s, /project_type:mod/); assert.match(s, /versions:1\.20\.1/); assert.match(s, /categories:quilt.*categories:fabric/); assert.match(s, /categories:optimization/); assert.match(s, /index=downloads/); assert.match(s, /offset=24/);
  const cachedSearches = x.w.calls.filter(call => call.url.startsWith('https://api.modrinth.com/v2/search?')).length;
  assert.equal((await x.call('mr:search', { q: 'sod', type: 'mod', mc: p.mc, loader: p.loader, category: 'optimization', sort: 'downloads', offset: 24 })).hits[0].title, 'Sodium');
  assert.equal(x.w.calls.filter(call => call.url.startsWith('https://api.modrinth.com/v2/search?')).length, cachedSearches, 'reutiliza la búsqueda reciente sin otra petición');
  const originalNow = Date.now, staleAt = originalNow() + 46_000; x.w.offline = true; Date.now = () => staleAt;
  try { const stale = await x.call('mr:search', { q: 'sod', type: 'mod', mc: p.mc, loader: p.loader, category: 'optimization', sort: 'downloads', offset: 24 }); assert.equal(stale.stale, true); assert.equal(stale.hits[0].title, 'Sodium'); }
  finally { Date.now = originalNow; x.w.offline = false; }
  assert.deepEqual(await x.call('mr:cats', { type: 'mod' }), ['optimization']);
});
test('modrinth: instala mods con dependencias, verifica hash y rechaza perfiles vanilla', async t => {
  const { x, p, mods } = await withProfile(t);
  assert.equal(await x.call('mr:install', { profile: p.id, id: 'gvQqBUqZ', type: 'mod' }), 1, 'reutiliza la API de Fabric instalada al crear el perfil'); assert.deepEqual(mods(), ['fabric-api-0.92.0.jar', 'lithium-0.12.0.jar']);
  assert.ok(x.w.calls.some(c => c.url.startsWith('https://api.modrinth.com/v2/')), 'busca y descarga del proveedor público Modrinth sin una clave CurseForge');
  x.w.mr.sodium.versions[0].files[0].hashes.sha1 = 'bad'; await assert.rejects(x.call('mr:install', { profile: p.id, id: 'AANobbMI' }), /Hash SHA-1/); assert.ok(!mods().includes('sodium-0.5.8.jar'));
  x.w.noCompat = ['modmenu']; await assert.rejects(x.call('mr:install', { profile: p.id, id: 'mOgUt4GM' }), /No hay versión compatible/);
  const v = await x.call('profile:create', { name: 'V', mc: '1.20.1', loader: 'vanilla' }); await assert.rejects(x.call('mr:install', { profile: v.id, id: 'AANobbMI' }), /Vanilla/);
});
test('modrinth: módulos rápidos comparten dependencias sin romperse al desactivar', async t => {
  const { x, p, mods } = await withProfile(t);
  await x.call('mod:set', { profile: p.id, id: 'fps', on: true }); assert.ok(mods().includes('sodium-0.5.8.jar') && mods().includes('lithium-0.12.0.jar') && mods().includes('fabric-api-0.92.0.jar'));   // ferrite etc. no existen: se omiten
  await x.call('mod:set', { profile: p.id, id: 'menu', on: true }); assert.ok(mods().includes('modmenu-7.2.2.jar'));
  await x.call('mod:set', { profile: p.id, id: 'fps', on: false });
  assert.ok(mods().includes('sodium-0.5.8.jar.disabled')); assert.ok(mods().includes('fabric-api-0.92.0.jar'), 'fabric-api sigue activo porque lo usa Mod Menu');
  const l = await x.call('mod:list', { id: p.id }); assert.equal(l.find(m => m.id === 'fps').on, false); assert.equal(l.find(m => m.id === 'menu').on, true);
  await x.call('mod:set', { profile: p.id, id: 'fps', on: true }); assert.ok(mods().includes('sodium-0.5.8.jar'));
  const v = await x.call('profile:create', { name: 'F', mc: '1.20.1', loader: 'forge' }).catch(() => null); // forge requiere instalador; se prueba el rechazo con vanilla:
  const van = await x.call('profile:create', { name: 'V', mc: '1.20.1', loader: 'vanilla' }); await assert.rejects(x.call('mod:set', { profile: van.id, id: 'fps', on: true }), /Fabric o Quilt/);
});
test('modrinth: una instancia normal no aplica presets automáticamente', async t => {
  const x = boot(); t.after(x.restore); const p = await x.call('profile:create', { name: 'Perf', mc: '1.20.1', loader: 'fabric', preset: 'perf' });
  const names = fs.readdirSync(path.join(x.app.services.paths.profileDir(p.id), 'mods')); assert.deepEqual(names, ['fabric-api-0.92.0.jar']);
});
test('modrinth: gestión de archivos, importar .jar y actualizaciones por hash', async t => {
  const { x, p, mods } = await withProfile(t); const dir = path.join(x.app.services.paths.profileDir(p.id), 'mods');
  fs.writeFileSync(path.join(dir, 'sodium-0.5.3.jar'), 'sodium-0.5.3.jar@0.5.3');   // versión vieja (hash conocido por la API simulada)
  x.w.mr.old.files[0].hashes.sha1 = sha1('sodium-0.5.3.jar@0.5.3');
  const ups = await x.call('mods:check', { id: p.id }); assert.equal(ups.length, 1); assert.deepEqual([ups[0].title, ups[0].from, ups[0].to], ['Sodium', '0.5.3', '0.5.8']);
  assert.equal(await x.call('mods:update', { id: p.id }), 1); assert.deepEqual(mods(), ['fabric-api-0.92.0.jar', 'sodium-0.5.8.jar']); assert.equal((await x.call('mods:check', { id: p.id })).length, 0);
  await x.call('mods:toggle', { id: p.id, file: 'sodium-0.5.8.jar' }); assert.deepEqual((await x.call('mods:list', { id: p.id })).find(file => file.file.startsWith('sodium-')), { file: 'sodium-0.5.8.jar.disabled', enabled: false });
  await x.call('mods:toggle', { id: p.id, file: 'sodium-0.5.8.jar.disabled' }); const jar = path.join(tmp(), 'mio.jar'); fs.writeFileSync(jar, 'x'); x.pf.dialogQueue.push(jar);
  assert.equal(await x.call('mods:add', { id: p.id }), true); assert.ok(mods().includes('mio.jar')); await x.call('mods:remove', { id: p.id, file: '../../mio.jar' }); assert.ok(!mods().includes('mio.jar'));
  fs.writeFileSync(jar.replace('.jar', '.txt'), 'x'); x.pf.dialogQueue.push(jar.replace('.jar', '.txt')); await assert.rejects(x.call('mods:add', { id: p.id }), /\.jar/);
});
test('modrinth: modpacks .mrpack (importar, overrides, filtros y zip-slip)', async t => {
  const x = boot(); t.after(x.restore); const f1 = x.w.file('pack-mod.jar', 'PACKMOD');
  const idx = { name: 'Mi Pack', dependencies: { minecraft: '1.20.1', 'fabric-loader': '0.15.11' }, files: [{ path: 'mods/pack-mod.jar', downloads: [f1.url], hashes: { sha1: f1.hashes.sha1 } }, { path: 'mods/solo-servidor.jar', downloads: ['https://cdn.test/x'], hashes: {}, env: { client: 'unsupported' } }] };
  const zip = zipOf(tmp(), { 'modrinth.index.json': JSON.stringify(idx), 'overrides/config/a.toml': 'k=1', 'client-overrides/options.txt': 'fov:70' }), pack = path.join(tmp(), 'mi-pack.mrpack'); fs.copyFileSync(zip, pack); x.pf.dialogQueue.push(pack);
  const p = await x.call('pack:import'); assert.equal(p.name, 'Mi Pack'); assert.equal(p.loader, 'fabric'); const d = x.app.services.paths.profileDir(p.id);
  assert.equal(fs.readFileSync(path.join(d, 'mods/pack-mod.jar'), 'utf8'), 'PACKMOD'); assert.equal(fs.readFileSync(path.join(d, 'config/a.toml'), 'utf8'), 'k=1'); assert.ok(fs.existsSync(path.join(d, 'options.txt'))); assert.ok(!fs.existsSync(path.join(d, 'mods/solo-servidor.jar')));
  idx.files[0].path = '../../escape.jar'; const bad = zipOf(tmp(), { 'modrinth.index.json': JSON.stringify(idx) }), badPack = path.join(tmp(), 'bad.mrpack'); fs.copyFileSync(bad, badPack); x.pf.dialogQueue.push(badPack); const before = (await x.call('profile:list')).length;
  await assert.rejects(x.call('pack:import'), /Ruta no permitida/); assert.equal((await x.call('profile:list')).length, before, 'un modpack fallido no deja perfil');
  const invalid = zipOf(tmp(), { 'otra.txt': 'x' }), invalidPack = path.join(tmp(), 'invalid.mrpack'); fs.copyFileSync(invalid, invalidPack); x.pf.dialogQueue.push(invalidPack); await assert.rejects(x.call('pack:import'), /no es un modpack/);
});
test('catálogo: Modrinth es el único proveedor de instalación publicado', async t => {
  const x = boot(); t.after(x.restore);
  await assert.rejects(x.call('cf:search', { q: 'Sodium' }), /Acción desconocida/);
  const manifest = { manifestType: 'minecraftModpack', name: 'Pack CF', minecraft: { version: '1.20.1', modLoaders: [{ id: 'fabric-0.15.11', primary: true }] }, files: [{ projectID: 1, fileID: 2, required: true }] };
  const pack = zipOf(tmp(), { 'manifest.json': JSON.stringify(manifest) }); x.pf.dialogQueue.push(pack);
  const before = (await x.call('profile:list')).length;
  await assert.rejects(x.call('pack:import'), /Modrinth/);
  assert.equal((await x.call('profile:list')).length, before, 'un paquete no compatible no crea una instancia parcial');
});
/* ---------- JUGAR ---------- */
const playable = async t => { const x = await authed(t); await login(x); const p = await x.call('profile:create', { name: 'Jugable', mc: '1.20.1', loader: 'fabric', ram: 2048, resW: 1280, resH: 720, jvm: '-Dmio=1' }); FakeClient.mode = 'ok'; return { x, p }; };
test('jugar: flujo completo de 7 pasos, argumentos reales y estado "en ejecución" verificado', async t => {
  const { x, p } = await playable(t); const r = await x.call('play', { id: p.id }); assert.equal(r.ok, true);
  const steps = x.events.filter(([c]) => c === 'play:step').map(([, d]) => d.step); assert.deepEqual([...new Set(steps)], ['account', 'profile', 'java', 'files', 'args', 'launch']);
  assert.ok(x.events.some(([c]) => c === 'play:running')); const o = FakeClient.last.opts;
  assert.equal(o.authorization.name, 'Notch'); assert.equal(o.authorization.meta.type, 'offline'); assert.equal(o.version.number, '1.20.1'); assert.equal(o.version.custom, 'fabric-loader-0.15.11-1.20.1');
  assert.equal(o.memory.max, '2048M'); assert.ok(o.customArgs.includes('-XX:+UseG1GC') && o.customArgs.includes('-Dmio=1')); assert.deepEqual(o.window, { width: 1280, height: 720 });
  const gameDir = x.app.services.paths.profileDir(p.id), nativeDir = o.overrides.natives;
  assert.equal(o.overrides.gameDirectory, gameDir); assert.equal(o.overrides.cwd, gameDir); assert.equal(o.overrides.natives, nativeDir); assert.ok(nativeDir.startsWith(path.join(gameDir, '.xtl', 'natives'))); assert.ok(fs.existsSync(nativeDir));
  assert.ok(o.customArgs.includes('-Djava.library.path=' + nativeDir));
  assert.ok(o.customArgs.includes('-Dorg.lwjgl.system.SharedLibraryExtractPath=' + nativeDir)); assert.ok(o.customArgs.includes('-Dorg.lwjgl.system.SharedLibraryExtractDirectory=' + path.basename(nativeDir)));
  assert.ok(o.customArgs.some(a => a === '-Dio.netty.native.workdir=' + nativeDir)); assert.ok(o.features.includes('has_custom_resolution')); assert.ok(fs.existsSync(o.javaPath));
  for (const folder of ['resourcepacks','saves','mods','config','logs']) assert.ok(fs.existsSync(path.join(gameDir, folder)));
  await assert.rejects(x.call('play', { id: p.id }), /Ya hay una instancia/);          // no permite doble inicio
  FakeClient.last.client.emit('close', 0); await new Promise((resolve, reject) => { const deadline = Date.now() + 3000; const poll = () => x.events.some(([c, d]) => c === 'play:closed' && d.code === 0 && !d.crashed) ? resolve() : Date.now() > deadline ? reject(new Error('No llegó el evento play:closed')) : setTimeout(poll, 5); poll(); }); assert.ok(x.events.some(([c, d]) => c === 'play:closed' && d.code === 0 && !d.crashed)); assert.ok(!fs.existsSync(nativeDir), 'los nativos temporales se limpian al cerrar Minecraft');
  assert.equal(await x.call('play:state'), false); assert.ok((await x.call('profile:list'))[0].lastPlayed > 0);
});
test('jugar: el filtro final elimina Quick Play del manifiesto y conserva como máximo un destino explícito', async () => {
  const { EventEmitter } = require('node:events');
  const Handler = require('minecraft-launcher-core/components/handler');
  const quickPlayEntries = [
    ['has_quick_plays_support', '--quickPlayPath', '${quickPlayPath}'],
    ['is_quick_play_singleplayer', '--quickPlaySingleplayer', '${quickPlaySingleplayer}'],
    ['is_quick_play_multiplayer', '--quickPlayMultiplayer', '${quickPlayMultiplayer}'],
    ['is_quick_play_realms', '--quickPlayRealms', '${quickPlayRealms}']
  ].map(([feature, flag, value]) => ({ rules: [{ action: 'allow', features: { [feature]: true } }], value: [flag, value] }));
  const launchArgs = ['--username', '${auth_player_name}', '--version', '${version_name}', '--gameDir', '${game_directory}', '--assetsDir', '${assets_root}', ...quickPlayEntries];
  const getArgs = async (features, quickPlay) => {
    const client = new EventEmitter(); client.options = { overrides: {}, timeout: 1000 };
    const handler = new Handler(client);
    // MCLC mutates argument arrays while replacing rule objects, so mimic its
    // freshly parsed manifest per process instead of sharing the fixture.
    handler.version = { assets: '26.3', arguments: { game: launchArgs.map(arg => arg && typeof arg === 'object' ? structuredClone(arg) : arg) } };
    handler.options = {
      authorization: { name: 'Notch', uuid: '069a79f444e94726a5befca90e38aaf5', access_token: 'offline', user_properties: '{}', meta: { type: 'offline' } },
      root: tmp(), version: { number: '26.3', type: 'release' }, overrides: { gameDirectory: tmp() }, features, quickPlay
    };
    return handler.getLaunchOptions();
  };
  const { normalizeLaunchArguments, installQuickPlayGuard, withNativeAccess, withMinecraftRuntimeFix } = require('../src/main/game');
  const flags = args => args.filter(arg => typeof arg === 'string' && /^--quickPlay/.test(arg));
  const brokenManifestOutput = await getArgs([], undefined);
  assert.ok(flags(brokenManifestOutput).length > 1, 'fixture reproduce el comportamiento inseguro de MCLC 3.18');
  assert.deepEqual(flags(normalizeLaunchArguments(brokenManifestOutput)), [], 'el inicio normal elimina todas las opciones rápidas del manifiesto');
  assert.deepEqual(flags(normalizeLaunchArguments(await getArgs(['has_custom_resolution'], undefined))), [], 'la resolución no habilita Quick Play');
  const serverArgs = normalizeLaunchArguments(await getArgs([], { type: 'multiplayer', identifier: 'play.example.net' }), { type: 'multiplayer', identifier: 'play.example.net' });
  assert.deepEqual(flags(serverArgs), ['--quickPlayMultiplayer']); assert.ok(serverArgs.includes('play.example.net'));
  assert.ok(!serverArgs.some(arg => typeof arg === 'string' && arg.includes('${quickPlay')));
  assert.deepEqual(normalizeLaunchArguments(['', undefined, '--username', 'Notch', '--quickPlayPath', 'x', '--quickPlaySingleplayer', 'world', '--quickPlayRealms', 'realm', '--quickPlayMultiplayer', 'old.example'], { type: 'multiplayer', identifier: 'new.example' }), ['--username', 'Notch', '--quickPlayMultiplayer', 'new.example']);
  assert.deepEqual(normalizeLaunchArguments(['--quickPlayMultiplayer', 'x'], { type: 'unsupported', identifier: 'x' }), []);
  const fake = { handler: { getLaunchOptions: async () => brokenManifestOutput }, startMinecraft(args) { this.args = args; } };
  assert.equal(installQuickPlayGuard(fake), true); assert.deepEqual(flags(await fake.handler.getLaunchOptions()), []);
  fake.startMinecraft(brokenManifestOutput); assert.deepEqual(flags(fake.args), [], 'última barrera antes del spawn también normaliza el vector final');
  assert.deepEqual(withNativeAccess(25, ['-Xmx4G']), ['--enable-native-access=ALL-UNNAMED', '-Xmx4G']);
  assert.deepEqual(withNativeAccess(17, ['-Xmx4G']), ['-Xmx4G']);
  assert.deepEqual(withNativeAccess(25, ['--enable-native-access=ALL-UNNAMED']), ['--enable-native-access=ALL-UNNAMED']);
  assert.deepEqual(withMinecraftRuntimeFix('26.3',25,['-Xmx4G']),['-XX:StackShadowPages=32','-Xmx4G']);
  assert.deepEqual(withMinecraftRuntimeFix('26.4',25,['-XX:StackShadowPages=8','-Xmx4G']),['-XX:StackShadowPages=32','-Xmx4G'],'fija el valor recomendado y elimina duplicados/conflictos');
  assert.deepEqual(withMinecraftRuntimeFix('1.21.1',21,['-Xmx4G']),['-Xmx4G'],'no altera versiones antiguas');
});
test('diagnóstico: reconoce cargador y versión del encabezado moderno de sesión',()=>{
  const { analyzeCrash }=require('../src/main/crash-diagnosis');
  const diagnosis=analyzeCrash(-1073741819,['Instancia: Fabulously Optimized','Minecraft: 26.3 · Loader: fabric 0.20.1','[Render thread/INFO]: Reloading ResourceManager: vanilla, fabric-api','[Worker-Main-1/INFO]: Found unifont_all_no_pua-17.0.01.hex, loading'],'win32');
  assert.equal(diagnosis.minecraftVersion,'26.3');assert.equal(diagnosis.loader,'fabric');assert.match(diagnosis.causes.join(' '),/Probar sin fabric/i);assert.match(diagnosis.causes.join(' '),/StackShadowPages=32/);
});
test('jugar: el perfil Vanilla declara la resolución personalizada y omite Quick Play', async t => {
  const x = await authed(t); await login(x);
  const p = await x.call('profile:create', { name: 'Vanilla sin servidor', mc: '1.20.1', loader: 'vanilla', resW: 0, resH: 0 }); FakeClient.mode = 'ok';
  assert.equal((await x.call('play', { id: p.id })).ok, true);
  assert.deepEqual(FakeClient.last.opts.features, ['has_custom_resolution']); assert.equal(FakeClient.last.opts.quickPlay, undefined);
  assert.equal(FakeClient.last.opts.overrides.cwd, x.app.services.paths.profileDir(p.id));
  const sessionLog = fs.readFileSync(x.app.services.game.stats().lastLog, 'utf8'); assert.match(sessionLog, /Quick Play: desactivado/); assert.match(sessionLog, /Características opcionales de MCLC: has_custom_resolution/);
  FakeClient.last.client.emit('close', 0);
});
test('jugar: añade StackShadowPages=32 a Minecraft 26.3 con Java 25',async t=>{
  const x=await authed(t);await login(x);x.w.manifest.versions.unshift({id:'26.3',type:'release',url:'https://piston-meta.mojang.com/v1/packages/a/26.3.json',releaseTime:'2026-09-15'});x.w.versionMetadata['26.3']={id:'26.3',javaVersion:{majorVersion:25}};
  const p=await x.call('profile:create',{name:'Minecraft 26.3',mc:'26.3',loader:'vanilla'});FakeClient.mode='ok';
  assert.equal((await x.call('play',{id:p.id})).ok,true);assert.ok(FakeClient.last.opts.customArgs.includes('-XX:StackShadowPages=32'));
  assert.match(fs.readFileSync(x.app.services.game.stats().lastLog,'utf8'),/-XX:StackShadowPages=32/);FakeClient.last.client.emit('close',0);
});
test('jugar: no dice "iniciado" si Minecraft se cierra al arrancar (con log del error)', async t => {
  const { x, p } = await playable(t); FakeClient.mode = 'crash';
  await assert.rejects(x.call('play', { id: p.id }), /se cerro durante el inicio \(codigo 1/); assert.ok(x.events.some(([c]) => c === 'play:error')); assert.ok(!x.events.some(([c]) => c === 'play:running'));
  FakeClient.mode = 'noproc'; await assert.rejects(x.call('play', { id: p.id }), /terminó antes de crear el proceso/); assert.equal(await x.call('play:state'), false, 'tras fallar se puede reintentar');
});
test('jugar: no atribuye al resource pack un 0xC0000005 solo porque el arranque cargó recursos', async t => {
  const { x, p } = await playable(t); FakeClient.mode = 'nativeCrash';
  await assert.rejects(x.call('play', { id: p.id }), e => e.diagnosis?.code === '0xC0000005' && e.diagnosis.initialResourceLoad && !e.diagnosis.resourceReload && !e.diagnosis.afterQuickPlay && /AMD Radeon/.test(e.diagnosis.graphics || '') && /no demuestra que un resource pack sea la causa/.test(e.diagnosis.causes.join(' ')));
  assert.ok(x.events.some(([c,d]) => c === 'play:error' && d.diagnosis?.code === '0xC0000005'));
  const findings = (await x.call('diagnostics:run')).findings;
  assert.ok(findings.some(f => f.title === 'Cierre nativo durante la carga inicial' && f.action === null && f.profileId === p.id));
  assert.match(fs.readFileSync(x.app.services.game.stats().lastLog, 'utf8'), /Excepción nativa de Windows|excepción nativa|0xC0000005/i);
  FakeClient.mode = 'ok';
});
test('jugar: reconoce el cierre posterior a conectar y la recuperación omite Quick Play una vez', async t => {
  const { x, p } = await playable(t), logs = x.app.services.paths.logs;
  FakeClient.mode = 'nativeCrashAfterQuickPlay';
  const result = await x.call('play', { id: p.id, serverId: 'featured-hypixel' });
  assert.equal(result.ok, true, 'alcanzar Connecting significa que el cliente llegó a arrancar');
  assert.deepEqual(FakeClient.last.opts.quickPlay, { type: 'multiplayer', identifier: 'mc.hypixel.net' });
  await new Promise(resolve => setTimeout(resolve, 45));
  const closed = x.events.findLast(([channel]) => channel === 'play:closed')?.[1];
  assert.equal(closed?.diagnosis?.afterQuickPlay, true);
  assert.equal(closed?.diagnosis?.resourceReload, false, 'la carga inicial del atlas ocurrió antes de conectar');
  assert.equal(closed?.diagnosis?.server, 'mc.hypixel.net:25565');
  const recoveryFile = path.join(logs, `safe-start-${p.id}.json`);
  assert.equal(JSON.parse(fs.readFileSync(recoveryFile, 'utf8')).skipQuickPlay, true);

  FakeClient.mode = 'ok';
  await x.call('play', { id: p.id, serverId: 'featured-hypixel' });
  assert.equal(FakeClient.last.opts.quickPlay, undefined, 'el único inicio seguro abre el menú en lugar de volver a conectar');
  const running = x.events.findLast(([channel]) => channel === 'play:running')?.[1];
  assert.equal(running?.recoveryQuickPlaySkipped, true);
  assert.match(fs.readFileSync(x.app.services.game.stats().lastLog, 'utf8'), /se omitió la conexión automática anterior/i);
  assert.equal(fs.existsSync(recoveryFile), false, 'la recuperación única se consume al crear Java');
  FakeClient.last.client.emit('close', 0);
  FakeClient.mode = 'ok';
});
test('jugar: identifica Programmer Art tras conectar y prepara una única recuperación en Vanilla',async t=>{
  const {x,p}=await playable(t),logs=x.app.services.paths.logs,gameDir=x.app.services.paths.profileDir(p.id);fs.mkdirSync(gameDir,{recursive:true});fs.writeFileSync(path.join(gameDir,'options.txt'),'resourcePacks:["vanilla","programmer_art"]\nincompatibleResourcePacks:[]\nshaderPack:OFF\n');
  FakeClient.mode='nativeCrashAfterProgrammerArt';const result=await x.call('play',{id:p.id,serverId:'featured-hypixel'});assert.equal(result.ok,true);await new Promise(resolve=>setTimeout(resolve,45));
  const closed=x.events.findLast(([channel])=>channel==='play:closed')?.[1];assert.equal(closed?.diagnosis?.resourceReload,true);assert.ok(closed.diagnosis.resourcePacks.includes('programmer_art'));assert.match(closed.diagnosis.summary,/programmer_art/i);assert.match(closed.diagnosis.causes.join(' '),/Programmer Art.*pack integrado/i);
  const marker=path.join(logs,`safe-start-${p.id}.json`);assert.equal(JSON.parse(fs.readFileSync(marker,'utf8')).skipQuickPlay,true);
  FakeClient.mode='ok';await x.call('play',{id:p.id,serverId:'featured-hypixel'});const running=x.events.findLast(([channel])=>channel==='play:running')?.[1];assert.equal(running.safeMode,true);assert.equal(running.recoveryQuickPlaySkipped,true);assert.match(fs.readFileSync(path.join(gameDir,'options.txt'),'utf8'),/resourcePacks:\["vanilla"\]/);assert.equal(fs.existsSync(marker),false);
  assert.equal(fs.readFileSync(path.join(gameDir,'options.txt'),'utf8').includes('programmer_art'),false,'la selección inestable se restablece a Vanilla en la recuperación');FakeClient.last.client.emit('close',0);FakeClient.mode='ok';
});
test('jugar: explica el cierre sin crash report por Quick Play duplicado', async t => {
  const { x, p } = await playable(t); FakeClient.mode = 'quickPlayCrash';
  await assert.rejects(x.call('play', { id: p.id }), e => e.diagnosis?.code === 'QUICK_PLAY_ARGUMENT_CONFLICT' && e.diagnosis.quickPlayConflict);
  assert.ok(x.events.some(([c, d]) => c === 'play:error' && d.diagnosis?.code === 'QUICK_PLAY_ARGUMENT_CONFLICT'));
  const log = fs.readFileSync(x.app.services.game.stats().lastLog, 'utf8'); assert.match(log, /Only one quick play option can be specified/);
  FakeClient.mode = 'ok';
});
test('jugar: conserva el inicio seguro si la autenticación falla antes de crear Java', async t => {
  const { x, p } = await playable(t), d = x.app.services.paths.profileDir(p.id), logs = x.app.services.paths.logs;
  const recoveryFile = path.join(logs, `safe-start-${p.id}.json`);
  fs.mkdirSync(logs, { recursive: true }); fs.mkdirSync(path.join(d, 'resourcepacks'), { recursive: true });
  fs.writeFileSync(path.join(d, 'resourcepacks', 'keep.zip'), 'keep'); fs.writeFileSync(recoveryFile, JSON.stringify({ profileId: p.id }));
  const authorize = x.app.services.accounts.authorization;
  x.app.services.accounts.authorization = async () => { const error = new Error('TLS temporal'); error.code = 'AUTH_NETWORK'; throw error; };
  await assert.rejects(x.call('play', { id: p.id }), /TLS temporal/);
  assert.ok(fs.existsSync(recoveryFile), 'un error de autenticación no consume el intento seguro');
  assert.ok(fs.existsSync(path.join(d, 'resourcepacks', 'keep.zip')), 'no se mueven recursos antes de autenticar');
  x.app.services.accounts.authorization = authorize; FakeClient.mode = 'ok';
  await x.call('play', { id: p.id });
  assert.ok(!fs.existsSync(recoveryFile), 'el intento se consume solo cuando el proceso Java existe');
  assert.ok(!fs.existsSync(path.join(d, 'resourcepacks', 'keep.zip')), 'el inicio seguro aparta recursos después de completar la autenticación');
  FakeClient.last.client.emit('close', 0); FakeClient.mode = 'ok';
});
test('jugar: consume una única recuperación reversible, mantiene mods y libera el estado tras errores de proceso', async t => {
  const { x, p } = await playable(t), d = x.app.services.paths.profileDir(p.id), logs = x.app.services.paths.logs;
  fs.mkdirSync(path.join(d, 'resourcepacks'), { recursive: true }); fs.mkdirSync(path.join(d, 'shaderpacks'), { recursive: true }); fs.mkdirSync(path.join(d, 'mods'), { recursive: true }); fs.writeFileSync(path.join(d, 'resourcepacks', 'bad.zip'), 'preservar'); fs.writeFileSync(path.join(d, 'shaderpacks', 'bad.zip'), 'preservar shader'); fs.writeFileSync(path.join(d, 'mods', 'any.jar'), 'mod');
  fs.mkdirSync(logs, { recursive: true }); fs.writeFileSync(path.join(logs, `safe-start-${p.id}.json`), JSON.stringify({ profileId: p.id }));
  FakeClient.mode = 'ok'; await x.call('play', { id: p.id }); const running = x.events.findLast(([c]) => c === 'play:running')[1]; assert.equal(running.safeMode, true); assert.deepEqual(running.recoveryResources.moved.sort(), ['resourcepacks','shaderpacks']);
  assert.equal(fs.readFileSync(path.join(d, 'mods', 'any.jar'), 'utf8'), 'mod'); assert.match(fs.readFileSync(path.join(d, 'options.txt'), 'utf8'), /maxFps:240/); assert.ok(!fs.existsSync(path.join(logs, `safe-start-${p.id}.json`)));
  FakeClient.last.client.emit('close', 0); FakeClient.mode = 'processError'; await assert.rejects(x.call('play', { id: p.id }), /spawn EACCES/); assert.equal(await x.call('play:state'), false);
  FakeClient.mode = 'throw'; await assert.rejects(x.call('play', { id: p.id }), /fallo sincrono de spawn/); assert.equal(await x.call('play:state'), false); FakeClient.mode = 'ok';
});
test('jugar: exige cuenta y cargador instalado, y permite autenticación offline soportada', async t => {
  const x = boot(); t.after(x.restore); const p = await x.call('profile:create', { name: 'P', mc: '1.20.1', loader: 'vanilla' });
  await assert.rejects(x.call('play', { id: p.id }), e => e.code === 'NO_ACCOUNT');
  await login(x); const fabric = await x.call('profile:create', { name: 'Fabric', mc: '1.20.1', loader: 'fabric' });
  fs.rmSync(path.join(x.app.services.paths.root, 'versions', fabric.custom), { recursive: true });
  await assert.rejects(x.call('play', { id: fabric.id }), /Falta el cargador/);
  const r = await x.call('profile:create', { name: 'Vanilla', mc: '1.20.1', loader: 'vanilla' }); FakeClient.mode = 'ok';
  assert.equal((await x.call('play', { id: r.id })).ok, true); FakeClient.last.client.emit('close', 0);
});
/* ---------- IPC y utilidades ---------- */
test('ipc: errores estructurados, enlaces externos permitidos y registros', async t => {
  const x = boot(); t.after(x.restore); assert.deepEqual(await x.app.invoke('nada'), { ok: false, error: 'Acción desconocida: nada' });
  await x.call('app:external', { url: 'https://minecraft.net/' }); await assert.rejects(x.call('app:external', { url: 'https://evil.example/' }), /no permitida/); await assert.rejects(x.call('app:external', { url: 'file:///etc/passwd' }), /no permitida/);
  await x.call('app:open', { what: 'logs' }); assert.ok(x.pf.paths.includes(x.app.services.paths.logs)); x.app.services.log.info('hola'); assert.ok((await x.call('log:tail')).some(l => l.includes('hola'))); await x.call('log:clear'); assert.equal((await x.call('log:tail')).length, 0);
  const info = await x.call('app:info'); assert.equal(info.version, '1.0.0'); assert.equal(Object.hasOwn(info, 'licenses'), false);
  assert.deepEqual((await x.call('app:licenses')).map(item => item.name).sort(), Object.keys(require('../package.json').dependencies).sort());
  assert.equal((await x.call('app:update')).status, 'dev');
});
/* ---------- instalador ---------- */
test('instalador: configuración, iconos y documentos de firma presentes', () => {
  const root = path.join(__dirname, '..'), pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))), b = pkg.build, n = b.nsis;
  assert.equal(b.productName, 'Ruby Client'); assert.equal(n.oneClick, false); assert.equal(n.allowToChangeInstallationDirectory, true); assert.ok(n.createDesktopShortcut && n.createStartMenuShortcut); assert.equal(n.deleteAppDataOnUninstall, false);
  assert.ok(pkg.version && pkg.author && pkg.description && b.copyright, 'versión, editor, descripción y copyright');
  assert.deepEqual(b.linux.target, ['pacman', 'AppImage'], 'Linux publica paquete Arch antes que AppImage para conservar metadatos AppImage');
  assert.equal(b.linux.artifactName, 'Ruby-Client-${version}-${arch}.${ext}');
  assert.equal(b.pacman.packageName, 'ruby-client'); assert.equal(b.pacman.artifactName, 'Ruby-Client-${version}-${arch}.pacman'); assert.equal(b.pacman.compression, 'zstd');
  assert.equal(pkg.author.email, '310788887+cesardvizbbxote3231-del@users.noreply.github.com');
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'))); assert.equal(lock.version, pkg.version); assert.equal(lock.packages[''].version, pkg.version);
  for (const f of [n.installerIcon, n.uninstallerIcon, n.license, n.installerSidebar, b.win.icon, 'docs/FIRMA-DIGITAL.md', '.github/workflows/build.yml', 'src/renderer/index.html', 'assets/modules.json']) assert.ok(fs.existsSync(path.join(root, f)), 'falta ' + f);
  const bmp = fs.readFileSync(path.join(root, n.installerSidebar)); assert.equal(bmp.readInt32LE(18), 164); assert.equal(bmp.readInt32LE(22), 314);
  const ico = fs.readFileSync(path.join(root, b.win.icon)); assert.equal(ico.readUInt16LE(2), 1); assert.ok(ico.readUInt16LE(4) >= 4);
  const wf = fs.readFileSync(path.join(root, '.github/workflows/build.yml'), 'utf8'); assert.match(wf, /CSC_LINK/); assert.match(wf, /SHA256/i); assert.match(wf, /\.pacman/); assert.match(wf, /libarchive-tools/); assert.match(wf, /actions\/download-artifact@v4/); assert.match(wf, /gh release create/); assert.match(wf, /--publish never/);
  assert.ok(b.files.includes('src/**'));
});

test('empaquetado: todo lo que carga main.js existe y entra en el instalador', () => {
  const root = path.join(__dirname, '..'), pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))), globs = pkg.build.files;
  const covered = rel => globs.some(g => g === rel || (g.endsWith('/**') && rel.startsWith(g.slice(0, -2))));
  const seen = new Set(), walk = f => {
    if (seen.has(f)) return; seen.add(f); assert.ok(fs.existsSync(f), 'falta ' + path.relative(root, f)); assert.ok(covered(path.relative(root, f).split(path.sep).join('/')), 'no se empaqueta: ' + path.relative(root, f));
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/require\('(\.[^']+)'\)/g)) { const t = path.resolve(path.dirname(f), m[1]); walk(fs.existsSync(t) ? t : t + (fs.existsSync(t + '.js') ? '.js' : '.json')); }
  };
  walk(path.join(root, 'main.js')); walk(path.join(root, 'preload.js'));
  for (const f of ['assets/modules.json', 'src/renderer/index.html', 'src/renderer/styles.css', 'src/renderer/util.js', 'src/renderer/skin3d.js', 'src/renderer/app.js', 'src/renderer/app2.js', 'build/icon.png']) assert.ok(fs.existsSync(path.join(root, f)), 'falta ' + f);
  for (const m of fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8').matchAll(/(?:src|href)="([^"]+)"/g)) assert.ok(fs.existsSync(path.join(root, 'src/renderer', m[1])), 'index.html referencia ' + m[1]);
  assert.ok(seen.size >= 14, 'recorrió ' + seen.size + ' módulos');
});
