const LessonReminders=(()=>{
  const panels=new WeakMap();
  function warning(group){
    document.getElementById('lessonReminderDialog')?.remove();
    const dialog=document.createElement('dialog');
    dialog.id='lessonReminderDialog';
    dialog.className='subscription-dialog';
    dialog.setAttribute('aria-labelledby','reminderTitle');
    dialog.innerHTML=`<div class="dialog-heading"><h2 id="reminderTitle">Напоминания · ${escapeHtml(group.name)}</h2>${ActionMenu.icon('close','Закрыть напоминания','data-reminder-close','ui-icon-button icon-close')}</div>
      <div class="reminder-warning"><strong>Экспериментальная функция</strong><p>Примерно за пять минут до начала пары придёт уведомление. Если замену или отмену ещё не внесли в расписание, уведомление может быть неверным. Возможны задержки и пропуски.</p><p>Сверяйтесь с официальным расписанием. Часы указаны по времени Кызыла.</p></div>
      <form><label class="check-label"><input type="checkbox" data-reminder-consent>Я понимаю, что напоминания могут ошибаться</label><p data-reminder-status role="status"></p><button type="submit" class="primary" disabled>Включить для этой группы</button></form>`;
    document.body.append(dialog);
    dialog.querySelector('[data-reminder-close]').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.showModal();
    return dialog;
  }

  async function panel(root,group,unavailable=''){
    const previous=panels.get(root),request={snapshot:previous?.snapshot};
    panels.set(root,request);
    if(unavailable&&previous?.unavailable!==unavailable){
      root.innerHTML=`<div class="lesson-reminder-panel"><p class="hint">${escapeHtml(unavailable)}</p></div>`;
    }else if(!root.firstElementChild)root.innerHTML='<div class="lesson-reminder-panel"><button type="button" class="secondary" data-reminder-toggle disabled>Напоминать за 5 минут</button><p class="hint">Эксперимент · Проверяем настройки…</p></div>';
    request.unavailable=unavailable;
    const [preference,device]=await Promise.allSettled([
      callFunction('getLessonReminder',{groupId:group.id},undefined,{fresh:true}),unavailable?null:PushSettings.load(),
    ]);
    if(!root.isConnected||panels.get(root)!==request)return;
    const state=preference.status==='fulfilled'?preference.value:null;
    const config=device.status==='fulfilled'?device.value:null;
    const active=Boolean(state?.enabled&&(unavailable||config?.device?.lessons));
    const snapshot=JSON.stringify([group.id,group.name,state,config,device.status,unavailable]);
    if(snapshot===request.snapshot)return;
    request.snapshot=snapshot;
    const availability=device.status==='rejected'?'Не удалось проверить это устройство.':
      state?.timedLessons===0?'Для этой группы ещё не указано время начала пар.':'';
    root.innerHTML=`<div class="lesson-reminder-panel">
      ${unavailable&&!active?'':`<button type="button" class="secondary" data-reminder-toggle aria-pressed="${active}">${unavailable?'Отключить сохранённые напоминания':active?'За 5 минут · включено':'Напоминать за 5 минут'}</button>`}
      <p class="hint">${unavailable?escapeHtml(unavailable):`<strong class="experimental-mark">Эксперимент</strong> · ${availability||'При изменениях расписания возможны ошибки.'}`}</p></div>`;
    const toggle=root.querySelector('[data-reminder-toggle]');
    if(!toggle)return;
    toggle.onclick=async event=>{
      const trigger=event.currentTarget;
      if(active){
        trigger.disabled=true;
        try{
          await callFunction('setLessonReminder',{groupId:group.id,enabled:false});
          Portal.toast('Напоминания о парах отключены','','success');
          await panel(root,group,unavailable);
        }catch(error){Portal.toast('Не удалось изменить напоминания',error.message,'danger');}
        finally{trigger.disabled=false;}
        return;
      }
      const dialog=warning(group);
      const submit=dialog.querySelector('[type="submit"]'),consent=dialog.querySelector('[data-reminder-consent]');
      consent.onchange=()=>{submit.disabled=!consent.checked;};
      dialog.querySelector('form').onsubmit=async event=>{
        event.preventDefault();
        if(submit.disabled||!consent.checked)return;
        submit.disabled=consent.disabled=true;
        try{
          await PushSettings.enableLessons(config);
          await callFunction('setLessonReminder',{groupId:group.id,enabled:true,acknowledged:true});
          dialog.close();Portal.toast('Напоминания включены','Сверяйтесь с официальным расписанием.','success');
          if(root.isConnected)await panel(root,group,unavailable);
        }catch(error){
          dialog.querySelector('[data-reminder-status]').textContent=error.message;
          submit.disabled=consent.disabled=false;
        }
      };
    };
  }
  return {panel};
})();
