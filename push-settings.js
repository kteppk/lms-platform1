const PushSettings=(()=>{
 const supported=()=>isSecureContext&&'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
 const unbase=v=>Uint8Array.from(atob(v.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
 async function subscription(){const registration=await navigator.serviceWorker.getRegistration();return {registration,sub:await registration?.pushManager.getSubscription()};}
 async function requestPermission(){
  if(!supported())throw Error('Этот браузер не поддерживает push. На iPhone откройте сайт с экрана «Домой».');
  const permission=Notification.permission==='granted'?'granted':await Notification.requestPermission();
  if(permission!=='granted')throw Error('Разрешите уведомления в настройках сайта или устройства.');
 }
 async function save(settings,preferences,accountId=auth.currentUser?.uid){
  if(!settings?.publicKey)throw Error('Служба доставки уведомлений сейчас недоступна. Попробуйте позже.');
  let timeout;
  const registration=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>{
   timeout=setTimeout(()=>reject(Error('Служба уведомлений ещё загружается. Обновите страницу и повторите.')),12000);
  })]).finally(()=>clearTimeout(timeout));
  let sub=await registration.pushManager.getSubscription();
  if(!accountId||auth.currentUser?.uid!==accountId)throw Error('Войдите в аккаунт заново.');
  sub??=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:unbase(settings.publicKey)});
  if(auth.currentUser?.uid!==accountId)throw Error('Войдите в аккаунт заново.');
  const json=sub.toJSON();
  await callFunction('savePushDevice',{endpoint:sub.endpoint,p256dh:json.keys.p256dh,auth:json.keys.auth,...preferences});
 }
 async function render(root,role){
  root.className='push-settings';root.innerHTML='<details><summary>Уведомления на этом устройстве</summary><div data-push-body><p>Проверяем поддержку браузера…</p></div></details>';
  const body=root.querySelector('[data-push-body]');
  if(!supported()){body.innerHTML='<p>Браузер не поддерживает системные уведомления в этом режиме. На iPhone добавьте сайт на экран «Домой» через меню «Поделиться» и откройте его оттуда. Уведомления внутри сайта доступны всегда.</p>';return;}
  try{const config=await load();if(!root.isConnected)return;const device=config.device;
   const chat=['admin','curator'].includes(role)?`<label class="check-label"><input type="checkbox" data-push-chat ${device?.chat?'checked':''}>Новые сообщения в чате сапёров</label>`:'';
   body.innerHTML=`<p>${device?'Уведомления подключены к этому аккаунту.':'Получайте уведомления, даже когда сайт закрыт.'}</p><label class="check-label"><input type="checkbox" data-push-schedule ${device?.schedule!==false?'checked':''}>Изменения подписанных расписаний</label><label class="check-label"><input type="checkbox" data-push-announcements ${device?.announcements?'checked':''}>Объявления администрации</label>${chat}${chat?'<p class="hint">Имя отправителя и начало сообщения могут быть видны на заблокированном экране. Сообщения об ошибках в расписании приходят на все ваши подключённые устройства.</p>':''}<p class="hint">Изменения расписания приходят по группам, на которые вы подписались колокольчиком. Настройки действуют на этом устройстве.</p><div class="actions"><button type="button" class="primary" data-push-save ${config.publicKey?'':'disabled'}>${device?'Сохранить настройки':'Включить уведомления'}</button>${device?'<button type="button" class="secondary" data-push-off>Отключить на устройстве</button>':''}</div><p data-push-status role="status">${config.publicKey?'':'Служба доставки ещё настраивается.'}</p>`;
   body.querySelector('[data-push-save]').onclick=async()=>{
    const button=body.querySelector('[data-push-save]');button.disabled=true;
    const accountId=auth.currentUser?.uid;
    try{
     await requestPermission();
     await save(config,{schedule:body.querySelector('[data-push-schedule]').checked,announcements:body.querySelector('[data-push-announcements]').checked,chat:body.querySelector('[data-push-chat]')?.checked},accountId);
     await render(root,role);root.querySelector('details').open=true;Portal.toast('Настройки уведомлений сохранены','','success');
    }catch(error){body.querySelector('[data-push-status]').textContent=error.message;}finally{button.disabled=false;}
   };
   const off=body.querySelector('[data-push-off]');if(off)off.onclick=async()=>{off.disabled=true;try{await detach();await render(root,role);root.querySelector('details').open=true;}catch(error){body.querySelector('[data-push-status]').textContent=error.message;off.disabled=false;}};
  }catch{if(root.isConnected)body.innerHTML='<p>Не удалось загрузить настройки. Откройте раздел заново при работающем интернете.</p>';}
 }
 async function detach(){if(!supported())return;const {sub}=await subscription();if(sub){await sub.unsubscribe();await callFunction('removePushDevice',{endpoint:sub.endpoint});}}
 async function load(){if(!supported())return null;const {sub}=await subscription();return await callFunction('getPushSettings',{endpoint:sub?.endpoint||''});}
 async function enableLessons(settings){
  const accountId=auth.currentUser?.uid;
  await requestPermission();
  if(!settings?.publicKey)settings=await load();
  await save(settings,{schedule:settings?.device?.schedule??false,announcements:settings?.device?.announcements??false,lessons:true},accountId);
 }
 async function renderChatPrompt(root,accountId){
  const message=root.querySelector('[data-chat-push-message]');
  const enable=root.querySelector('[data-chat-push-enable]');
  const later=root.querySelector('[data-chat-push-later]');
  const status=root.querySelector('[data-chat-push-status]');
  const current=()=>root.isConnected&&auth.currentUser?.uid===accountId;
  const denied=()=>{
   message.textContent='Разрешите уведомления сайта в настройках браузера или телефона.';
   enable.hidden=true;
  };
  later.onclick=()=>{root.hidden=true;root.dataset.dismissed='true';};
  if(!supported()){
   message.textContent='В этом режиме системные уведомления недоступны. На iPhone добавьте сайт на экран «Домой» и откройте его оттуда.';
   enable.hidden=true;root.hidden=false;return;
  }
  if(Notification.permission==='denied'){denied();root.hidden=false;return;}
  root.hidden=Notification.permission==='granted';
  const lookup=load().catch(()=>null);
  enable.onclick=async()=>{
   if(!current())return;
   enable.disabled=true;status.textContent='';
   try{
    await requestPermission();
    const settings=await lookup??await load();
    await save(settings,{schedule:settings?.device?.schedule??false,announcements:settings?.device?.announcements??false,chat:true},accountId);
    if(current()){root.hidden=true;Portal.toast('Уведомления чата включены','','success');}
   }catch(error){
    if(current()){
     if(Notification.permission==='denied')denied();
     status.textContent=error.message;
    }
   }finally{enable.disabled=false;}
  };
  if(root.hidden){
   const settings=await lookup;
   if(current()&&!root.dataset.dismissed)root.hidden=settings?.device?.chat===true;
  }
 }
 return {render,detach,load,enableLessons,renderChatPrompt};
})();
