// Ruby Mail, local notification center, privacy controls and Discord activity.
(() => {
  const { S, call, views, acts, chg } = X, esc = window.esc || (v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])));
  const msg = e => e && e.message || String(e), date = d => d ? new Date(d).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : 'Fecha no disponible';
  Object.assign(S, { mailMessages: [], mailStatus: { configured: false }, mailFilter: 'all', mailSelected: '', notificationItems: [], mailAdmin: false, mailError: '', discordStatus: null });

  const updateCounts = () => {
    S.mailUnread = S.mailMessages.filter(m => !m.readAt).length;
    S.notificationUnread = S.notificationItems.filter(n => !n.readAt).length;
    const b = $('#notification-count'); if (b) { b.hidden = !S.notificationUnread; b.textContent = S.notificationUnread > 99 ? '99+' : String(S.notificationUnread); }
    const badge = $('#mail-count'); if (badge) { badge.hidden = !S.mailUnread; badge.textContent = S.mailUnread > 99 ? '99+' : String(S.mailUnread); }
  };
  async function refreshMail(force = false) {
    S.mailStatus = await call('mail:status'); S.mailMessages = await call('mail:list');
    if (force && S.mailStatus.configured) { const r = await call('mail:sync'); S.mailMessages = r.messages || await call('mail:list'); }
    updateCounts();
  }
  async function refreshNotifications() { S.notificationItems = await call('notification:list'); updateCounts(); }
  const mailTypes = { news: 'Noticias', update: 'Actualización', maintenance: 'Mantenimiento', important: 'Importante', custom: 'Personalizado' };
  let mailFirstSyncStarted = false;
  views.mail = async () => {
    const el = $('#mail'); await refreshMail();
    const configured = S.mailStatus.configured;
    const all = S.mailMessages, shown = all.filter(m => S.mailFilter === 'unread' ? !m.readAt : S.mailFilter === 'important' ? m.important : true);
    const selected = all.find(m => m.id === S.mailSelected) || shown[0] || null;
    el.innerHTML = `<div class="page-heading"><div><span class="eyebrow">Ruby CLIENT · MENSAJES</span><h1>Buzón</h1><p class="tag">Ruby Mail · ${configured ? 'conectado al servidor configurado' : 'backend remoto sin configurar'}</p></div><div class="row" style="margin:0"><button class="btn g s" data-act="mailSync" ${configured ? '' : 'disabled'}>Sincronizar</button><button class="btn s" data-act="toggleMailAdmin">${S.mailAdmin ? 'Cerrar administración' : 'Administrar mensajes'}</button></div></div>`+
      (!configured ? `<div class="banner warn"><div><b>El buzón remoto no está configurado</b><div class="tag">No se han creado mensajes de muestra. Configura el endpoint HTTPS del servidor en Ajustes para recibir anuncios o habilitar el panel administrativo.</div><button class="btn g s" data-act="socialSettings">Configurar conexión</button></div></div>` : '')+
      (S.mailError ? `<div class="banner err">${esc(S.mailError)}</div>` : '')+
      (S.mailAdmin ? adminPanel() : '')+
      `<div class="mail-layout"><div class="mail-list card"><div class="seg">${[['all','Todos'],['unread','No leídos'],['important','Importantes']].map(([k,t])=>`<button class="${S.mailFilter===k?'on':''}" data-act="mailFilter" data-filter="${k}">${t}${k==='unread'&&S.mailUnread?' · '+S.mailUnread:''}</button>`).join('')}</div><div class="mail-items">${shown.map(m=>`<button class="mail-item ${m.id===selected?.id?'selected':''} ${m.readAt?'':'unread'}" data-act="openMail" data-id="${esc(m.id)}"><span class="mail-item-top"><b>${esc(m.title)}</b>${m.important?'<i class="priority-dot" title="Importante"></i>':''}</span><span>${esc(m.sender)} · ${date(m.publishedAt)}</span><small>${esc((m.body||'').slice(0,90))}</small></button>`).join('')||`<div class="empty-state"><b>${configured?'No hay mensajes en esta bandeja':'Buzón pendiente de configuración'}</b><span>${configured?'Cuando el servidor publique anuncios, aparecerán aquí.':'Conecta Ruby Mail para recibir noticias y avisos oficiales.'}</span></div>`}</div></div><article class="mail-detail card">${selected?`<div class="mail-detail-meta"><span class="pill ${selected.important?'warn':'acc'}">${selected.important?'Importante':esc(mailTypes[selected.type]||'Mensaje')}</span><span class="tag">${date(selected.publishedAt)}</span></div><span class="eyebrow">${esc(selected.sender)}</span><h2>${esc(selected.title)}</h2><div class="mail-body">${esc(selected.body).replace(/\n/g,'<br>')}</div><button class="btn g s" data-act="deleteMail" data-id="${esc(selected.id)}">Quitar de mi buzón</button>`:`<div class="empty-state"><b>Selecciona un mensaje</b><span>Los anuncios y novedades aparecerán en la bandeja.</span></div>`}</article></div>`;
    updateCounts();
    if (configured && !mailFirstSyncStarted) {
      mailFirstSyncStarted = true;
      call('mail:sync').then(async result => {
        S.mailMessages = result.messages || await call('mail:list'); S.mailStatus = await call('mail:status'); updateCounts();
        if (S.view === 'mail') views.mail();
      }).catch(error => {
        S.mailError = msg(error); if (S.view === 'mail') views.mail();
      });
    }
  };
  function adminPanel() {
    return `<section class="card mail-admin"><div class="page-heading"><div><span class="eyebrow">PANEL REMOTO</span><h2>Administrar Ruby Mail</h2><p class="tag">La autenticación y permisos los valida el servidor. La sesión solo vive en memoria.</p></div><button class="btn g s" data-act="mailAdminLogout">Cerrar sesión admin</button></div>`+
      `<div class="mail-admin-login"><label>Usuario administrativo<input id="mail-admin-user" autocomplete="username" maxlength="120"></label><label>Contraseña<input id="mail-admin-pass" type="password" autocomplete="current-password" maxlength="500"></label><button class="btn s" data-act="mailAdminLogin" ${S.mailStatus.configured?'':'disabled'}>Iniciar sesión con el servidor</button></div>`+
      `<details class="mail-composer"><summary>Redactar anuncio</summary><div class="f2"><label>Título<input id="mail-title" maxlength="140"></label><label>Tipo<select id="mail-type">${Object.entries(mailTypes).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label class="wide">Contenido<textarea id="mail-body" rows="5" maxlength="10000"></textarea></label><label>Destinatarios<select id="mail-recipient-type"><option value="all">Todos los usuarios</option><option value="user">Usuario específico</option></select></label><label>Identificador del usuario<input id="mail-recipient" maxlength="160" placeholder="Requerido para usuario específico"></label><label>Fecha de publicación (opcional)<input id="mail-publish" type="datetime-local"></label><label class="checkline"><input id="mail-important" type="checkbox"> Marcar como importante</label></div><button class="btn" data-act="mailSend">Enviar o programar</button><button class="btn g s" data-act="mailHistory">Ver historial de envíos</button><div id="mail-history" class="tag"></div><p class="tag">Al enviar, el servidor almacena el anuncio y define su distribución. El cliente no transmite mensajes entre usuarios localmente.</p></details></section>`;
  }
  views.notifications = async () => {
    const el = $('#notifications'); await refreshNotifications();
    el.innerHTML = `<div class="page-heading"><div><span class="eyebrow">CENTRO DE ACTIVIDAD</span><h1>Notificaciones</h1><p class="tag">Avisos guardados en este dispositivo. ${S.notificationUnread} sin leer.</p></div><button class="btn g s" data-act="clearReadNotifications">Marcar todas como leídas</button></div><div class="notice-list">${S.notificationItems.map(n=>`<article class="notice-card ${n.readAt?'read':'unread'} ${n.important?'important':''}"><span class="notice-icon ${esc(n.type)}">${n.type==='mail'?'✉':n.type==='game'?'▶':n.type==='error'?'!':n.type==='update'?'↻':'•'}</span><div class="notice-copy"><b>${esc(n.title)}</b><span>${esc(n.body)}</span><small>${date(n.createdAt)}</small></div><div class="notice-actions">${!n.readAt?`<button class="btn g s" data-act="readNotification" data-id="${esc(n.id)}">Leída</button>`:''}${n.action?.view?`<button class="btn g s" data-act="openNoticeAction" data-view="${esc(n.action.view)}" data-message="${esc(n.action.id||'')}">Abrir</button>`:''}<button class="btn r s" data-act="removeNotification" data-id="${esc(n.id)}" aria-label="Eliminar aviso">×</button></div></article>`).join('')||'<div class="empty-state"><b>Todo al día</b><span>Aquí se guardarán mensajes nuevos, errores de inicio, sesiones y avisos.</span></div>'}</div>`;
    updateCounts();
  };
  async function refreshDiscord() { try { S.discordStatus = await call('discord:status'); } catch {} }
  const renderSocialSettings = async () => {
    // Mail and Discord keep their existing behavior; their optional server/API
    // controls are intentionally omitted from the compact Settings screen.
    $('#social-settings')?.remove();
  };
  const oldSettings = views.settings;
  views.settings = async () => { await oldSettings(); renderSocialSettings(); };

  Object.assign(acts, {
    openNotifications: () => X.go('notifications'), openMailCenter: () => X.go('mail'), socialSettings: () => X.go('settings'),
    mailFilter: b => { S.mailFilter=b.dataset.filter; views.mail(); },
    mailSync: async () => { S.mailError=''; try { const r=await call('mail:sync'); S.mailMessages=r.messages||await call('mail:list'); S.mailStatus=await call('mail:status'); S.mailUnread=S.mailMessages.filter(x=>!x.readAt).length; toast('Buzón sincronizado'); } catch(e) { S.mailError=msg(e); toast(msg(e),'err',9000); } views.mail(); },
    openMail: async b => { S.mailSelected=b.dataset.id; await call('mail:read',{id:S.mailSelected}); S.mailMessages=await call('mail:list'); await refreshNotifications(); views.mail(); },
    deleteMail: async b => { if(!await askConfirm({message:'¿Ocultar este mensaje en este dispositivo?',title:'Ocultar mensaje',confirmLabel:'Ocultar'}))return; await call('mail:remove',{id:b.dataset.id}); S.mailSelected=''; await refreshMail(); views.mail(); },
    toggleMailAdmin: () => { S.mailAdmin=!S.mailAdmin; views.mail(); },
    mailAdminLogin: async b => { b.disabled=true; try { await call('mail:adminLogin',{username:$('#mail-admin-user')?.value,password:$('#mail-admin-pass')?.value}); S.mailAdmin=true; toast('Sesión administrativa iniciada'); views.mail(); } catch(e){toast(msg(e),'err',9000);} finally {b.disabled=false;} },
    mailAdminLogout: async () => { await call('mail:adminLogout'); S.mailAdmin=false; toast('Sesión administrativa cerrada'); views.mail(); },
    mailSend: async b => { const type=$('#mail-recipient-type')?.value, recipient=$('#mail-recipient')?.value.trim(); if(type==='user'&&!recipient){toast('Indica el identificador del destinatario','err');return;} b.disabled=true; try { await call('mail:send',{title:$('#mail-title').value,body:$('#mail-body').value,type:$('#mail-type').value,important:$('#mail-important').checked,recipients:type==='all'?{type:'all'}:{type:'user',id:recipient},publishAt:$('#mail-publish').value?new Date($('#mail-publish').value).toISOString():null}); toast('El servidor aceptó el mensaje'); await acts.mailHistory(); } catch(e){toast(msg(e),'err',9000);} finally{b.disabled=false;} },
    mailHistory: async () => { const el=$('#mail-history'); try { const h=await call('mail:history'); const items=Array.isArray(h)?h:(h.messages||[]); if(el)el.innerHTML=items.map(x=>`<div class="mail-history-row"><b>${esc(x.title||x.subject||'Sin asunto')}</b><span>${esc(mailTypes[x.type]||x.type||'')}</span><small>${date(x.publishedAt||x.createdAt)}</small><button class="btn r s" data-act="mailDeleteSent" data-id="${esc(x.id)}">Eliminar</button></div>`).join('')||'No hay envios anteriores.'; } catch(e){if(el)el.textContent=msg(e);toast(msg(e),'err',8000);} },
    mailDeleteSent: async b => { if(!await askConfirm({message:'¿Eliminar anuncio del historial remoto?',title:'Eliminar anuncio',confirmLabel:'Eliminar',danger:true}))return; try { await call('mail:adminDelete',{id:b.dataset.id}); toast('Anuncio eliminado del servidor'); await acts.mailHistory(); } catch(e){toast(msg(e),'err',9000);} },
    readNotification: async b => { await call('notification:read',{id:b.dataset.id}); await refreshNotifications(); views.notifications(); },
    removeNotification: async b => { await call('notification:remove',{id:b.dataset.id}); await refreshNotifications(); views.notifications(); },
    clearReadNotifications: async () => { await call('notification:markAllRead'); await refreshNotifications(); views.notifications(); },
    openNoticeAction: async b => { const view=b.dataset.view; if(!['home','mail','accounts','profiles','settings','modules','skins','explore'].includes(view))return; if(view==='mail'&&b.dataset.message)S.mailSelected=b.dataset.message; X.go(view); },
    saveSocialSettings: async () => { try { await call('settings:set',{mailApi:$('#mail-api-url').value.trim(),mailShareName:$('#mail-share-name').checked}); await refreshMail(true); toast('Conexión de Ruby Mail guardada'); renderSocialSettings(); } catch(e){toast(msg(e),'err',9000);} },
    saveDiscordSettings: async () => { try { await call('settings:set',{discordAppId:$('#discord-app-id').value.trim(),discordEnabled:$('#discord-enabled').checked}); await refreshDiscord(); await renderSocialSettings(); toast('Preferencias de Discord guardadas'); } catch(e){toast(msg(e),'err',9000);} }
  });
  api.on('mail:new', items => { items.forEach(m=>toast('Nuevo mensaje: '+m.title,'ok',6500)); refreshMail().then(()=>{if(S.view==='mail')views.mail();}); });
  api.on('mail:updated', d => { S.mailUnread=d.unread||0; updateCounts(); if(S.view==='mail')views.mail(); });
  api.on('notification:new', n => { S.notificationItems.unshift(n); S.notificationItems=S.notificationItems.slice(0,250); updateCounts(); toast(n.title,n.type==='error'?'err':'ok',6000); if(S.view==='notifications')views.notifications(); });
  const oldGo = X.go;
  X.go = view => { if(X._shownView===view)return; oldGo(view); call('discord:page',{page:view}).catch(()=>{}); if(S.discordTimer){clearInterval(S.discordTimer);S.discordTimer=null;} if(view==='notifications')refreshNotifications().then(()=>views.notifications()).catch(()=>{}); };
})();
