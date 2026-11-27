'use strict';

const { Auth } = require('msmc');

// App ID approved for Ruby Client by Mojang/Minecraft. It is a public OAuth
// client identifier, not a client secret.
const APPROVED_MINECRAFT_CLIENT_ID = '1948d7e8-b3a0-4543-ac91-ff888f2bec41';
// Tokens created by older Ruby builds belong to MSMC's original client ID.
const LEGACY_MINECRAFT_CLIENT_ID = '00000000402b5328';
function redirectUriFor(clientId) {
  // This exact URI is registered as a Mobile/Desktop redirect for the
  // approved Ruby app. Keep token exchange and the authorization request in
  // sync; a per-client MSAL URI was not registered in Azure and was rejected.
  return 'https://login.microsoftonline.com/common/oauth2/nativeclient';
}

function createMicrosoftAuth(clientId = APPROVED_MINECRAFT_CLIENT_ID) {
  return new Auth({
    client_id: clientId,
    redirect: redirectUriFor(clientId),
    prompt: 'select_account'
  });
}

function launchMicrosoftAuth(auth) {
  const { BrowserWindow } = require('electron');
  const redirect = auth.token.redirect;
  const window = new BrowserWindow({
    width: 520,
    height: 680,
    minWidth: 460,
    minHeight: 560,
    center: true,
    autoHideMenuBar: true,
    title: 'Iniciar sesión con Microsoft',
    backgroundColor: '#ffffff',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  window.setMenu(null);

  return new Promise((resolve, reject) => {
    let settled = false;
    let exchangingCode = false;
    const settleError = error => {
      if (settled) return;
      settled = true;
      reject(error instanceof Error ? error : new Error(String(error || 'Se canceló el inicio de sesión.')));
      if (!window.isDestroyed()) window.close();
    };
    const onClosed = () => {
      if (!settled) {
        settled = true;
        reject(new Error('Se canceló el inicio de sesión con Microsoft.'));
      }
    };
    const onRedirect = (event, target) => {
      if (settled || exchangingCode || typeof target !== 'string') return;
      let callback;
      try {
        callback = new URL(target);
        const expected = new URL(redirect);
        const callbackPath = callback.pathname.replace(/\/$/, '');
        const expectedPath = expected.pathname.replace(/\/$/, '');
        if (callback.protocol !== expected.protocol || callback.host !== expected.host || callbackPath !== expectedPath) return;
      } catch { return; }
      event.preventDefault();
      const code = callback.searchParams.get('code');
      if (!code) {
        const details = callback.searchParams.get('error_description') || callback.searchParams.get('error') || 'Microsoft no devolvió un código de autorización.';
        if (/redirect_uri|redirect uri/i.test(details)) {
          settleError(new Error(`El App ID no tiene registrado el URI de retorno de Electron. Agrega exactamente este URI en la configuración de autenticación de la aplicación: ${redirect}`));
        } else settleError(new Error(details));
        return;
      }
      exchangingCode = true;
      Promise.resolve(auth.login(code, redirect)).then(account => {
        if (settled) return;
        settled = true;
        resolve(account);
        if (!window.isDestroyed()) window.close();
      }, settleError);
    };
    window.on('closed', onClosed);
    window.webContents.on('will-redirect', onRedirect);
    window.webContents.on('will-navigate', onRedirect);
    window.webContents.on('did-finish-load', () => {
      const current = window.webContents.getURL();
      if (!/^https:\/\/(?:login\.live\.com|login\.microsoftonline\.com)\//i.test(current)) return;
      window.webContents.executeJavaScript('document.body.innerText').then(body => {
        if (!settled && /invalid_request/i.test(body) && /redirect[_ ]uri/i.test(body) && /not valid|invalid/i.test(body)) {
          settleError(new Error(`Microsoft rechazó el URI de retorno. Registra exactamente este URI en Authentication > Mobile and desktop applications de la aplicación: ${redirect}`));
        }
      }).catch(() => {});
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.loadURL(auth.createLink()).catch(settleError);
  });
}

module.exports = {
  APPROVED_MINECRAFT_CLIENT_ID,
  LEGACY_MINECRAFT_CLIENT_ID,
  redirectUriFor,
  createMicrosoftAuth,
  launchMicrosoftAuth
};
