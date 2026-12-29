const CuratorChat = (() => {
  let active=null, timer=null, generation=0, cleanup=()=>{};
  const drafts=new Map(),draftWrites=new Map(),e=value=>escapeHtml(value??''),maxPhotos=4;
  const reactions=['👍','❤️','🔥','👏','😂'],maxDocument=128*1024;
  const draftKey=uid=>'lms-chat-draft:curator-chat:'+uid;
  function getDraft(uid){try{return localStorage.getItem(draftKey(uid))||'';}catch{return drafts.get(uid)||'';}}
  function saveDraft(uid,value){
    draftWrites.set(uid,Symbol());
    if(value)drafts.set(uid,value);else drafts.delete(uid);
    try{if(value)localStorage.setItem(draftKey(uid),value);else localStorage.removeItem(draftKey(uid));}catch{}
  }
  const day=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Krasnoyarsk',day:'numeric',month:'long',year:'numeric'});
  const clock=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Krasnoyarsk',hour:'2-digit',minute:'2-digit'});
  const photoPath=id=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)?'/storage/v1/chat-photo/'+id:'';
  const filePath=id=>photoPath(id).replace('/chat-photo/','/chat-document/');
  const fileLink=file=>filePath(file.id)?`<a class="chat-file-link" href="${filePath(file.id)}" download><strong>${e(file.name)}</strong><small>${Math.ceil(file.size/1024)} КиБ</small></a>`:'';
  function swipe(node,move){
    let start=null;
    node.addEventListener('touchstart',event=>{start=event.touches.length===1?event.touches[0]:null;},{passive:true});
    node.addEventListener('touchcancel',()=>{start=null;});
    node.addEventListener('touchend',event=>{
      const first=start;start=null;if(!first||event.touches.length)return;
      const end=event.changedTouches[0],x=end.clientX-first.clientX,y=end.clientY-first.clientY;
      if(Math.abs(x)<45||Math.abs(x)<=Math.abs(y))return;
      if(event.cancelable)event.preventDefault();move(x<0?1:-1);
    },{passive:false});
  }
  const sendIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 9-18 9 4-9-4-9Zm4 9h14"/></svg>';
  const saveIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 12 5 5L20 6"/></svg>';
  const actionTitle='Действия с сообщением';

  function clear(){
    clearTimeout(timer);
    cleanup();cleanup=()=>{};
    active=null;generation++;
    document.body.classList.remove('chat-open');
    document.querySelectorAll('[data-chat-messages]').forEach(node=>node.replaceChildren());
  }

  function quoteText(message){
    if(message.deleted_at)return 'Сообщение удалено';
    return message.body?.trim().slice(0,160)||(message.document?'Документ':'Фотография');
  }

  function quote(message){
    return `<strong>${e(message.author_name)}</strong><span>${e(quoteText(message))}</span>`;
  }

  function messageContent(message){
    if(message.deleted_at)return '<p class="chat-deleted">Сообщение удалено</p>';
    const images=(message.photos||[]).map(photoPath).filter(Boolean);
    return (message.body?`<p>${NewsLinks.render(message.body)}</p>`:'')+(images.length?`<div class="chat-images">${
      images.map((src,i)=>`<a href="${src}" target="_blank" rel="noopener" data-chat-photo aria-label="Открыть фото ${i+1}"><img src="${src}" loading="lazy" decoding="async" alt="Фото ${i+1}"></a>`).join('')
    }</div>`:'')+(message.document?fileLink(message.document):'');
  }

  async function render(root,person){
    clear();
    if(!['curator','admin'].includes(person.role))return;
    const token=generation;
    active=root;window.scrollTo({top:0,behavior:'instant'});
    const ariaLive=root.getAttribute('aria-live');
    document.body.classList.add('chat-open');root.removeAttribute('aria-live');root.classList.add('curator-chat');
    root.setAttribute('aria-label','Чат сапёров и администрации');
    root.innerHTML=`<div class="chat-top"><div class="chat-heading">
      <button type="button" class="chat-back" data-chat-back aria-label="Вернуться к новостям"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 5-7 7 7 7"/></svg></button>
      <button type="button" class="chat-group-heading" data-chat-info aria-haspopup="dialog"><span class="chat-mark" aria-hidden="true">К</span><span class="chat-group-name"><strong>Сапёры и администрация</strong><small>Закрытый рабочий чат</small></span></button>
      <button type="button" class="ui-icon-button chat-search-toggle" data-chat-search-toggle aria-label="Поиск по чату" aria-expanded="false" aria-controls="chatSearch"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg></button>
      ${ActionMenu.render('<button type="button" data-chat-info>Сведения о группе</button><button type="button" data-chat-settings>Уведомления</button>','Меню чата')}</div>
      <div data-chat-pin hidden></div>
      <section id="chatSearch" class="chat-search" aria-label="Поиск по истории" hidden><form data-chat-search-form>
        <label for="chatQuery" class="visually-hidden">Текст поиска</label><input id="chatQuery" type="search" maxlength="100" placeholder="Поиск по сообщениям" required>
        <button type="submit" class="secondary">Найти</button>${ActionMenu.icon('close','Закрыть поиск','data-chat-search-close','ui-icon-button icon-close')}
      </form><p data-chat-search-status role="status"></p><div data-chat-search-results hidden></div></section></div>
      <div class="chat-scroll-wrap"><div class="curator-messages" data-chat-messages role="region" aria-label="Сообщения" tabindex="0">
        <button type="button" class="chat-older" data-chat-older hidden>Загрузить предыдущие сообщения</button><div data-chat-history></div>
      </div><button type="button" class="chat-return" data-chat-return hidden>← К месту чтения</button>
      <button type="button" class="chat-latest" data-chat-latest hidden aria-label="К последним сообщениям" title="К последним сообщениям">↓<span data-chat-new-count hidden></span></button></div>
      <form class="chat-composer" data-chat-form>
        <div class="chat-delivery"><p data-chat-status role="status"></p><button type="button" data-chat-retry class="secondary" hidden>Повторить</button></div>
        <div class="chat-compose-context" data-chat-context hidden><div data-chat-context-text></div>${ActionMenu.icon('close','Отменить действие','data-chat-cancel','ui-icon-button icon-close')}</div>
        <div data-chat-attachments class="chat-attachments" hidden></div>
        <div class="chat-input-row">
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple data-chat-file hidden>
          <input type="file" accept=".pdf,.txt,application/pdf,text/plain" data-chat-document hidden>
          ${ActionMenu.icon('attach','Прикрепить файл','data-chat-attach aria-haspopup="dialog"','ui-icon-button chat-attach')}
          <label for="chatBody" class="visually-hidden">Сообщение</label><textarea id="chatBody" maxlength="4000" rows="1" placeholder="Написать сообщение…" enterkeyhint="enter"></textarea>
          <button type="submit" class="chat-send" aria-label="Отправить сообщение" title="Отправить">${sendIcon}</button>
        </div>
      </form>`;
    const q=selector=>root.querySelector(selector);
    const call=(action,data={})=>callFunction(action,data,undefined,{fresh:true});
    const feed=root.querySelector('[data-chat-messages]'),history=root.querySelector('[data-chat-history]');
    const form=q('[data-chat-form]'),text=form.querySelector('textarea'),send=form.querySelector('.chat-send');
    const status=root.querySelector('[data-chat-status]'),olderButton=root.querySelector('[data-chat-older]'),latest=root.querySelector('[data-chat-latest]');
    const context=form.querySelector('[data-chat-context]'),attachments=form.querySelector('[data-chat-attachments]');
    const fileInput=form.querySelector('[data-chat-file]'),attach=form.querySelector('[data-chat-attach]');
    const messages=new Map(),photos=[];
    let oldest=null,newest=null,revision=null,busy=false,queued=false,forceDown=false,sending=false,preparing=false;
    let pending=null,reply=null,editing=null,preview=null,documentFile=null,pin=null;
    let unreadBoundary=null,unreadCount=0,windowed=false,timeline=0,olderFailed=false,initialized=false,failed='',wantOlder=false,replaceOnLoad=false;
    const backtrack=[],retry=q('[data-chat-retry]');
    let draftVersion=0;
    const valid=()=>root.isConnected&&generation===token;
    const atEnd=()=>feed.scrollHeight-feed.scrollTop-feed.clientHeight<100;
    const read=()=>{if(valid()&&!windowed&&newest&&atEnd()&&!document.hidden&&typeof CuratorChatNotifications!=='undefined')CuratorChatNotifications.read(newest).catch(()=>{});};
    function scrollControls(){
      latest.hidden=!windowed&&atEnd();
      const badge=q('[data-chat-new-count]');
      badge.hidden=!unreadCount;badge.textContent=unreadCount>99?'99+':String(unreadCount);
      latest.setAttribute('aria-label',unreadCount?`К последним сообщениям, новых: ${unreadCount}`:'К последним сообщениям');
      q('[data-chat-return]').hidden=!backtrack.length;
    }
    const bottom=()=>{feed.scrollTop=feed.scrollHeight;scrollControls();read();};
    function feedback(value='',kind=''){status.dataset.delivery=kind;status.textContent=value;}
    const syncError='Не удалось обновить сообщения. Повторим после восстановления связи.';

    function size(){
      if(!valid())return;
      const viewport=window.visualViewport;
      root.style.setProperty('--chat-viewport',(viewport?.height||innerHeight)+'px');
      root.style.setProperty('--chat-top',(viewport?.offsetTop||0)+'px');
      const near=atEnd();
      root.style.setProperty('--chat-desktop-height',Math.max(0,(viewport?.height||innerHeight)-Math.max(0,root.getBoundingClientRect().top)-12)+'px');
      if(near&&!windowed)bottom();else scrollControls();
    }

    function compose(){
      const wasAtEnd=atEnd();
      text.style.height='auto';text.style.height=Math.min(130,text.scrollHeight)+'px';
      text.readOnly=sending&&Boolean(editing);
      send.disabled=sending||preparing||navigator.onLine===false||!(text.value.trim()||(editing?(editing.photos?.length||editing.document):(photos.length||documentFile)));
      attach.hidden=Boolean(editing);
      attach.disabled=sending||preparing;
      context.querySelector('[data-chat-cancel]').disabled=sending&&Boolean(editing);
      if(wasAtEnd&&!windowed)bottom();
    }

    function composerPreview(){
      context.hidden=!editing&&!reply;
      context.querySelector('[data-chat-context-text]').innerHTML=editing?`<strong>Редактирование</strong><span>${e(quoteText(editing))}</span>`:reply?quote(reply):'';
      const label=editing?'Сохранить сообщение':'Отправить сообщение';
      send.setAttribute('aria-label',label);send.title=label;
      send.innerHTML=editing?saveIcon:sendIcon;
      attachments.hidden=Boolean(editing)||!(photos.length||documentFile);
      attachments.innerHTML=editing?'':photos.map((photo,i)=>`<div><img src="${e(photo.url)}" alt="Фото ${i+1}"><small>${e(photo.name)}</small>${
        ActionMenu.icon('close','Убрать фото '+(i+1),`data-chat-remove="${i}"`,'ui-icon-button icon-close')
      }</div>`).join('')+(documentFile?`<div class="chat-document-preview"><strong>${e(documentFile.name)}</strong><small>${Math.ceil(documentFile.size/1024)} КиБ</small>${ActionMenu.icon('close','Убрать документ','data-chat-remove-document','ui-icon-button icon-close')}</div>`:'');
      compose();
    }

    function actionButtons(message,replyLabel){
      return `<button type="button" data-chat-action="reply">${replyLabel}</button>`+
        (message.body?'<button type="button" data-chat-action="copy">Копировать текст</button>':'')+
        '<button type="button" data-chat-action="reaction">Реакция</button>'+
        (message.author_id===person.uid?'<button type="button" data-chat-action="edit">Редактировать</button><button type="button" class="danger-button" data-chat-action="delete">Удалить</button>':'')+
        (person.role==='admin'?`<button type="button" data-chat-action="pin">${pin?.id===message.id?'Открепить':'Закрепить'}</button>`:'');
    }

    function bubble(message){
      const own=message.author_id===person.uid;
      const quoteButton=!message.deleted_at&&message.reply?`<button type="button" class="chat-quote" data-chat-quote="${e(message.reply.id)}">${quote(message.reply)}</button>`:'';
      const menu=message.deleted_at?'':ActionMenu.icon('more',actionTitle,'data-chat-open-actions aria-haspopup="dialog"','ui-icon-button chat-message-actions');
      const counts=message.deleted_at?[]:reactions.filter(emoji=>message.reactions?.[emoji]);
      const reactionButtons=counts.length?`<div class="chat-reactions">${counts.map(emoji=>`<button type="button" data-chat-react="${emoji}" aria-pressed="${message.myReaction===emoji}" aria-label="Реакция ${emoji}, ${message.reactions[emoji]}">${emoji} ${message.reactions[emoji]}</button>`).join('')}</div>`:'';
      return (own?'':`<strong class="chat-author">${e(message.author_name)}</strong>`)+
        quoteButton+messageContent(message)+reactionButtons+`<div class="chat-message-meta"><time datetime="${e(message.created_at)}" title="${e(day.format(new Date(message.created_at)))}">${
          !message.deleted_at&&message.edited_at?'изменено · ':''
        }${e(clock.format(new Date(message.created_at)))}</time>${menu}</div>`;
    }

    function markup(rows,previous){
      let lastDay=previous;
      return rows.map(message=>{
        const datetime=day.format(new Date(message.created_at)),own=message.author_id===person.uid;
        const separator=datetime!==lastDay?`<div class="chat-day" data-chat-day="${e(datetime)}"><span>${e(datetime)}</span></div>`:'';
        lastDay=datetime;
        const initials=String(message.author_name||'К').split(/\s+/).slice(0,2).map(word=>[...word][0]).join('');
        return separator+`<article class="curator-message${own?' own-message':''}" tabindex="-1" data-message-id="${e(message.id)}" data-message-date="${e(datetime)}">
          ${own?'':`<span class="chat-author-avatar" aria-hidden="true">${e(initials)}</span>`}<div class="chat-bubble">${bubble(message)}</div></article>`;
      }).join('');
    }

    const element=id=>history.querySelector(`[data-message-id="${id}"]`);
    const version=message=>BigInt(message?.revision??0);
    function decorate(){
      const unread=unreadBoundary&&element(unreadBoundary);
      if(unread&&!history.querySelector('.chat-unread-boundary'))unread.insertAdjacentHTML('beforebegin','<div class="chat-day chat-unread-boundary"><span>Непрочитанные</span></div>');
      let prior=null;
      for(const node of history.querySelectorAll('[data-message-id]')){
        const message=messages.get(node.dataset.messageId);
        const grouped=prior&&node.dataset.messageDate===prior.date&&message.id!==unreadBoundary&&message.author_id===prior.message.author_id&&
          !message.deleted_at&&!prior.message.deleted_at&&Date.parse(message.created_at)-Date.parse(prior.message.created_at)<=180000;
        node.classList.toggle('chat-grouped',Boolean(grouped));
        prior={message,date:node.dataset.messageDate};
      }
    }
    function anchor(){
      const top=feed.getBoundingClientRect().top;
      const node=[...history.querySelectorAll('[data-message-id]')].find(item=>item.getBoundingClientRect().bottom>top);
      return node?{id:node.dataset.messageId,offset:node.getBoundingClientRect().top-top}:null;
    }
    function restore(point){
      const node=point&&element(point.id);
      if(node)feed.scrollTop+=node.getBoundingClientRect().top-feed.getBoundingClientRect().top-point.offset;
      scrollControls();
    }
    function installWindow(data){
      messages.clear();data.rows.forEach(message=>messages.set(message.id,message));
      history.innerHTML=markup(data.rows);
      oldest=data.rows[0]?.id??null;windowed=!!data.hasNewer;olderButton.hidden=!data.hasOlder;
      olderFailed=false;decorate();
    }
    function overview(data){
      unreadCount=Number(data.unreadCount)||0;
      if(data.pin?.id===pin?.id&&data.pin?.revision===pin?.revision)return;
      pin=data.pin;
      const output=q('[data-chat-pin]');
      output.hidden=!pin;
      output.innerHTML=pin?`<div class="chat-pin"><button type="button" class="chat-pin-content" data-chat-quote="${e(pin.id)}"><span aria-hidden="true">⌖</span><span>${quote(pin)}</span></button>${
        person.role==='admin'?ActionMenu.icon('close','Открепить сообщение','data-chat-unpin','ui-icon-button icon-close'):''
      }</div>`:'';
    }
    function applyChange(message){
      const node=element(message.id);
      if(editing?.id===message.id&&editing.body===message.body&&editing.edited_at===message.edited_at&&!message.deleted_at&&version(message)>version(editing)){
        editing=message;
      }
      if(node&&version(message)>version(messages.get(message.id))){
        messages.set(message.id,message);
        const focused=node.contains(document.activeElement);
        if(focused)ActionMenu.closeAll();
        node.querySelector('.chat-bubble').innerHTML=bubble(message);
        if(focused){
          const toggle=[...node.querySelectorAll('[data-action-menu-toggle],[data-chat-open-actions]')].find(button=>button.getClientRects().length);
          (toggle||node).focus({preventScroll:true});
        }
      }
      for(const button of history.querySelectorAll(`[data-chat-quote="${message.id}"]`)){
        const referring=messages.get(button.closest('[data-message-id]').dataset.messageId);
        if(referring?.reply&&version(message)>version(referring.reply)){
          button.innerHTML=quote(message);referring.reply=message;
        }
      }
      if(reply?.id===message.id&&version(message)>version(reply)){
        reply=message.deleted_at?null:message;
        if(message.deleted_at&&!sending)status.textContent='Сообщение для ответа удалено. Можно отправить без цитаты.';
        if(!editing)composerPreview();
      }
    }

    function loseAccess(){
      saveDraft(person.uid,'');clear();
      root.innerHTML='<p role="alert">Доступ к чату закрыт. Обновите страницу.</p>';
    }

    async function load(older=false,down=false){
      forceDown||=down;
      if(busy){if(older)wantOlder=true;else queued=true;return;}
      if(!valid()||(older&&(!oldest||olderButton.hidden)))return;
      busy=true;olderButton.disabled=true;
      const request=timeline;
      if(older)olderButton.textContent='Загружаем…';
      try {
        const initial=!initialized;
        const [data,meta]=await Promise.all([call('listCuratorMessages',{...(older?{before:oldest}:{after:newest,revision})}),older?null:call('getCuratorChatOverview')]);
        if(!valid()||request!==timeline)return;
        const near=atEnd(),visible=anchor();
        if(meta)overview(meta);
        if(!older){revision=data.revision??revision;newest=data.rows.at(-1)?.id??newest;}
        if(initial&&replaceOnLoad){
          messages.clear();history.replaceChildren();oldest=null;windowed=false;replaceOnLoad=false;
        }
        if(initial)unreadBoundary=forceDown?null:meta?.firstUnreadId;
        if(initial&&unreadBoundary&&!data.rows.some(message=>message.id===unreadBoundary)){
          const neighborhood=await call('getCuratorChatContext',{messageId:unreadBoundary}).catch(error=>{if(error.code==='not-found')return null;throw error;});
          if(!valid()||request!==timeline)return;
          if(neighborhood){
            installWindow(neighborhood);initialized=true;
            element(unreadBoundary)?.scrollIntoView({block:'start',behavior:'instant'});scrollControls();return;
          }
        }
        const fresh=windowed&&!older?[]:data.rows.filter(message=>!messages.has(message.id));
        fresh.forEach(message=>messages.set(message.id,message));
        if(data.hasMoreChanges||!older&&!initial&&data.rows.length===50)queued=true;
        if(fresh.length){
          oldest=oldest&&BigInt(oldest)<BigInt(fresh[0].id)?oldest:fresh[0].id;
          if(older){
            if(history.querySelector('[data-chat-day]')?.dataset.chatDay===day.format(new Date(fresh.at(-1).created_at)))history.querySelector('[data-chat-day]').remove();
            history.insertAdjacentHTML('afterbegin',markup(fresh));
          }else history.insertAdjacentHTML('beforeend',markup(fresh,history.querySelector('.curator-message:last-child')?.dataset.messageDate));
        }
        for(const message of data.changes||[])applyChange(message);
        if(initial||older)olderButton.hidden=data.rows.length<50;
        if(initial&&!fresh.length)history.innerHTML='<p class="chat-empty">Здесь начинается рабочая переписка.<br>Напишите первое сообщение.</p>';
        else if(fresh.length)history.querySelector('.chat-empty')?.remove();
        decorate();initialized=true;olderFailed=false;
        const boundary=initial&&history.querySelector('.chat-unread-boundary');
        if(boundary){boundary.scrollIntoView({block:'start',behavior:'instant'});scrollControls();}
        else if(older)restore(visible);
        else if(!windowed&&(initial||near||forceDown)){bottom();forceDown=false;}
        else restore(visible);
        if(status.textContent===syncError){feedback();if(failed==='load')retry.hidden=true;}
        read();
      }catch(error){
        if(!valid()||request!==timeline)return;
        if(error.code==='permission-denied'){loseAccess();return;}
        if(older)olderFailed=true;
        else if(!sending){feedback(syncError);if(!initialized){failed='load';retry.hidden=false;}}
      }finally{
        olderButton.textContent=olderFailed?'Повторить загрузку истории':'Загрузить предыдущие сообщения';
        busy=false;olderButton.disabled=olderButton.hidden;
        if(queued&&valid()){queued=false;queueMicrotask(()=>load());}
        else if(wantOlder&&valid()){
          wantOlder=false;if(feed.scrollTop<65&&!olderFailed)queueMicrotask(()=>load(true));
        }
      }
    }

    function cancelMode(){
      if(editing){editing=null;text.value=getDraft(person.uid);}
      else reply=null;
      status.textContent='';composerPreview();
    }

    function openPreview(title,html,className='chat-preview',opener=document.activeElement){
      preview?.close();
      const dialog=document.createElement('dialog');preview=dialog;
      dialog.className='subscription-dialog '+className;
      dialog.setAttribute('aria-label',title);
      dialog.innerHTML=`<div class="dialog-heading"><h2>${e(title)}</h2>${
        ActionMenu.icon('close','Закрыть окно','autofocus','ui-icon-button icon-close')
      }</div>`+html;
      document.body.append(dialog);
      dialog.querySelector('.icon-close').onclick=()=>dialog.close();
      dialog.addEventListener('close',()=>{
        dialog.remove();
        if(preview===dialog){preview=null;if(!dialog.dataset.followup&&opener?.isConnected)opener.focus({preventScroll:true});}
      },{once:true});
      dialog.showModal();
      return dialog;
    }

    async function openQuote(id,restorePoint=null){
      const from=anchor();
      if(messages.get(id)?.deleted_at&&!restorePoint){feedback('Сообщение удалено или больше недоступно.');return;}
      if(!element(id)){
        const request=++timeline;
        const result=await call('getCuratorChatContext',{messageId:id});
        if(!valid()||timeline!==request)return;
        installWindow(result);
        if(busy)queued=true;
      }
      const node=element(id);
      if(!node)return;
      if(!restorePoint&&from&&from.id!==id){backtrack.push(from);if(backtrack.length>8)backtrack.shift();}
      if(restorePoint)restore(restorePoint);
      else node.scrollIntoView({block:'center',behavior:'instant'});
      node.focus({preventScroll:true});
      node.classList.add('chat-highlight');setTimeout(()=>node.classList.remove('chat-highlight'),1600);
      scrollControls();
    }

    function openPhoto(sources,index,opener){
      const dialog=openPreview('Фотография','<img class="chat-full-photo" alt="Фото из чата">'+
        (sources.length>1?'<div class="chat-photo-controls"><button type="button" class="secondary" data-photo-prev aria-label="Предыдущее фото">‹</button><span role="status"></span><button type="button" class="secondary" data-photo-next aria-label="Следующее фото">›</button></div>':''),'chat-preview',opener);
      const photo=dialog.querySelector('img'),counter=dialog.querySelector('[role="status"]');
      function show(step=0){
        index=(index+step+sources.length)%sources.length;photo.src=sources[index];
        if(counter)counter.textContent=`${index+1} из ${sources.length}`;
      }
      show();
      if(sources.length<2)return;
      dialog.querySelector('[data-photo-prev]').onclick=()=>show(-1);
      dialog.querySelector('[data-photo-next]').onclick=()=>show(1);
      dialog.addEventListener('keydown',event=>{
        if(!['ArrowLeft','ArrowRight'].includes(event.key))return;
        event.preventDefault();show(event.key==='ArrowLeft'?-1:1);
      });
      swipe(photo,show);
    }
    async function react(message,emoji){
      if(!message||message.deleted_at)return;
      const updated=await call('setCuratorChatReaction',{messageId:message.id,emoji:message.myReaction===emoji?null:emoji});
      if(valid()){const position=anchor();applyChange(updated);restore(position);}
    }

    async function messageAction(action,message){
      if(!message||message.deleted_at||sending)return;
      if(action==='copy'){await navigator.clipboard.writeText(message.body);feedback('Текст скопирован.');return;}
      if(action==='pin'&&person.role==='admin'){await call('setCuratorChatPin',{messageId:pin?.id===message.id?null:message.id});await load();return;}
      if(action!=='reply'&&message.author_id!==person.uid)return;
      if(action==='reply'||action==='edit'){
        if(editing)cancelMode();
        if(action==='reply')reply=message;
        else { editing=message;text.value=message.body; }
        status.textContent='';composerPreview();text.focus();
        text.setSelectionRange(text.value.length,text.value.length);
        return;
      }
      if(action==='delete'&&confirm('Удалить сообщение для всех участников чата?')){
        const saved=await callFunction('deleteCuratorMessage',{messageId:message.id,revision:message.revision??'0'});
        if(!valid())return;
        if(editing?.id===message.id)cancelMode();
        applyChange(saved);await load();
      }
    }

    async function reportError(error){
      if(!valid())return;
      if(error.code==='permission-denied')await load();
      if(valid())status.textContent=error.message;
    }

    function openActions(message,opener){
      if(!message||message.deleted_at)return;
      const dialog=openPreview(actionTitle,`<div class="chat-dialog-actions">${actionButtons(message,'Ответить с цитатой')}</div>
        <div class="chat-reaction-picker" hidden>${reactions.map(emoji=>`<button type="button" data-choose-reaction="${emoji}" aria-pressed="${message.myReaction===emoji}" aria-label="Реакция ${emoji}">${emoji}</button>`).join('')}</div>`,'chat-action-dialog',opener);
      dialog.addEventListener('click',event=>{
        const action=event.target.closest('[data-chat-action]');
        const emoji=event.target.closest('[data-choose-reaction]')?.dataset.chooseReaction;
        if(emoji){dialog.close();react(messages.get(message.id),emoji).catch(reportError);return;}
        if(!action)return;
        if(action.dataset.chatAction==='reaction'){
          const picker=dialog.querySelector('.chat-reaction-picker');picker.hidden=false;picker.querySelector('button').focus();return;
        }
        if(['reply','edit'].includes(action.dataset.chatAction))dialog.dataset.followup='true';
        dialog.close();
        // Keep iOS keyboard activation within this tap.
        messageAction(action.dataset.chatAction,messages.get(message.id)).catch(reportError);
      });
    }

    function openInfo(opener){
      const names={members:'Участники',photos:'Фото',files:'Файлы',links:'Ссылки'};
      const panel=openPreview('Сведения о группе',`<p>Сапёры и администрация</p><div class="chat-info-tabs">${Object.entries(names).map(([v,label])=>`<button type="button" class="secondary" data-info="${v}" aria-pressed="${v==='members'}">${label}</button>`).join('')}</div><div class="chat-info-results"></div><button type="button" class="secondary" data-info-next hidden>Загрузить ещё</button>`,'chat-info',opener);
      panel.querySelector('.icon-close').setAttribute('aria-label','Назад к чату');
      const list=panel.querySelector('.chat-info-results'),more=panel.querySelector('[data-info-next]');
      let section='members',offset=0,request=0;
      async function loadInfo(next=false){
        const serial=++request;
        if(!next){offset=0;list.textContent='Загружаем…';}more.hidden=true;
        try{
          const result=await call('getCuratorChatDetails',{kind:section,offset});
          if(!panel.open||serial!==request)return;
          if(!next)list.replaceChildren();
          const html=result.rows.map(row=>{
            if(section==='members')return `<p><strong>${e(row.name)}</strong> · ${row.role==='admin'?'Администрация':'Сапёр'}</p>`;
            if(section==='photos')return `<button type="button" data-info-photo="${photoPath(row.id)}" aria-label="Открыть фото"><img src="${photoPath(row.id)}" alt="" loading="lazy"></button>`;
            if(section==='files')return fileLink(row);
            return '<p>'+NewsLinks.render(row.url)+'</p>';
          }).join('');
          list.insertAdjacentHTML('beforeend',html||'<p>Здесь пока пусто.</p>');
          offset+=result.rows.length;more.hidden=!result.hasMore;more.textContent='Загрузить ещё';
        }catch(error){if(panel.open&&serial===request){if(!next)list.textContent=error.message;more.hidden=false;more.textContent='Повторить';}}
      }
      panel.onclick=event=>{
        const tab=event.target.closest('[data-info]'),image=event.target.closest('[data-info-photo]');
        if(tab){
          section=tab.dataset.info;
          for(const node of panel.querySelectorAll('[data-info]'))node.setAttribute('aria-pressed',String(node===tab));
          void loadInfo();
        }
        if(image){
          const images=[...panel.querySelectorAll('[data-info-photo]')];
          openPhoto(images.map(node=>node.dataset.infoPhoto),images.indexOf(image),opener);
        }
      };
      more.onclick=()=>loadInfo(offset>0);
      void loadInfo();
    }

    const search=q('#chatSearch'),searchInput=q('#chatQuery'),searchStatus=q('[data-chat-search-status]'),searchResults=q('[data-chat-search-results]');
    const searchForm=q('[data-chat-search-form]');
    searchForm.insertAdjacentHTML('beforeend',`<details class="chat-search-filters"><summary>Фильтры</summary><div>
      <label>Автор<select data-search-author><option value="">Все участники</option></select></label>
      <label>Дата<input type="date" data-search-day></label>
      <label>Вложение<select data-search-attachment><option value="">Любое</option><option value="photos">Фото</option><option value="files">Документ</option></select></label>
    </div><button type="submit" class="secondary">Применить фильтры</button></details>`);
    const authorFilter=q('[data-search-author]');
    let membersLoaded=false;
    let searchRequest=0,searchPage=null;
    async function loadAuthors(){
      if(membersLoaded)return;
      membersLoaded=true;
      try{
        let offset=0,result;
        do{
          result=await call('getCuratorChatDetails',{kind:'members',offset});
          if(!valid())return;
          for(const member of result.rows)authorFilter.add(new Option(member.name,member.id));
          offset+=result.rows.length;
        }while(result.hasMore&&result.rows.length);
      }catch{if(valid()){authorFilter.replaceChildren(new Option('Все участники',''));membersLoaded=false;}}
    }
    function toggleSearch(open){
      if(!open)searchRequest++;
      search.hidden=!open;q('[data-chat-search-toggle]').setAttribute('aria-expanded',String(open));
      (open?searchInput:q('[data-chat-search-toggle]')).focus({preventScroll:true});
      if(open)void loadAuthors();
      scrollControls();
    }
    function paintSearch(hideList=false){
      const {rows,index,total,offset}=searchPage;
      searchResults.hidden=!rows.length;
      searchResults.innerHTML=`<div class="chat-search-nav">${total>1?'<button type="button" data-search-step="-1" aria-label="Предыдущее совпадение">‹</button>':''}
        <span aria-live="polite">${index+1} из ${total}</span>${total>1?'<button type="button" data-search-step="1" aria-label="Следующее совпадение">›</button>':''}
        <button type="button" data-search-show>Результаты</button></div><div class="chat-search-list" ${hideList?'hidden':''}>${rows.map((entry,i)=>`<button type="button" data-search-result="${offset+i}" aria-current="${offset+i===index}"><strong>${e(entry.author_name)}</strong><time>${e(day.format(new Date(entry.created_at)))}</time><span>${e(entry.preview)}</span></button>`).join('')}</div>`;
    }
    async function find(filters,index=0,jump=false){
      const request=++searchRequest,offset=Math.floor(index/30)*30;
      searchStatus.textContent='Ищем…';
      try{
        const result=await call('searchCuratorChat',{...filters,offset});
        if(!valid()||request!==searchRequest)return;
        searchPage={...result,filters,index,offset};
        searchStatus.textContent=result.total?'':'Ничего не найдено.';
        paintSearch(jump);
        if(jump&&result.rows[index-offset])await openQuote(result.rows[index-offset].id);
      }catch(error){if(valid()&&request===searchRequest){searchStatus.textContent=error.message||'Не удалось выполнить поиск.';searchResults.hidden=true;}}
    }
    async function selectMatch(index){
      const data=searchPage;
      if(!data?.total)return;
      index=(index+data.total)%data.total;
      const match=data.rows[index-data.offset];
      if(!match){await find(data.filters,index,true);return;}
      data.index=index;paintSearch(true);
      await openQuote(match.id);
    }
    searchForm.onsubmit=event=>{
      event.preventDefault();const query=searchInput.value.trim();
      if(query)void find({query,author:authorFilter.value||null,day:q('[data-search-day]').value||null,attachment:q('[data-search-attachment]').value||null});
    };
    search.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();toggleSearch(false);}};

    const docInput=q('[data-chat-document]');
    async function addFiles(selected){
      if(!selected.length||sending||preparing||editing)return;
      const images=selected.filter(file=>/^image\/(jpeg|png|webp)$/.test(file.type));
      const docs=selected.filter(file=>!images.includes(file));
      if(photos.length+images.length>maxPhotos||docs.length>1||docs.length&&documentFile){feedback('Можно прикрепить до четырёх фото и один документ.');return;}
      const file=docs[0];
      if(file&&(!/\.(pdf|txt)$/i.test(file.name)||file.size<1||file.size>maxDocument||file.name.length>180)){
        feedback('Допустим PDF или TXT до 128 КиБ.');return;
      }
      preparing=true;feedback('Подготавливаем вложения…','sending');compose();
      try {
        const prepared=[];
        for(const image of images)prepared.push({...await PhotoTools.prepare(image),name:image.name});
        let document=null;
        if(file){
          const base64=await new Promise((resolve,reject)=>{
            const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);
            reader.onerror=()=>reject(Error('Не удалось прочитать файл.'));reader.readAsDataURL(file);
          });
          document={name:file.name,size:file.size,mime:/\.pdf$/i.test(file.name)?'application/pdf':'text/plain',data:base64};
        }
        if(valid()){photos.push(...prepared);if(document)documentFile=document;feedback();}
      }catch(error){if(valid())feedback(error.message);}
      finally{preparing=false;if(valid())composerPreview();}
    }
    fileInput.onchange=docInput.onchange=event=>{const files=[...event.target.files];event.target.value='';void addFiles(files);};
    text.onpaste=event=>{const files=[...event.clipboardData.files].filter(file=>file.type.startsWith('image/'));if(files.length){event.preventDefault();void addFiles(files);}};
    form.ondragover=event=>{if(event.dataTransfer.types.includes('Files'))event.preventDefault();};
    form.ondrop=event=>{if(event.dataTransfer.files.length){event.preventDefault();void addFiles([...event.dataTransfer.files]);}};

    const messageAt=target=>messages.get(target.closest('[data-message-id]')?.dataset.messageId);
    feed.oncontextmenu=event=>{
      const message=messageAt(event.target);
      if(!message||message.deleted_at||event.target.closest('a'))return;
      event.preventDefault();openActions(message,element(message.id)?.querySelector('[data-chat-open-actions]'));
    };
    let gesture=null,suppressMessageClick=0;
    function clearGesture(){
      if(!gesture)return;
      clearTimeout(gesture.timer);gesture.row.classList.remove('chat-swiping');gesture.row.style.removeProperty('--chat-swipe');delete gesture.row.dataset.swipe;gesture=null;
    }
    feed.onpointerdown=event=>{
      if(event.pointerType!=='touch'||event.target.closest('a,button'))return;
      clearGesture();
      const message=messageAt(event.target);if(!message||message.deleted_at)return;
      const row=element(message.id);
      gesture={message,row,id:event.pointerId,x:event.clientX,y:event.clientY,timer:setTimeout(()=>{
        suppressMessageClick=Date.now()+650;openActions(message,row.querySelector('[data-chat-open-actions]'));clearGesture();
      },520)};
    };
    feed.onpointermove=event=>{
      if(!gesture||gesture.id!==event.pointerId)return;
      const x=event.clientX-gesture.x,y=event.clientY-gesture.y;
      if(Math.abs(y)>14&&Math.abs(y)>Math.abs(x)){clearGesture();return;}
      if(Math.abs(x)>8){
        clearTimeout(gesture.timer);gesture.row.classList.add('chat-swiping');gesture.row.dataset.swipe=x<0?'left':'right';
        gesture.row.style.setProperty('--chat-swipe',Math.max(-55,Math.min(55,x))+'px');
      }
    };
    feed.onpointercancel=clearGesture;
    feed.onpointerup=event=>{
      if(!gesture||gesture.id!==event.pointerId)return;
      const {x,y,message}=gesture;clearGesture();
      if(Math.abs(event.clientX-x)>45&&Math.abs(event.clientX-x)>Math.abs(event.clientY-y)){
        suppressMessageClick=Date.now()+550;void messageAction('reply',message).catch(reportError);
      }
    };

    root.onclick=async event=>{
      if(Date.now()<suppressMessageClick&&event.target.closest('[data-message-id]')){event.preventDefault();return;}
      const target=event.target.closest('button,a');
      if(!target)return;
      try {
        if(target.matches('[data-chat-attach]')){
          const picker=openPreview('Прикрепить файл','<div class="chat-dialog-actions"><button type="button" data-pick="photo">Фото</button><button type="button" data-pick="document">Документ</button><p>До четырёх фото JPEG, PNG или WebP до 20 МиБ каждое. Один PDF или TXT до 128 КиБ.</p></div>','chat-action-dialog',attach);
          picker.onclick=pick=>{const option=pick.target.closest('[data-pick]');if(!option)return;picker.close();(option.dataset.pick==='photo'?fileInput:docInput).click();};
        }else if(target.matches('[data-chat-info]'))openInfo(target);
        else if(target.matches('[data-chat-settings]')){
          const dialog=openPreview('Уведомления','<div data-settings></div>','chat-action-dialog',q('.chat-heading [data-action-menu-toggle]'));
          if(typeof PushSettings!=='undefined'){
            const settings=dialog.querySelector('[data-settings]');
            void PushSettings.render(settings,person.role);settings.querySelector('details')?.setAttribute('open','');
          }
        }else if(target.matches('[data-chat-search-toggle]'))toggleSearch(search.hidden);
        else if(target.matches('[data-chat-search-close]'))toggleSearch(false);
        else if(target.matches('[data-search-step]'))await selectMatch(searchPage.index+Number(target.dataset.searchStep));
        else if(target.matches('[data-search-result]'))await selectMatch(Number(target.dataset.searchResult));
        else if(target.matches('[data-search-show]')){const list=q('.chat-search-list');list.hidden=!list.hidden;}
        else if(target.matches('[data-chat-unpin]')){await call('setCuratorChatPin',{messageId:null});await load();}
        else if(target.matches('[data-chat-cancel]')){cancelMode();text.focus();}
        else if(target.matches('[data-chat-remove]')&&!sending){photos.splice(Number(target.dataset.chatRemove),1);composerPreview();}
        else if(target.matches('[data-chat-remove-document]')&&!sending){documentFile=null;composerPreview();}
        else if(target.matches('[data-chat-open-actions]'))openActions(messageAt(target),target);
        else if(target.matches('[data-chat-react]'))await react(messageAt(target),target.dataset.chatReact);
        else if(target.matches('[data-chat-quote]'))await openQuote(target.dataset.chatQuote);
        else if(target.matches('[data-chat-photo]')&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){
          event.preventDefault();
          const links=[...target.closest('.chat-images').querySelectorAll('[data-chat-photo]')];
          openPhoto(links.map(link=>link.href),links.indexOf(target),target);
        }
      }catch(error){await reportError(error);}
    };

    text.value=getDraft(person.uid);compose();size();
    text.oninput=()=>{if(!editing){draftVersion++;saveDraft(person.uid,text.value);}compose();};
    text.onkeydown=event=>{
      if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229&&matchMedia('(hover:hover) and (pointer:fine)').matches){
        event.preventDefault();if(!send.disabled)form.requestSubmit();
      }
    };
    root.querySelector('[data-chat-back]').onclick=()=>Portal.navigate('home');
    function restoreLatest(){
      timeline++;initialized=false;newest=null;revision=null;replaceOnLoad=true;
      olderButton.hidden=true;backtrack.length=0;scrollControls();void load(false,true);
    }
    olderButton.onclick=()=>load(true);latest.onclick=()=>windowed?restoreLatest():bottom();
    q('[data-chat-return]').onclick=()=>{const point=backtrack.pop();scrollControls();if(point)void openQuote(point.id,point).catch(reportError);};
    feed.onscroll=()=>{scrollControls();read();if(initialized&&feed.scrollTop<65&&!olderButton.hidden&&!olderFailed)void load(true);};
    retry.onclick=()=>{if(failed==='load'){retry.hidden=true;void load();}else void submit(failed==='send');};
    form.onsubmit=event=>{event.preventDefault();if(!send.disabled)void submit();};
    async function submit(same=false){
      if(sending||preparing||navigator.onLine===false)return;
      const wasEditing=Boolean(editing);
      const start=draftVersion;
      let entry=null;
      if(!wasEditing){
        const payload={body:text.value,replyTo:reply?.id??null,photos:photos.map(photo=>photo.data),document:documentFile};
        const key=JSON.stringify(payload);
        if(!same&&pending?.key!==key)pending={key,id:crypto.randomUUID(),payload,photos:[...photos],reply,documentFile,write:draftWrites.get(person.uid)};
        entry=pending;if(!entry)return;
      }
      sending=true;retry.hidden=true;compose();feedback(editing?'Сохраняется':'Отправляется','sending');
      try {
        if(editing){
          const saved=await callFunction('editCuratorMessage',{messageId:editing.id,revision:editing.revision??'0',body:text.value});
          if(!valid())return;
          cancelMode();applyChange(saved);
        }else{
          await callFunction('sendCuratorMessage',{...entry.payload,clientId:entry.id});
          if(!valid()){if(getDraft(person.uid)===entry.payload.body&&draftWrites.get(person.uid)===entry.write)saveDraft(person.uid,'');return;}
          if(draftVersion===start&&text.value===entry.payload.body){text.value='';saveDraft(person.uid,'');}
          if(reply===entry.reply)reply=null;
          if(documentFile===entry.documentFile)documentFile=null;
          for(const photo of entry.photos){const index=photos.indexOf(photo);if(index>=0)photos.splice(index,1);}
          pending=null;composerPreview();
        }
        feedback(wasEditing?'Изменения сохранены':'Отправлено','sent');
        await load(false,!wasEditing&&!windowed&&atEnd());
      }catch(error){
        if(!valid())return;
        if(error.code==='permission-denied'){loseAccess();return;}
        if(error.code==='conflict')void load();
        const missingReply=!wasEditing&&error.code==='not-found'&&reply?.id===entry.payload.replyTo;
        if(missingReply){reply=null;composerPreview();}
        feedback((wasEditing?'Не удалось сохранить. ':'Не отправлено. ')+(error.message||'Проверьте соединение.'),'failed');
        failed=wasEditing?'edit':'send';retry.hidden=missingReply;
      }finally{sending=false;if(valid())compose();}
    }

    const live=event=>{if(valid()&&event.detail.topics.some(topic=>['chat','chat-unread','resync'].includes(topic)))load();};
    const network=()=>{if(!valid())return;compose();if(navigator.onLine===false)status.textContent='Нет соединения. Текст остаётся в поле — отправьте его после подключения.';else load();};
    const visible=()=>{if(!document.hidden&&valid()){size();load();read();}};
    document.addEventListener('lms-live-update',live);document.addEventListener('visibilitychange',visible);
    window.addEventListener('online',network);window.addEventListener('offline',network);window.addEventListener('resize',size);
    window.visualViewport?.addEventListener('resize',size);window.visualViewport?.addEventListener('scroll',size);
    cleanup=()=>{
      preview?.close();root.onclick=null;clearGesture();
      document.removeEventListener('lms-live-update',live);document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('online',network);window.removeEventListener('offline',network);window.removeEventListener('resize',size);
      window.visualViewport?.removeEventListener('resize',size);window.visualViewport?.removeEventListener('scroll',size);
      root.classList.remove('curator-chat');
      root.removeAttribute('aria-label');if(ariaLive!==null)root.setAttribute('aria-live',ariaLive);
    };
    await load();
    const poll=async()=>{if(!valid())return;if(!document.hidden&&(typeof Realtime==='undefined'||!Realtime.connected))await load();timer=setTimeout(poll,15000);};
    timer=setTimeout(poll,15000);
  }

  window.addEventListener('pagehide',event=>{if(!event.persisted){clear();drafts.clear();draftWrites.clear();}});
  return {render,clear,isVisible:()=>!!active?.isConnected&&!!active.querySelector('[data-chat-messages]')&&!document.hidden};
})();
