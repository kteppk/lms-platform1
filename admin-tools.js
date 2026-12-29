const AdministrationTools=(()=>{
 const e=v=>escapeHtml(v??'');let onlineRoot=null,busy=false,again=false;
 async function online(root=onlineRoot){
  if(!root?.isConnected||document.hidden)return;onlineRoot=root;
  if(!root.querySelector('[data-online-current]')){root.innerHTML='<div data-online-current></div><section class="online-history" data-online-history></section>';if(typeof OnlineHistory!=='undefined')OnlineHistory.render(root.querySelector('[data-online-history]'));}
  const current=root.querySelector('[data-online-current]');if(busy){again=true;return;}busy=true;
  try{const data=await callFunction('getOnlineStats',{},undefined,{fresh:true});if(!root.isConnected)return;
   const labels={student:'Студенты',teacher:'Преподаватели',curator:'Сапёры',admin:'Администрация'};
   current.innerHTML=`<div class="page-heading"><h3>Онлайн сейчас</h3><span class="online-live">${data.available?'В реальном времени':'Восстанавливаем соединение'}</span></div><div class="online-stat-grid"><div class="online-total"><strong>${e(data.accounts)}</strong><span>аккаунтов онлайн</span></div>${Object.entries(labels).map(([role,label])=>`<div><strong>${e(data.roles[role])}</strong><span>${label}</span></div>`).join('')}<div><strong>${e(data.guestConnections)}</strong><span>гостевых подключений</span></div></div><p class="hint">Сайт открыт на видимом экране. Один аккаунт считается один раз, даже в нескольких вкладках. Гости считаются по подключениям. При обрыве интернета данные обновляются после обнаружения разрыва.</p>`;
  }catch{if(root.isConnected)current.innerHTML='<h3>Онлайн сейчас</h3><p role="status">Не удалось обновить статистику. Повторим при восстановлении связи.</p>';}
  finally{busy=false;if(again){again=false;queueMicrotask(()=>online());}}
 }
 const rosterStates={linked:'Привязан к реестру',exact:'Данные совпали, привязки пока нет',review:'Нужна ручная сверка','not-found':'Совпадений пока не найдено'};
 const nameEvidence={exact:'ФИО совпадает',partial:'Совпадает часть ФИО',typo:'Возможна опечатка в ФИО',different:'ФИО различается'};

 function rosterCandidate(person,candidate){
  const {name,birth,group}=candidate.evidence;
  const evidence=[nameEvidence[name],{same:'дата совпадает',different:'дата различается',missing:'дата в профиле отсутствует'}[birth],
   {same:'группа совпадает',different:'группа различается',missing:'группа в профиле отсутствует'}[group]];
  if(candidate.occupied)evidence.push('Карточка уже привязана к другому аккаунту');
  const action=person.state!=='linked'&&!candidate.occupied
   ?`<button type="button" class="secondary" data-roster-confirm="${e(candidate.id)}" data-roster-name="${e(candidate.name)}" data-roster-group="${e(candidate.group)}">Подтвердить совпадение</button>`:'';
  return `<li><strong>${e(candidate.name)}</strong> · ${e(candidate.group)}<br><span class="hint">${e(evidence.join(' · '))}</span>${action?`<div class="actions">${action}</div>`:''}</li>`;
 }

 function rosterCard(person){
  const candidates=person.candidates.map(candidate=>rosterCandidate(person,candidate)).join('');
  const lookup=person.state==='linked'?'':`<form class="platform-filters" data-roster-find>
   <label>ФИО или группа из реестра<input type="search" name="rosterSearch" minlength="2" maxlength="120" required></label>
   <button type="submit" class="secondary">Найти в реестре</button></form>
   <p role="status" data-roster-find-message></p><ul data-roster-found></ul>`;
  const label=candidates?`Варианты из реестра (${person.candidates.length})`:'Поиск записи в реестре';
  const details=`<details><summary>${label}</summary>${candidates?`<ul>${candidates}</ul>`:''}${lookup}</details>`;
  const role=person.role==='curator'?'Сапёр':'Студент';
  return `<article class="item" data-roster-account="${e(person.id)}"><strong>${e(person.name)}</strong><p class="meta">${e(person.email)} · ${role} · ${e(person.group||'Группа не указана')}</p>
   <p>${person.hasBirthDate?'Дата рождения указана':'Дата рождения не заполнена'} · ${e(rosterStates[person.state])}</p>${details}</article>`;
 }

 function showRoster(){
  const dialog=document.createElement('dialog');
  dialog.className='notification-dialog';
  dialog.setAttribute('aria-labelledby','rosterReviewTitle');
  dialog.innerHTML=`<div class="dialog-heading"><h2 id="rosterReviewTitle">Даты рождения и сверка</h2>${ActionMenu.icon('close','Закрыть список','data-roster-close','ui-icon-button icon-close')}</div>
   <div class="actions"><button type="button" class="secondary" data-prepared-cards>Учебные карточки</button></div>
   <form class="platform-filters" role="search">
    <label>Поиск по ФИО, email или группе<input type="search" name="search" maxlength="120"></label>
    <label><span id="rosterDateFilterLabel">Дата рождения</span><select name="filter" aria-labelledby="rosterDateFilterLabel"><option value="with-date">Указана</option><option value="without-date">Не указана</option><option value="all">Все студенты и сапёры</option></select></label>
    <button type="submit" class="secondary">Найти</button>
   </form><p role="status" data-roster-message></p><div data-roster-results></div>
   <div class="actions hidden" data-roster-pages><button type="button" class="secondary" data-roster-prev>Назад</button><button type="button" class="secondary" data-roster-next>Далее</button></div>`;
  const form=dialog.querySelector('form'), message=dialog.querySelector('[data-roster-message]');
  const results=dialog.querySelector('[data-roster-results]'), controls=dialog.querySelector('[data-roster-pages]');
  const previous=dialog.querySelector('[data-roster-prev]'), next=dialog.querySelector('[data-roster-next]');
  let offset=0, sequence=0, saving=false;
  let people=new Map();
  async function load(notice=''){
   const current=++sequence;
   previous.disabled=next.disabled=true;
   results.replaceChildren();
   message.textContent='Сверяем данные…';
   try{
    const filters=new FormData(form);
    const {rows,total,hasMore}=await callFunction('listStudentRosterReview',{
     search:filters.get('search'),filter:filters.get('filter'),offset,
    },undefined,{fresh:true});
    if(!dialog.open||current!==sequence)return;
    const count=rows.length?`Аккаунты ${offset+1}–${offset+rows.length} из ${total}.`:'По этим условиям аккаунты не найдены.';
    message.textContent=notice?`${notice} ${count}`:count;
    people=new Map(rows.map(person=>[person.id,person]));
    results.innerHTML=rows.map(rosterCard).join('');
    controls.classList.toggle('hidden',offset===0&&!hasMore);
    previous.disabled=offset===0;next.disabled=!hasMore;
   }catch{
    if(dialog.open&&current===sequence){controls.classList.add('hidden');message.textContent='Не удалось загрузить список. Нажмите «Найти», чтобы повторить.';}
   }
  }
  const firstPage=()=>{offset=0;load();};
  form.onsubmit=event=>{event.preventDefault();firstPage();};
  form.elements.filter.onchange=firstPage;
  previous.onclick=()=>{offset=Math.max(0,offset-30);load();};
  next.onclick=()=>{offset+=30;load();};
  results.addEventListener('submit',async event=>{
   const lookup=event.target.closest('[data-roster-find]');
   if(!lookup)return;
   event.preventDefault();
   const article=lookup.closest('[data-roster-account]');
   const person=people.get(article.dataset.rosterAccount);
   const button=lookup.querySelector('[type=submit]');
   if(!person||button.disabled)return;
   const status=article.querySelector('[data-roster-find-message]'), found=article.querySelector('[data-roster-found]');
   button.disabled=true;
   found.replaceChildren();
   status.textContent='Ищем в реестре…';
   try{
    const {rows,hasMore}=await callFunction('searchStudentRosterMatches',{accountId:person.id,search:lookup.elements.rosterSearch.value.trim()},undefined,{fresh:true});
    if(!lookup.isConnected||!dialog.open)return;
    found.innerHTML=rows.map(candidate=>rosterCandidate(person,candidate)).join('');
    status.textContent=hasMore?'Уточните поиск, чтобы увидеть все подходящие записи.':rows.length?'':'Записи не найдены.';
   }catch(error){status.textContent=error.message||'Не удалось выполнить поиск.';}
   finally{button.disabled=false;}
  });
  results.addEventListener('click',async event=>{
   const button=event.target.closest('[data-roster-confirm]');
   if(!button||saving)return;
   const person=people.get(button.closest('[data-roster-account]').dataset.rosterAccount);
   if(!person||!confirm(`Привязать аккаунт ${person.name} (${person.email}) к записи ${button.dataset.rosterName}, группа ${button.dataset.rosterGroup}? Подтвердите, что данные относятся к одному человеку.`))return;
   saving=true;
   button.disabled=true;
   try{
    await callFunction('confirmStudentRosterMatch',{accountId:person.id,rosterId:button.dataset.rosterConfirm});
    if(dialog.open)await load('Совпадение подтверждено.');
   }catch(error){
    if(dialog.open)await load(error.message||'Не удалось подтвердить совпадение.');
   }finally{saving=false;button.disabled=false;}
  });
  dialog.querySelector('[data-roster-close]').onclick=()=>dialog.close();
  dialog.querySelector('[data-prepared-cards]').onclick=()=>{dialog.close();showStudentCards();};
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);
  dialog.showModal();
  load();
 }

 function showStudentCards(){
  const statuses={unclaimed:'Ожидает активации',review:'Требуется ручная сверка',pending:'Ожидает подтверждения даты рождения',
   confirmed:'Дата рождения подтверждена',active:'Аккаунт активирован',held:'Аккаунт заморожен',failed:'Заморожен после трёх ошибок'};
  const dialog=document.createElement('dialog');
  dialog.className='notification-dialog';dialog.setAttribute('aria-labelledby','studentCardsTitle');
  dialog.innerHTML=`<div class="dialog-heading"><h2 id="studentCardsTitle">Учебные карточки</h2>${ActionMenu.icon('close','Закрыть карточки','data-cards-close','ui-icon-button icon-close')}</div>
   <form class="platform-filters" role="search"><label>ФИО или группа<input name="search" type="search" maxlength="120"></label>
   <button type="submit" class="secondary">Найти</button></form><p data-cards-status role="status"></p><div data-cards-list></div>
   <div class="actions"><button type="button" class="secondary" data-cards-prev>Назад</button><button type="button" class="secondary" data-cards-next>Далее</button></div>`;
  const form=dialog.querySelector('form'), status=dialog.querySelector('[data-cards-status]'), list=dialog.querySelector('[data-cards-list]');
  const prev=dialog.querySelector('[data-cards-prev]'), next=dialog.querySelector('[data-cards-next]');
  let page=0,revision=0;
  async function load(notice=''){
   const current=++revision,offset=page*30;
   prev.disabled=next.disabled=true;list.replaceChildren();status.textContent='Загружаем учебные карточки…';
   try{
    const result=await callFunction('listPreparedStudentCards',{search:form.elements.search.value.trim(),offset},undefined,{fresh:true});
    if(!dialog.open||revision!==current)return;
    status.textContent=notice||(result.rows.length?`Показано ${offset+1}–${offset+result.rows.length} из ${result.total}.`:'Карточки не найдены.');
    list.innerHTML=result.rows.map(card=>`<article class="item"><strong>${e(card.name)}</strong><p class="meta">${e([card.group,card.course,card.specialty].filter(Boolean).join(' · '))}</p>
     <p>${e(statuses[card.state])}</p>${card.state==='failed'?`<button type="button" class="secondary" data-restart-birth="${e(card.accountId)}">Снять блокировку и повторить сверку</button>`:''}</article>`).join('');
    prev.disabled=page===0;next.disabled=!result.hasMore;
   }catch(error){if(dialog.open&&revision===current)status.textContent=error.message;}
  }
  form.onsubmit=event=>{event.preventDefault();page=0;load();};
  prev.onclick=()=>{page--;load();};next.onclick=()=>{page++;load();};
  list.onclick=async event=>{
   const button=event.target.closest('[data-restart-birth]');
   if(!button||button.disabled||!confirm('Повторно открыть сверку даты рождения после ручной проверки?'))return;
   button.disabled=true;
   try{await callFunction('restartStudentBirthReview',{accountId:button.dataset.restartBirth});await load('Блокировка снята. Студенту нужно войти и подтвердить дату ещё раз.');}
   catch(error){status.textContent=error.message;button.disabled=false;}
  };
  dialog.querySelector('[data-cards-close]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);dialog.showModal();load();
 }

 function rosterButton(){
  const button=document.createElement('button');
  button.type='button';
  button.className='secondary';
  button.setAttribute('aria-haspopup','dialog');
  button.textContent='Даты рождения';
  button.onclick=showRoster;
  return button;
 }
 document.addEventListener('lms-live-update',event=>{if(event.detail.topics.some(t=>['presence','resync'].includes(t)))online();});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)online();});
 setInterval(()=>{if(typeof Realtime==='undefined'||!Realtime.connected)online();},15000);
 return {online,rosterButton};
})();
