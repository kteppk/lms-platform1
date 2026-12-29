const Schedule = (() => {
  const days=['Понедельник','Вторник','Среда','Четверг','Пятница','Суббота','Воскресенье'];
  const phone=matchMedia('(max-width: 760px)');
  const localDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Krasnoyarsk',year:'numeric',month:'2-digit',day:'2-digit'});
  const localTime=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Krasnoyarsk',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const e=value=>escapeHtml(value??'');
  let generation=0,current=null,pendingGroup=null,pendingDay=null,foreground=null;
  const key=actor=>'lms-schedule-group:'+actor.uid;
  function readGroup(actor){try{return AppConnection.draftStorage()?.getItem(key(actor))||'';}catch{return '';}}
  function remember(actor,id){try{AppConnection.draftStorage()?.setItem(key(actor),id);}catch{ /* Selection still works without storage. */ }}
  function week(today){
    const date=new Date(today+'T12:00:00Z');date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
    return Array.from({length:7},(_,i)=>new Date(date.getTime()+i*86400000).toISOString().slice(0,10));
  }
  const dateLabel=date=>new Date(date+'T12:00:00Z').toLocaleDateString('ru-RU',{day:'numeric',month:'long',timeZone:'UTC'});
  async function nextLesson(root){
    root.textContent='Загрузка расписания…';
    try{
      const education=await callFunction('getMyEducation');
      if(!root.isConnected)return;
      const profile=education.profile;
      const matches=education.groups.filter(group=>group.name===profile?.groupName);
      const groupId=profile?.groupId||(matches.length===1?matches[0].id:'');
      if(!groupId){root.textContent=profile?.groupName?'В расписании нет вашей группы.':'Группа не указана в профиле.';return;}
      root.dataset.groupId=groupId;
      const now=new Date(),today=localDate.format(now),dates=week(today);
      const weekly=await callFunction('getWeeklySchedule',{groupId},undefined,{fresh:true});
      if(!root.isConnected)return;
      if(weekly.group.id!==groupId||weekly._offline?.stale)throw Error('Расписание не обновилось');
      const dated=await callFunction('listSchedule',{from:today,to:dates[6],group:weekly.group.name},undefined,{fresh:true});
      if(!root.isConnected)return;
      if(dated._offline?.stale)throw Error('Расписание не обновилось');
      const upcoming=weekly.cells.filter(cell=>cell.status==='lesson').map(cell=>({...cell,date:dates[cell.weekday-1]}))
        .concat(dated.rows.map(row=>({...row,date:row.lesson_date})))
        .filter(lesson=>lesson.date>=today&&lesson.date<=dates[6]);
      const stamp=lesson=>lesson.date+'T'+lesson.starts_at;
      const currentTime=today+'T'+localTime.format(now);
      const next=upcoming.filter(lesson=>lesson.starts_at&&stamp(lesson)>currentTime)
        .sort((a,b)=>stamp(a).localeCompare(stamp(b)))[0];
      if(!next){
        root.textContent=upcoming.some(lesson=>!lesson.starts_at)?'Для ближайших занятий время пока не указано.':'На этой неделе предстоящих занятий нет.';
        return;
      }
      const time=ScheduleExport.timeLabel(next.starts_at,next.ends_at)||next.starts_at.slice(0,5);
      root.innerHTML=`<p><strong>${e(next.title)}</strong></p><p class="meta">${e(days[dates.indexOf(next.date)])}, ${dateLabel(next.date)} · ${e(time)} · ${next.room?'каб. '+e(next.room):'кабинет не указан'}</p>`;
    }catch{
      if(root.isConnected)root.textContent='Не удалось загрузить расписание. Откройте раздел «Расписание», чтобы повторить.';
    }
  }
  const input=(id,label,value='',extra='')=>`<label for="${id}">${label}<input id="${id}" value="${e(value)}" ${extra}></label>`;
  const button=(text,action,extra='',cls='secondary')=>`<button type="button" class="${cls}" data-schedule="${action}" ${extra}>${text}</button>`;
  const canManage=actor=>actor.role==='admin'||actor.role==='curator';
  const canEdit=ctx=>!ctx.readOnly&&(ctx.actor.role==='admin'||(ctx.actor.role==='curator'&&ctx.canEdit===true));
  const teacherCabinet=()=>document.body.classList.contains('teacher-cabinet');
  const reportAudience=()=>teacherCabinet()?'администрация и команда поддержки':'администраторы и сапёры';
  const archiveSource=row=>/^\s*По архивному расписанию(?:\s+от\s+(\d{2}\.\d{2}\.\d{4}))?(?=[.\s]|$)/iu.exec(row.note??'');
  function scheduleAvailability(cells,dated,today,weekday){
    const weeklyLessons=cells.filter(cell=>cell.status==='lesson');
    const lessons=[...weeklyLessons,...dated];
    const archive=lessons.map(archiveSource).filter(Boolean);
    const currentWeekly=weeklyLessons.filter(cell=>!archiveSource(cell));
    const currentDated=dated.filter(row=>!archiveSource(row));
    const archiveOnly=archive.length>0&&archive.length===lessons.length;
    const dates=[...new Set(archive.map(match=>match[1]).filter(Boolean))].sort();
    const hasToday=currentWeekly.some(cell=>cell.weekday===weekday)||
      (currentWeekly.length>0&&cells.some(cell=>cell.weekday===weekday&&cell.status==='free'&&!archiveSource(cell)));
    const todayTarget=hasToday?'day':currentDated.some(row=>row.lesson_date===today)?'dated':null;
    const reminderReason=archiveOnly?'Для архивного расписания напоминания недоступны.':
      currentWeekly.some(cell=>cell.starts_at)?'':
      currentWeekly.length?'В актуальном расписании не указано время начала пар.':'Нет актуальных занятий в еженедельном расписании для напоминаний.';
    return {archiveOnly,hasArchive:archive.length>0,dates,todayTarget,reminderReason};
  }
  function archiveBanner(availability){
    if(!availability?.hasArchive)return '';
    const {archiveOnly,dates}=availability;
    return `<aside class="schedule-archive-note"><strong>${archiveOnly?'Архивное расписание':'В расписании есть архивные записи'}</strong>
      <p>${archiveOnly?'Здесь показаны занятия из архива.':'Архивные занятия отмечены в таблице.'}${dates.length?` Источник${dates.length>1?'и':''} от ${e(dates.join(', '))}.`:''}</p></aside>`;
  }
  function content(cell,admin){
    if(!cell)return admin?'<span class="schedule-unfilled">Не заполнено<small>Нажмите, чтобы заполнить</small></span><span class="schedule-room">—</span>':'<span class="schedule-free">Нету пары</span><span class="schedule-room">—</span>';
    if(cell.status==='free')return `<span class="schedule-free">${admin?'Нет пары':'Нету пары'}</span><span class="schedule-room">—</span>`;
    return `<span class="schedule-lesson"><strong>${e(cell.title)}</strong>${cell.teacher_label?`<span class="schedule-teacher">${e(cell.teacher_label)}</span>`:''}${cell.starts_at?`<small>${e(ScheduleExport.timeLabel(cell.starts_at,cell.ends_at))}</small>`:''}${cell.note?`<small>${e(cell.note)}</small>`:''}</span><span class="schedule-room">${e(cell.room||'—')}</span>`;
  }
  function dayTable(day,ctx,sundayVariant=''){
    const {group,cells,dates}=ctx,editable=canEdit(ctx);
    const suffix=sundayVariant==='desktop'?'-desktop':'';
    const today=!ctx.archiveOnly&&dates[day-1]===ctx.today;
    const date=ctx.archiveOnly?'':`<span>${dateLabel(dates[day-1])}${today?' · Сегодня':''}</span>`;
    const header=`<section class="schedule-day-table${sundayVariant==='mobile'?' schedule-mobile-sunday':''}${today?' is-today':''}" id="schedule-day-${day}${suffix}" aria-labelledby="schedule-day-title-${day}${suffix}"><header><h3 id="schedule-day-title-${day}${suffix}">${days[day-1]}</h3>${date}</header>`;
    return header+`<table><caption class="schedule-sr-only">${days[day-1]}, группа ${e(group.name)}</caption><thead><tr><th scope="col">№</th><th scope="col" colspan="2"><span class="schedule-columns"><span>Предмет · преподаватель</span><span>Каб.</span></span></th></tr></thead><tbody>${Array.from({length:group.lessons_per_day},(_,i)=>{
      const number=i+1,cell=cells.find(c=>c.weekday===day&&c.lesson_number===number);
      const label=`${days[day-1]}, ${number} пара: ${cell?(cell.status==='free'?'Нет пары':cell.title):'Не заполнено'}`;
      return `<tr><th scope="row">${number}</th><td colspan="2">${editable?`<button class="schedule-cell" type="button" data-schedule="cell" data-day="${day}" data-number="${number}" aria-label="Изменить: ${e(label)}">${content(cell,true)}</button>`:`<div class="schedule-cell">${content(cell,false)}</div>`}</td></tr>`;
    }).join('')}</tbody></table></section>`;
  }
  function scheduleGallery(ctx){
    const grid=ctx.root.querySelector('.schedule-week-grid'),slides=[...grid.children];
    const controls=ctx.root.querySelector('.schedule-gallery-controls');
    const [prev,next]=controls.querySelectorAll('button'),label=controls.querySelector('output');
    const select=index=>{
      ctx.root.dataset.scheduleDate=ctx.dates[index];
      label.value=ctx.archiveOnly?days[index]:days[index]+' · '+dateLabel(ctx.dates[index]);
      prev.disabled=index===0;next.disabled=index===slides.length-1;
      slides.forEach((slide,i)=>{slide.inert=phone.matches&&i!==index;});
    };
    const align=()=>{
      const index=Math.max(0,ctx.dates.indexOf(ctx.root.dataset.scheduleDate));
      if(phone.matches)grid.scrollLeft=slides[index].offsetLeft;
      select(index);
    };
    const step=direction=>{
      const index=ctx.dates.indexOf(ctx.root.dataset.scheduleDate)+direction;
      if(index>=0&&index<slides.length){
        grid.scrollLeft=slides[index].offsetLeft;
        select(index);
      }
    };
    prev.onclick=()=>step(-1);next.onclick=()=>step(1);
    grid.addEventListener('scroll',()=>{
      if(!phone.matches||!grid.clientWidth||current!==ctx)return;
      const index=Math.min(slides.length-1,Math.max(0,Math.round(grid.scrollLeft/slides[1].offsetLeft)));
      if(ctx.root.dataset.scheduleDate!==ctx.dates[index])select(index);
    },{passive:true});
    ctx.alignGallery=align;align();
  }
  function refreshInBackground(ctx){
    Realtime.update('schedule',ctx.root,()=>{
      if(current!==ctx)return;
      if(foreground?.root===ctx.root){foreground.refresh=true;return;}
      return render(ctx.root,ctx.actor,ctx.groupId,true,true);
    },{scroll:false});
  }
  async function render(root,actor,selected,fresh=false,background=false){
    const token=++generation;
    if(!background)foreground={root,token,refresh:foreground?.root===root&&foreground.refresh};
    try{
      return await draw(root,actor,selected,fresh,background,token);
    }finally{
      if(foreground?.token===token){
        const needsRefresh=foreground.refresh;
        foreground=null;
        if(needsRefresh&&current?.root===root&&root.isConnected)refreshInBackground(current);
      }
    }
  }
  async function draw(root,actor,selected,fresh,background,token){
    const previous=current?.root===root?current:null;
    let requested=pendingGroup??(selected===undefined?readGroup(actor):selected);
    const requestedDay=pendingDay, useEducation=pendingGroup===null&&selected===undefined&&!requested&&['student','curator'].includes(actor.role);
    pendingGroup=null;pendingDay=null;
    root.classList.add('weekly-schedule');
    if(!previous)root.innerHTML='<h2>Расписание</h2><p role="status">Загрузка групп…</p>';
    const [groups,education]=await Promise.all([
      callFunction('listScheduleGroups',{},undefined,{fresh}),
      useEducation?callFunction('getMyEducation').catch(()=>null):null,
    ]);
    if(useEducation)requested=education?.profile?.groupId||'';
    if(!root.isConnected||token!==generation)return;
    if(background&&!Realtime.safe(root)){if(previous)refreshInBackground(previous);return;}
    if(background&&groups._offline?.stale)return;
    const groupId=groups.some(g=>g.id===requested)?requested:'';
    if(typeof Realtime!=='undefined')Realtime.watchGroup(groupId);
    const today=localDate.format(new Date()),dates=week(today);
    if(groupId&&dates[requestedDay-1])root.dataset.scheduleDate=dates[requestedDay-1];
    else if(!dates.includes(root.dataset.scheduleDate))root.dataset.scheduleDate=today;
    const sameGroup=previous?.groupId===groupId;
    const ctx=sameGroup?previous:{root,actor,groupId,dates,cells:[],staff:[],subjects:[]};
    const options='<option value="">Выберите группу</option>'+groups.map(g=>`<option value="${e(g.id)}" ${g.id===groupId?'selected':''}>${e(g.name)}${g.course?' · '+e(g.course)+' курс':''}</option>`).join('');
    const weekLabel=`${dateLabel(dates[0])} — ${dateLabel(dates[6])}`;
    if(sameGroup){
      if(previous.options!==options){const select=root.querySelector('#scheduleGroupSelect');select.innerHTML=options;select.value=groupId;}
      const label=root.querySelector('.schedule-week-label strong');if(label.textContent!==weekLabel)label.textContent=weekLabel;
      root.querySelector('[data-schedule="report"]').disabled=!groups.length;
    }else{
    const exports=button('Скачать расписание группы · Excel','export-one',groupId?'':'disabled')+button('Скачать все группы · Excel','export-all');
    const groupActions=groupId?button('История изменений','history','disabled')+
      button('Время пар группы','clocks','disabled')+button('Удалить группу','delete-group','disabled','danger-button'):'';
    const importAction=canManage(actor)?button('Импорт расписания · Excel','import'):'';
    const adminActions=actor.role==='admin'?button('+ Добавить группу','add-group')+groupActions:'';
    root.innerHTML=`<div class="schedule-heading"><div><h2>Расписание</h2><p class="schedule-week-label"><strong>${weekLabel}</strong> · Кызыл</p></div>${ActionMenu.render(exports+importAction+adminActions,'Действия с расписанием')}</div>
      <div class="schedule-toolbar"><label for="scheduleGroupSelect">Группа<select id="scheduleGroupSelect">${options}</select></label>${groupId?'<div class="schedule-subscriptions"></div>':''}${ActionMenu.icon('refresh','Обновить расписание','data-schedule="refresh"')}</div>
      ${groupId&&actor.role!=='guest'?'<div data-schedule-reminders></div>':''}
      <div id="scheduleWeekBody" aria-live="polite">${groupId?'<p role="status">Загрузка расписания…</p>':'<p class="empty-state">Выберите группу, чтобы увидеть её занятия.'+(groups.length?'':' Администратор может добавить первую группу.')+'</p>'}</div>
      <div class="schedule-utilities"><p class="lite-links"><a href="lite/${groupId?'?group='+encodeURIComponent(groupId):''}" target="_blank" rel="noopener">Лёгкая версия ↗</a></p>${button('Расписание неправильное?','report',groups.length?'':'disabled','schedule-report-button')}</div>
      ${groupId&&actor.role!=='guest'?Subscriptions.groupHelp():''}`;
    }
    Object.assign(ctx,{groups,options,today});current=ctx;
    if(!groupId){ctx.dates=dates;return;}
    remember(actor,groupId);
    let data,legacy;
    try{[data,legacy]=await Promise.all([callFunction('getWeeklySchedule',{groupId},undefined,{fresh}),callFunction('listSchedule',{from:dates[0],to:dates[6],group:groups.find(g=>g.id===groupId).name},undefined,{fresh}).catch(()=>({rows:[],hasMore:false,failed:true}))]);}
    catch(error){
      if(error.code!=='not-found'||!root.isConnected||token!==generation)throw error;
      if(background&&!Realtime.safe(root)){refreshInBackground(ctx);return;}
      remember(actor,'');await render(root,actor,'',true);Portal.toast('Группа больше не доступна','Выберите другое расписание.');return;
    }
    if(!root.isConnected||token!==generation)return;
    if(background&&!Realtime.safe(root)){refreshInBackground(ctx);return;}
    if(background&&data._offline?.stale)return;
    if(legacy.failed&&ctx.legacy&&ctx.dates[0]===dates[0])legacy={...ctx.legacy,failed:true};
    Object.assign(ctx,data,{dates,legacy});ctx.readOnly=!AppConnection.online()||!!data._offline?.stale;
    const availability=teacherCabinet()?scheduleAvailability(data.cells,legacy.rows,today,dates.indexOf(today)+1):null;
    ctx.archiveOnly=availability?.archiveOnly===true;
    ctx.todayTarget=availability?availability.todayTarget:'day';
    root.querySelector('.schedule-week-label').hidden=ctx.archiveOnly;
    root.querySelectorAll('[data-schedule="delete-group"],[data-schedule="clocks"],[data-schedule="history"]').forEach(node=>node.disabled=ctx.readOnly);
    const body=root.querySelector('#scheduleWeekBody');
    const sunday=data.cells.some(c=>c.weekday===7)||legacy.rows.some(row=>row.lesson_date===dates[6]);
    const todayButton=ctx.todayTarget?button('К сегодняшнему дню','today',today===dates[6]&&!sunday&&!canEdit(ctx)?'data-mobile-only':'','secondary schedule-today'):'';
    const controls='<div class="schedule-gallery-controls" role="group" aria-label="Дни недели"><button type="button" class="ui-icon-button" aria-label="Предыдущий день">‹</button><output aria-live="polite"></output><button type="button" class="ui-icon-button" aria-label="Следующий день">›</button></div>';
    const markup=`${AppConnection.note(groups,data,legacy)}${legacy.failed?'<p class="cache-note stale">Дополнительные занятия на эту неделю не удалось проверить. Повторите обновление при работающем интернете.</p>':''}
      ${data.group.program?`<p class="schedule-program">${e(data.group.program)}</p>`:''}${archiveBanner(availability)}
      ${canEdit(ctx)?'<p class="schedule-tip">Нажмите на ячейку: укажите предмет или выберите «Нет пары». Изменения действуют каждую неделю и появляются в уведомлениях.</p>':''}
      ${todayButton}${controls}<div class="schedule-week-grid schedule-gallery" data-editable="${canEdit(ctx)}">${days.map((_,i)=>dayTable(i+1,ctx,i===6&&!sunday?'mobile':'')).join('')}</div>
      ${canEdit(ctx)&&!sunday?`<details class="schedule-sunday"><summary>Воскресенье (при необходимости)</summary>${dayTable(7,ctx,'desktop')}</details>`:''}
      ${canEdit(ctx)?'<p class="schedule-legend">«Нет пары» — занятие не проводится. «Не заполнено» — расписание ещё не указано.</p>':''}
      ${legacy.rows.length?`<section class="schedule-legacy"><h3>${ctx.archiveOnly?'Дополнительные архивные записи':'Дополнительные занятия на эту неделю'}</h3><p>Ранее добавленные занятия с конкретной датой.</p>${legacy.rows.map(row=>`<article class="item" ${row.lesson_date===today&&!archiveSource(row)?'data-schedule-dated-today':''}><strong>${e(row.title)}</strong><p>${dateLabel(row.lesson_date)} · ${e(ScheduleExport.timeLabel(row.starts_at,row.ends_at)||row.starts_at?.slice(0,5)||'Время не указано')}${row.room?' · Каб. '+e(row.room):''}</p>${row.note?`<p>${e(row.note)}</p>`:''}</article>`).join('')}${legacy.hasMore?'<p>Показаны первые 500 занятий.</p>':''}</section>`:''}`;
    const subscription=root.querySelector('.schedule-subscriptions'),reminders=root.querySelector('[data-schedule-reminders]');
    const preferences=()=>Promise.all([
      !subscription.firstElementChild&&Subscriptions.groupPanel(subscription,data.group),
      reminders&&LessonReminders.panel(reminders,data.group,availability?.reminderReason),
    ]);
    if(markup===ctx.markup){if(!background)await preferences();return;}
    const fragment=document.createElement('template');fragment.innerHTML=markup;
    const sundayOpen=body.querySelector('.schedule-sunday')?.open;
    const x=scrollX,y=scrollY;
    body.replaceChildren(fragment.content);ctx.markup=markup;
    if(sundayOpen&&body.querySelector('.schedule-sunday'))body.querySelector('.schedule-sunday').open=true;
    scheduleGallery(ctx);
    if(sameGroup&&(scrollX!==x||scrollY!==y))window.scrollTo(x,y);
    await preferences();
  }
  function dialog(ctx,title,body){
    ctx.root.querySelector('dialog')?.remove();
    const node=document.createElement('dialog');node.className='schedule-dialog';
    node.setAttribute('aria-labelledby','scheduleDialogTitle');
    node.innerHTML=`<div class="dialog-heading"><h2 id="scheduleDialogTitle">${title}</h2>${ActionMenu.icon('close','Закрыть окно','data-schedule="close"','ui-icon-button icon-close')}</div>${body}<p class="schedule-error" role="alert" hidden></p>`;
    ctx.root.append(node);node.showModal();
    node.querySelector('input,select,textarea')?.focus();
    node.addEventListener('cancel',event=>{if(node.dataset.busy)event.preventDefault();});
    return node;
  }
  function reportDialog(ctx){
    if(ctx.actor.role==='guest'){
      dialog(ctx,'Сообщить об ошибке в расписании','<p>Войдите в аккаунт, чтобы отправить сообщение.</p><a class="connection-link" href="index.html?open=schedule">Войти</a>');
      return;
    }
    const activeDay=phone.matches?ctx.dates.indexOf(ctx.root.dataset.scheduleDate)+1:0;
    const groups=ctx.groups.map(group=>`<option value="${e(group.id)}" ${group.id===ctx.groupId?'selected':''}>${e(group.name)}</option>`).join('');
    const weekdays=days.map((day,index)=>`<option value="${index+1}" ${index+1===activeDay?'selected':''}>${day}</option>`).join('');
    dialog(ctx,'Сообщить об ошибке в расписании',`<p>Сообщение получат ${reportAudience()}.</p><form data-schedule-form="report"><fieldset class="schedule-fields">
      <label>Группа<select id="reportGroup" required><option value="">Выберите группу</option>${groups}</select></label>
      <label>День недели<select id="reportDay" required><option value="">Выберите день</option>${weekdays}</select></label>
      <label>Что не так?<textarea id="reportMessage" required minlength="5" maxlength="500" placeholder="Укажите номер пары и что нужно исправить"></textarea></label>
      <div><button class="primary" type="submit">Отправить сообщение</button></div>
    </fieldset></form>`);
  }
  async function sendReport(form,groupId,weekday,message){
    if(message.length<5)throw Error('Опишите ошибку хотя бы в пяти символах.');
    const details={groupId,weekday,message},key=JSON.stringify(details);
    if(form.reportKey!==key){
      form.reportKey=key;
      form.reportId=crypto.randomUUID();
    }
    const response=await fetch('/functions/v1/lms-public',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...details,id:form.reportId}),signal:AbortSignal.timeout(12000)
    }).catch(()=>{throw Error('Не удалось подключиться. Проверьте интернет и повторите отправку.');});
    const result=await response.json().catch(()=>null);
    if(!response.ok||!result?.data?.sent)throw Error(result?.error||'Не удалось отправить сообщение. Попробуйте ещё раз.');
  }
  async function editCell(ctx,node){
    const weekday=Number(node.dataset.day),number=Number(node.dataset.number);
    const [staff,subjects]=await Promise.all([callFunction('listTeachers'),callFunction('listSubjects')]);
    if(!ctx.root.isConnected||current!==ctx)return;
    ctx.staff=staff;ctx.subjects=subjects;
    const cell=ctx.cells.find(c=>c.weekday===weekday&&c.lesson_number===number);
    ctx.editing={weekday,number,cell};
    const modal=dialog(ctx,`${days[weekday-1]} · ${number} пара`,
      `<p>Группа ${e(ctx.group.name)} · каждую неделю</p><form data-schedule-form="cell"><fieldset><legend class="schedule-sr-only">Ячейка расписания</legend><div class="schedule-status-choice"><label><input type="radio" name="scheduleStatus" value="lesson" ${cell?.status!=='free'?'checked':''}> Занятие</label><label><input type="radio" name="scheduleStatus" value="free" ${cell?.status==='free'?'checked':''}> Нет пары</label></div><div id="scheduleLessonFields" class="schedule-fields">${input('scheduleTitle','Предмет',cell?.title,'list="scheduleSubjects" maxlength="200" required placeholder="Выберите или впишите предмет"')}<datalist id="scheduleSubjects">${subjects.map(s=>`<option value="${e(s.title)}"></option>`).join('')}</datalist>${input('scheduleTeacher','Преподаватель',cell?.teacher_label,'list="scheduleTeachers" maxlength="120" placeholder="ФИО или инициалы"')}<datalist id="scheduleTeachers">${staff.map(t=>`<option value="${e(t.name)}"></option>`).join('')}</datalist>${input('scheduleRoom','Аудитория',cell?.room,'maxlength="100" placeholder="Например, 20"')}<details><summary>Время и примечание (необязательно)</summary><p class="hint">Оставьте время пустым, чтобы использовать часы группы. Заполненное время переопределяет его для этой ячейки.</p><div class="schedule-time-fields">${input('scheduleStart','Начало',cell?.custom_starts_at?.slice(0,5),'type="time"')}${input('scheduleEnd','Окончание',cell?.custom_ends_at?.slice(0,5),'type="time"')}</div><label for="scheduleNote">Примечание<textarea id="scheduleNote" maxlength="1000">${e(cell?.note)}</textarea></label></details></div><div class="actions"><button class="primary" type="submit">Сохранить</button></div></fieldset></form>`);
    updateStatus(modal);
  }
  function updateStatus(modal){
    const free=modal.querySelector('[name="scheduleStatus"]:checked')?.value==='free';
    modal.querySelector('#scheduleLessonFields').hidden=free;
    modal.querySelectorAll('#scheduleLessonFields input,#scheduleLessonFields textarea').forEach(input=>input.disabled=free);
  }
  function importDialog(ctx){
    const modal=dialog(ctx,'Импорт расписания',`<p>Загрузите книгу с расписанием для стенда или файл с листом «Данные». Выберите один лист для проверки.</p>
      <p class="hint">Импорт полностью заменяет недельное расписание групп из файла. Пары, отсутствующие в файле, будут сняты. Остальные группы сохраняют своё расписание. ${ctx.actor.role==='admin'?'Новые группы появятся в предпросмотре.':'Для импорта новой группы сначала попросите администратора добавить её.'}</p>
      <div class="actions">${button('Скачать шаблон списка','import-template')}
        <a class="connection-link" href="schedule-board-template.xlsx?v=20261127" download>Скачать шаблон стенда</a></div>
      <form data-schedule-form="import-preview"><fieldset>
        <label for="scheduleImportFile">Файл Excel<input id="scheduleImportFile" type="file" accept=".xlsx" required></label>
        <label id="scheduleImportSheetField" for="scheduleImportSheet" hidden>Лист Excel<select id="scheduleImportSheet"></select></label>
        <p data-import-file-status role="status"></p>
        <div class="actions"><button class="primary" type="submit" disabled>Проверить файл</button></div>
      </fieldset></form>`);
    const form=modal.querySelector('form'),file=form.querySelector('#scheduleImportFile'),field=form.querySelector('#scheduleImportSheetField');
    const select=field.querySelector('select'),status=form.querySelector('[data-import-file-status]'),submit=form.querySelector('[type="submit"]');
    file.onchange=async()=>{
      const chosen=file.files[0];
      form.importBook=null;submit.disabled=true;field.hidden=true;status.textContent='';
      if(!chosen)return;
      status.textContent='Читаем список листов…';
      try{
        const book=await ScheduleImport.openBook(chosen);
        if(!form.isConnected||file.files[0]!==chosen)return;
        form.importBook=book;
        select.replaceChildren(...book.sheets.map(name=>new Option(name,name)));
        if(book.sheets.includes('Данные'))select.value='Данные';
        field.hidden=book.sheets.length===1;
        status.textContent=book.sheets.length===1?'Лист: '+select.value:'Выберите лист с нужным расписанием.';
        submit.disabled=false;
      }catch(error){if(file.files[0]===chosen)status.textContent=error.message;}
    };
  }
  function describe(cell){
    if(!cell)return 'Не заполнено';
    if(cell.status==='free')return 'Нет пары';
    return [cell.title,cell.teacherLabel,cell.room?'Каб. '+cell.room:'',
      cell.startsAt?ScheduleExport.timeLabel(cell.startsAt,cell.endsAt):'',cell.note].filter(Boolean).join(' · ');
  }
  function importPreview(modal,parsed,preview){
    const form=modal.querySelector('form');
    form.dataset.scheduleForm='import-apply';
    form.importData={rows:parsed.rows,groups:parsed.groups,expected:preview.expected};
    form.innerHTML=`<fieldset><p role="status">${preview.changes.length?'Изменений: '+preview.changes.length+'.':'Расписание совпадает с файлом.'}</p>
      ${preview.groups?.length?`<p>Новые группы: ${preview.groups.map(group=>e(group.group)).join(', ')}.</p>`:''}
      ${parsed.warnings.length?`<details open><summary>Пропущенные строки и группы (${parsed.warnings.length})</summary>
        <ul class="schedule-preview">${parsed.warnings.map(message=>`<li>${e(message)}</li>`).join('')}</ul></details>`:''}
      ${preview.errors.length?`<div class="schedule-preview"><ul>${preview.errors.map(issue=>`<li>Строка ${e(issue.line)}. ${e(issue.message)}</li>`).join('')}</ul></div>`:''}
      ${preview.changes.length?`<div class="schedule-preview" tabindex="0" role="region" aria-label="Изменения расписания"><table>
        <thead><tr><th scope="col">Группа и пара</th><th scope="col">Сейчас</th><th scope="col">После импорта</th></tr></thead>
        <tbody>${preview.changes.map(change=>`<tr><th scope="row">${e(change.group)} · ${days[change.day-1]}, № ${e(change.number)}</th><td>${e(describe(change.before))}</td><td>${e(describe(change.cell))}</td></tr>`).join('')}</tbody>
      </table></div>`:''}
      <div class="actions">${button('Выбрать другой файл','import')}
        ${preview.changes.length&&!preview.errors.length?'<button class="primary" type="submit">Применить изменения</button>':''}</div></fieldset>`;
  }
  async function historyDialog(ctx){
    const rows=await callFunction('listScheduleEdits',{groupId:ctx.groupId});
    if(current!==ctx||!ctx.root.isConnected)return;
    dialog(ctx,'История изменений · '+e(ctx.group.name),`<p>Последние 50 изменений.</p>
      <ul class="schedule-preview schedule-history">${rows.map(row=>`<li><strong>${e(days[row.weekday-1])}, ${e(row.lesson_number)} пара</strong>
          <span>${e(describe(row.before))} → ${e(describe(row.after))}</span>
          <small>${e(row.actor)} · ${e(new Date(row.changed_at).toLocaleString('ru-RU',{timeZone:'Asia/Krasnoyarsk'}))}</small></li>`
      ).join('')||'<li>Правок пока нет.</li>'}</ul>`);
  }
  async function submit(ctx,form){
    const modal=form.closest('dialog'),get=id=>modal.querySelector('#'+id).value.trim();
    if(form.dataset.scheduleForm==='report'){
      await sendReport(form,get('reportGroup'),Number(get('reportDay')),get('reportMessage'));
      modal.close();
      Portal.toast('Сообщение отправлено',`Его получат ${reportAudience()}.`,'success');
      return;
    }
    if(form.dataset.scheduleForm==='import-preview'){
      if(!form.importBook)throw Error('Выберите файл Excel.');
      const parsed=await form.importBook.read(get('scheduleImportSheet'));
      const preview=await callFunction('previewScheduleImport',{rows:parsed.rows,groups:parsed.groups});
      if(modal.isConnected){
        importPreview(modal,parsed,preview);
        modal.querySelector('fieldset button')?.focus();
      }
      return;
    }
    if(form.dataset.scheduleForm==='import-apply'){
      const result=await callFunction('applyScheduleImport',form.importData);
      modal.close();await render(ctx.root,ctx.actor,ctx.groupId,true);
      const groups=result.createdGroups?' Новых групп: '+result.createdGroups+'.':'';
      Portal.toast('Расписание обновлено','Изменено ячеек: '+result.changed+'.'+groups,'success');return;
    }
    if(form.dataset.scheduleForm==='clocks'){
      const times=[...form.querySelectorAll('[data-clock-slot]')].map(row=>({lessonNumber:Number(row.dataset.clockSlot),startsAt:row.querySelector('[data-clock-start]').value,endsAt:row.querySelector('[data-clock-end]').value})).filter(t=>t.startsAt||t.endsAt);
      await callFunction('saveGroupLessonTimes',{groupId:ctx.groupId,revision:ctx.group.revision,times});modal.close();await render(ctx.root,ctx.actor,ctx.groupId,true);Portal.toast('Время пар сохранено','','success');return;
    }
    if(form.dataset.scheduleForm==='delete-group'){

      const name=get('deleteGroupName');if(name!==ctx.group.name)throw new Error('Введите название выбранной группы без изменений.');
      await callFunction('deleteScheduleGroup',{groupId:ctx.groupId,revision:ctx.group.revision,name});remember(ctx.actor,'');modal.close();await render(ctx.root,ctx.actor,'',true);Portal.toast('Группа удалена',name,'success');return;
    }
    if(form.dataset.scheduleForm==='group'){
      const group=await callFunction('createScheduleGroup',{name:get('scheduleGroupName'),course:get('scheduleCourse'),program:get('scheduleProgram'),lessonsPerDay:Number(get('scheduleSlots'))});
      modal.close();await render(ctx.root,ctx.actor,group.id);Portal.toast('Группа добавлена','','success');return;
    }
    const {weekday,number,cell}=ctx.editing,status=modal.querySelector('[name="scheduleStatus"]:checked').value;
    const data={groupId:ctx.groupId,weekday,lessonNumber:number,id:cell?.id??null,revision:cell?.revision??0,status};
    if(status==='lesson'){
      Object.assign(data,{title:get('scheduleTitle'),teacherLabel:get('scheduleTeacher'),room:get('scheduleRoom'),note:get('scheduleNote'),startsAt:get('scheduleStart')||null,endsAt:get('scheduleEnd')||null});
      data.subjectId=ctx.subjects.find(s=>s.title===data.title)?.id??null;
      const matches=ctx.staff.filter(t=>t.name===data.teacherLabel);
      data.teacherId=matches.length===1?matches[0].id:null;
    }
    await callFunction('saveScheduleCell',data);
    modal.close();await render(ctx.root,ctx.actor,ctx.groupId);
    ctx.root.querySelector(`[data-day="${weekday}"][data-number="${number}"]`)?.focus({preventScroll:true});
    Portal.toast('Расписание сохранено',`${days[weekday-1]}, ${number} пара: ${status==='free'?'Нет пары':data.title}.`,'success');
  }
  document.addEventListener('change',event=>{
    const ctx=current;if(!ctx?.root.isConnected||!ctx.root.contains(event.target))return;
    if(event.target.id==='scheduleGroupSelect'){
      remember(ctx.actor,event.target.value);
      render(ctx.root,ctx.actor,event.target.value).catch(error=>Portal.toast('Не удалось загрузить расписание',error.message,'danger'));
    }
    if(event.target.name==='scheduleStatus')updateStatus(event.target.closest('dialog'));
  });
  document.addEventListener('click',async event=>{
    const node=event.target.closest('[data-schedule]'),ctx=current;
    if(!node||node.disabled||!ctx?.root.isConnected||!ctx.root.contains(node))return;
    const action=node.dataset.schedule;
    if(action==='today'){
      if(ctx.todayTarget==='dated'){
        ctx.root.querySelector('[data-schedule-dated-today]')?.scrollIntoView({block:'nearest'});
        return;
      }
      ctx.root.dataset.scheduleDate=ctx.today;
      ctx.alignGallery();
      const slide=ctx.root.querySelector('#schedule-day-'+(ctx.dates.indexOf(ctx.today)+1));
      const desktopSunday=!phone.matches&&slide?.classList.contains('schedule-mobile-sunday')&&ctx.root.querySelector('.schedule-sunday');
      if(desktopSunday)desktopSunday.open=true;
      (desktopSunday||slide)?.scrollIntoView({block:'nearest',inline:'nearest'});
      return;
    }
    if(action==='cell'&&!canEdit(ctx))return;
    if(['import','import-template'].includes(action)&&!canManage(ctx.actor))return;
    if(['add-group','delete-group','clocks','history'].includes(action)&&ctx.actor.role!=='admin')return;
    node.disabled=true;node.dataset.scheduleLoading='';
    try{
      if(['export-one','export-all'].includes(node.dataset.schedule)){const data=await callFunction('exportSchedule',{groupId:node.dataset.schedule==='export-one'?ctx.groupId:null,week:ctx.dates[0]},undefined,{fresh:true});if(data._offline?.stale)throw Error('Для актуальной выгрузки нужен интернет.');ScheduleExport.download(data);return;}
      if(node.dataset.schedule==='clocks'&&!ctx.readOnly&&ctx.group){
        const rows=await callFunction('getGroupLessonTimes',{groupId:ctx.groupId});if(current!==ctx||!ctx.root.isConnected)return;
        dialog(ctx,'Время пар · '+e(ctx.group.name),`<p>Укажите начало и окончание всей пары. Внутри пары — два урока по 45 минут и перерыв 5 минут. Отдельное время, указанное в ячейке, имеет приоритет.</p><form data-schedule-form="clocks"><fieldset>${Array.from({length:ctx.group.lessons_per_day},(_,i)=>{const time=rows.find(r=>r.lesson_number===i+1);return `<div class="clock-row" data-clock-slot="${i+1}"><strong>${i+1}</strong><label>Начало<input type="time" data-clock-start value="${e(time?.starts_at?.slice(0,5)||'')}"></label><label>Конец<input type="time" data-clock-end value="${e(time?.ends_at?.slice(0,5)||'')}"></label></div>`;}).join('')}<p class="hint">Оставьте оба поля пустыми, если время пока неизвестно. Напоминаний для таких пар не будет.</p><button type="submit" class="primary">Сохранить время пар</button></fieldset></form>`);return;
      }
      if(node.dataset.schedule==='refresh')await render(ctx.root,ctx.actor,ctx.groupId,true);
      if(action==='report')reportDialog(ctx);
      if(action==='import')importDialog(ctx);
      if(action==='import-template')ScheduleExport.download({groups:[]});
      if(action==='history')await historyDialog(ctx);
      if(node.dataset.schedule==='cell')await editCell(ctx,node);
      if(node.dataset.schedule==='close'&&!node.closest('dialog').dataset.busy)node.closest('dialog').close();
      if(node.dataset.schedule==='reload'){node.closest('dialog').close();await render(ctx.root,ctx.actor,ctx.groupId);}
      if(node.dataset.schedule==='delete-group'&&!ctx.readOnly&&ctx.group)dialog(ctx,'Удалить группу '+e(ctx.group.name)+'?',`<p>Будут удалены недельное расписание, дополнительные занятия этой группы и подписки на неё. Аккаунты, предметы и результаты тестов сохранятся.</p><form data-schedule-form="delete-group"><fieldset>${input('deleteGroupName','Введите название группы для подтверждения','','required autocomplete="off"')}<div class="actions"><button type="submit" class="danger-button">Удалить группу</button></div></fieldset></form>`);
      if(node.dataset.schedule==='add-group')dialog(ctx,'Добавить группу',`<form data-schedule-form="group"><fieldset><legend class="schedule-sr-only">Новая группа</legend><div class="schedule-fields">${input('scheduleGroupName','Номер / название группы','','required maxlength="100" placeholder="Например, 9241"')}${input('scheduleCourse','Курс','','maxlength="40" placeholder="Например, 4"')}${input('scheduleProgram','Специальность','','maxlength="200"')}${input('scheduleSlots','Пар в день','6','type="number" min="1" max="12" required')}</div><div class="actions"><button class="primary" type="submit">Добавить группу</button></div></fieldset></form>`);
    }catch(error){Portal.toast('Не удалось открыть редактор',error.message,'danger');}finally{node.disabled=false;delete node.dataset.scheduleLoading;}
  });
  document.addEventListener('submit',async event=>{
    const form=event.target.closest('[data-schedule-form]'),ctx=current;if(!form||!ctx?.root.contains(form))return;
    event.preventDefault();const modal=form.closest('dialog');if(modal.dataset.busy)return;
    modal.dataset.busy='true';const fields=form.querySelector('fieldset');
    // Read radio values before disabling the fieldset; individual input values remain available.
    fields.disabled=true;const close=modal.querySelector('[data-schedule="close"]');close.disabled=true;const errorNode=modal.querySelector('.schedule-error');errorNode.hidden=true;
    try{await submit(ctx,form);}catch(error){
      errorNode.textContent=error.message;errorNode.hidden=false;
      if(error.code==='conflict'&&!form.dataset.scheduleForm.startsWith('import-')&&!modal.querySelector('[data-schedule="reload"]'))errorNode.insertAdjacentHTML('afterend',button('Обновить расписание','reload','title="Закрыть редактор и загрузить актуальные данные"'));
    }finally{fields.disabled=false;close.disabled=false;delete modal.dataset.busy;}
  });
  document.addEventListener('lms-reference-updated',event=>{const ctx=current;if(ctx?.root.isConnected&&ctx.readOnly&&event.detail.action==='getWeeklySchedule'&&event.detail.data?.groupId===ctx.groupId)refreshInBackground(ctx);});
  document.addEventListener('lms-live-update',event=>{const ctx=current;if(!ctx?.root.isConnected||!ctx.root.querySelector('#scheduleGroupSelect'))return;
    if(event.detail.topics.some(t=>['resync','groups','schedule','people','content'].includes(t)))refreshInBackground(ctx);
    const subscription=ctx.root.querySelector('.schedule-subscriptions');
    if(subscription&&event.detail.topics.some(t=>['resync','subscriptions'].includes(t)))Realtime.update('schedule-subscription',subscription,()=>Subscriptions.groupPanel(subscription,ctx.group),{scroll:false});
  });
  phone.addEventListener('change',()=>{if(current?.root.isConnected)current.alignGallery?.();});
  window.addEventListener('resize',()=>{if(phone.matches&&current?.root.isConnected)current.alignGallery?.();},{passive:true});
  return {render,nextLesson,selectGroup:(id,day)=>{pendingGroup=id;pendingDay=Number.isInteger(day)&&day>=1&&day<=7?day:null;}};
})();
