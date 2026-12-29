const PeopleDirectory=(()=>{
 const e=value=>escapeHtml(value??'');
 const fold=value=>String(value??'').normalize('NFC').toLocaleLowerCase('ru').replace(/ё/g,'е').trim();
 const result=(rows,emptyMessage='По этим условиям никого не найдено.')=>rows.length?rows.join(''):`<p class="empty-state">${e(emptyMessage)}</p>`;
 const categories={diploma:'Диплом',award:'Грамота',certificate:'Сертификат',other:'Другой документ'};
 function storageURL(value){
  if(!value)return '';
  try{
   const url=new URL(value,location.href);
   return url.origin===location.origin&&url.pathname.startsWith('/storage/v1/')?url.href:'';
  }catch{return '';}
 }
 function documents(rows,urlFor=storageURL){
  if(!rows.length)return '';
  return `<section class="teacher-profile-section" aria-labelledby="teacherProfileDocuments">
   <h3 id="teacherProfileDocuments"><span>Дипломы, грамоты и сертификаты</span> <span class="teacher-profile-count">${rows.length}</span></h3>
   <div class="document-list">${rows.map(doc=>{
   const url=urlFor(doc.url),image=doc.mime?.startsWith('image/');
   return `<article class="item"><span class="badge">${e(categories[doc.category]||categories.other)}</span>
    <h4>${e(doc.title)}</h4>${doc.issued_year?`<p class="meta">${e(doc.issued_year)}</p>`:''}
    ${url&&image?`<a href="${e(url)}" target="_blank" rel="noopener noreferrer"><img class="document-preview" src="${e(url)}" alt="${e(doc.title)}" loading="lazy" decoding="async"></a>`:''}
    ${url?`<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${image?'Открыть изображение':'Открыть PDF'}</a>`:'<p class="meta">Файл недоступен.</p>'}</article>`;
  }).join('')}</div></section>`;
 }
 function portrait(teacher,photoURL,extraClass=''){
  let hash=0;
  for(const character of teacher.id)hash=(Math.imul(hash,31)+character.codePointAt(0))|0;
  const tone=(hash>>>0)%3;
  const photo=photoURL(teacher.avatarUrl);
  return `<div class="teacher-portrait${extraClass?' '+extraClass:''}" data-tone="${tone}" aria-hidden="true">
      <svg class="teacher-portrait-placeholder" viewBox="0 0 100 100" fill="currentColor" focusable="false">
        <circle cx="50" cy="29" r="19"/><path d="M10 94a40 40 0 0 1 80 0Z"/>
      </svg>
      ${photo?`<img class="teacher-portrait-photo" src="${e(photo)}" alt="" loading="lazy" decoding="async">`:''}
    </div>`;
 }
 function loadPortraits(root){
  for(const image of root.querySelectorAll('.teacher-portrait-photo')){
   const show=()=>image.parentElement?.classList.add('has-photo');
   const hide=()=>image.remove();
   if(image.complete){
    if(image.naturalWidth)show();else hide();
   }else{
    image.addEventListener('load',show,{once:true});
    image.addEventListener('error',hide,{once:true});
   }
  }
 }
 function teacherCard(teacher,photoURL){
  const position=(teacher.position??'').split(/[,;]/u).map(part=>part.trim())
   .filter(part=>part&&!/^преподаватель\.?$/iu.test(part)).join(', ');
  const count=teacher.subjectIds?.length??teacher.subjectTitles?.length??0;
  return `<a class="teacher-card" href="${e(TeacherLinks.url(teacher.id).href)}" data-portal="view-teacher" data-id="${e(teacher.id)}" aria-label="${e(teacher.name)}">
    ${portrait(teacher,photoURL)}
    <div class="teacher-card-details">
      <h3>${e(teacher.name)}</h3>
      ${position?`<p class="teacher-card-position">${e(position)}</p>`:''}
      <div class="teacher-card-footer">
        <span>Предметов: ${count}</span><span class="teacher-card-chevron" aria-hidden="true">›</span>
      </div>
    </div>
  </a>`;
 }
 function teachers(root,rows,photoURL,state={}){
  const subjects=[...new Set(rows.flatMap(teacher=>teacher.subjectTitles??[]))].sort((a,b)=>a.localeCompare(b,'ru'));
  root.innerHTML=`<h2>Преподаватели</h2><form class="directory-filters" role="search" aria-label="Поиск преподавателей">
   <label for="teacherDirectorySearch">Поиск по имени или предмету<input type="search" id="teacherDirectorySearch" maxlength="160" autocomplete="off"></label>
   <label for="teacherDirectorySubject">Предмет<select id="teacherDirectorySubject"><option value="">Все предметы</option>
    ${subjects.map(title=>`<option value="${e(title)}">${e(title)}</option>`).join('')}</select></label>
  </form><div class="teacher-grid teacher-directory-grid" data-directory-results aria-live="polite"></div>`;
  const form=root.querySelector('form'),search=form.querySelector('input'),subject=form.querySelector('select');
  const results=root.querySelector('[data-directory-results]');
  search.value=state.query??'';
  if(subjects.includes(state.subject))subject.value=state.subject;
  function update(){
   state.query=search.value;
   state.subject=subject.value;
   const words=fold(search.value).split(/\s+/).filter(Boolean);
   const filtered=rows.filter(teacher=>{
    const titles=teacher.subjectTitles??[];
    const searchable=fold([teacher.name,teacher.position,...titles].join(' '));
    return (!subject.value||titles.includes(subject.value))&&words.every(word=>searchable.includes(word));
   });
   results.innerHTML=result(filtered.map(teacher=>teacherCard(teacher,photoURL)));
   loadPortraits(results);
  }
  form.onsubmit=event=>{event.preventDefault();update();};
  search.oninput=subject.onchange=update;
  update();
 }
 function teacherProfile(root,teacher,cabinet){
  const id=e(teacher.id),position=teacher.position?.trim(),years=teacher.experience_years;
  const experience=years==null?'':`Педагогический стаж: ${years} ${{one:'год',few:'года',many:'лет'}[new Intl.PluralRules('ru').select(years)]||'лет'}`;
  const subjects=teacher.subjects;
  const hasSubjects=Array.isArray(subjects)&&subjects.length>0;
  const catalog=PageLinks.url({section:'teachers'},cabinet).href;
  const about=[['Образование',teacher.education],['Квалификация и повышение квалификации',teacher.qualification],['Дополнительная информация',teacher.bio]]
   .filter(([,body])=>body?.trim()).map(([label,body])=>`<div class="teacher-profile-fact"><h4>${label}</h4>
     ${body.trim().split(/\r?\n(?:[^\S\r\n]*\r?\n)+/u).map(part=>`<p>${e(part)}</p>`).join('')}</div>`).join('');
  root.innerHTML=`<article class="teacher-profile" aria-labelledby="teacherProfileName">
    <a class="teacher-profile-back" href="${e(catalog)}" data-portal="teacher-list">← Все преподаватели</a>
    <div class="teacher-profile-hero">
      <div class="teacher-profile-cover" aria-hidden="true"></div>
      <div class="teacher-profile-identity">${portrait(teacher,safeMaterialUrl,'teacher-profile-portrait')}
        <div class="teacher-profile-summary">
          <h2 id="teacherProfileName">${e(teacher.name)}</h2>
          ${position?`<p class="teacher-profile-position">${e(position)}</p>`:''}
          ${experience?`<p class="teacher-profile-experience">${e(experience)}</p>`:''}
          <div class="teacher-profile-actions">
            ${hasSubjects?'<button type="button" class="primary teacher-profile-primary" data-teacher-subject-jump>Посмотреть предметы</button>':''}
            <button type="button" class="secondary" data-portal="share-teacher" data-id="${id}" data-name="${e(teacher.name)}">Поделиться профилем</button>
            ${teacher.canEdit?`<button type="button" class="secondary" data-portal="edit-teacher" data-id="${id}">Редактировать профиль</button>`:''}
          </div>
        </div>
      </div>
    </div>
    <section class="teacher-profile-section" aria-labelledby="teacherProfileSubjects">
      <h3 id="teacherProfileSubjects" tabindex="-1">Предметы</h3>
      ${hasSubjects?`<ul class="teacher-profile-subjects">${subjects.map(subject=>{
       const href=PageLinks.url({subjectId:subject.id,teacherId:teacher.id},cabinet).href;
       return `<li><a href="${e(href)}" data-portal="teacher-subject-open" data-id="${e(subject.id)}" data-teacher="${id}">
        <span>${e(subject.title)}</span><span class="teacher-profile-open" aria-hidden="true">Открыть ›</span></a></li>`;
      }).join('')}</ul><button type="button" class="teacher-profile-text-button" data-portal="teacher-subjects" data-id="${id}">Открыть список с поиском</button>`:
       Array.isArray(subjects)?'<p>У преподавателя пока нет предметов.</p>':'<p role="alert">Не удалось получить список предметов.</p>'}
    </section>
    ${about?`<section class="teacher-profile-section" aria-labelledby="teacherProfileAbout"><h3 id="teacherProfileAbout">О преподавателе</h3>
      <div class="teacher-profile-facts">${about}</div></section>`:''}
    ${documents(teacher.documents??[],safeMaterialUrl)}
  </article>`;
  loadPortraits(root);
  root.querySelector('[data-teacher-subject-jump]')?.addEventListener('click',()=>{
   const heading=root.querySelector('#teacherProfileSubjects');
   heading.focus({preventScroll:true});
   heading.scrollIntoView({block:'start'});
  });
 }
 async function students(root,guest=false){
  const teacherCabinet=!guest&&document.body.classList.contains('teacher-cabinet');
  root.innerHTML=`<h2>Студенты</h2>${guest?'<p class="hint">В гостевом справочнике отображаются сокращённое имя, группа и курс.</p>':''}
   <form class="directory-filters" role="search" aria-label="Поиск студентов">
    <label for="studentDirectorySearch">${guest?'Поиск по имени':'Поиск по ФИО'}<input type="search" id="studentDirectorySearch" maxlength="160" autocomplete="off"></label>
    <label for="studentDirectoryGroup">Группа<select id="studentDirectoryGroup"><option value="">Все группы</option></select></label>
    <label for="studentDirectoryCourse">Курс<select id="studentDirectoryCourse"><option value="">Все курсы</option>${[1,2,3,4,5,6].map(course=>`<option value="${course}">${course} курс</option>`).join('')}</select></label>
   </form><p data-directory-status role="status"></p><div class="teacher-grid" data-directory-results></div>
   <div class="actions pagination-actions" data-directory-pages hidden><button type="button" class="secondary" data-directory-prev>Назад</button>
   <button type="button" class="secondary" data-directory-next>Далее</button></div>
   <dialog class="subscription-dialog" aria-labelledby="studentDirectoryProfileTitle">
    <div class="dialog-heading"><h2 id="studentDirectoryProfileTitle">Профиль студента</h2>
     ${ActionMenu.icon('close','Закрыть профиль','autofocus','ui-icon-button icon-close')}</div>
    <div data-student-profile aria-live="polite"></div>
   </dialog>`;
  const search=root.querySelector('input'),group=root.querySelector('#studentDirectoryGroup'),course=root.querySelector('#studentDirectoryCourse');
  const status=root.querySelector('[data-directory-status]'),results=root.querySelector('[data-directory-results]'),pages=root.querySelector('[data-directory-pages]');
  const prev=pages.querySelector('[data-directory-prev]'),next=pages.querySelector('[data-directory-next]');
  const dialog=root.querySelector('dialog'),profileContent=dialog.querySelector('[data-student-profile]');
  let profileGeneration=0;
  dialog.querySelector('.icon-close').onclick=()=>dialog.close();
  results.onclick=async event=>{
   if(teacherCabinet&&event.target.closest('[data-directory-reset]')){
    search.value=group.value=course.value='';
    syncFilters();
    search.focus();
    await load(0);
    return;
   }
   const button=event.target.closest('[data-directory-student]');
   if(!button)return;
   const request=++profileGeneration;
   profileContent.textContent='Загрузка профиля…';
   if(!dialog.open)dialog.showModal();
   try{
    const student=await callFunction(guest?'getPublicStudent':'getDirectoryStudent',{studentId:button.dataset.directoryStudent});
    if(!dialog.open||!dialog.isConnected||request!==profileGeneration)return;
    const photo=storageURL(student.avatarUrl);
    profileContent.innerHTML=`<div class="profile-heading">${photo?`<img class="avatar" src="${e(photo)}" alt="">`:''}<h3>${e(student.name)}</h3></div>
     <dl class="person-facts"><div><dt>Группа</dt><dd>${e(student.groupName||'Не указана')}</dd></div>
     <div><dt>Курс</dt><dd>${e(student.course||'Не указан')}</dd></div>
     ${student.specialty?`<div><dt>Специальность</dt><dd>${e(student.specialty)}</dd></div>`:''}</dl>`;
   }catch(error){
    if(dialog.open&&dialog.isConnected&&request===profileGeneration)profileContent.textContent=error.message||'Не удалось открыть профиль.';
   }
  };
  let generation=0,timer,offset=0;
  const groupCourses=new Map();
  function syncFilters(){
   if(!teacherCabinet)return;
   const knownCourse=groupCourses.get(group.value);
   for(const option of course.options)if(option.value)option.disabled=Boolean(knownCourse&&option.value!==knownCourse);
   for(const option of group.options){
    const candidate=groupCourses.get(option.value);
    option.disabled=Boolean(course.value&&candidate&&course.value!==candidate);
   }
  }
  async function load(at){
   clearTimeout(timer);
   const token=++generation;
   const filters={search:search.value,groupId:group.value||null,course:Number(course.value)||null,offset:at};
   status.textContent='Загрузка…';prev.disabled=next.disabled=true;
   try{
    const {rows,hasMore}=await callFunction(guest?'listPublicStudents':'listDirectoryStudents',filters);
    if(!root.isConnected||token!==generation)return;
    offset=at;
    const emptyMessage=guest&&!filters.search.trim()&&!filters.groupId&&!filters.course&&!at?'В гостевом списке пока нет записей.':undefined;
    results.innerHTML=result(rows.map(student=>`<article class="item"><h3>${e(student.name)}</h3>
     <p class="meta">${[student.groupName?'Группа '+e(student.groupName):'',student.course?e(student.course)+' курс':''].filter(Boolean).join(' · ')||'Группа и курс пока не указаны.'}</p>
     <button type="button" class="secondary" data-directory-student="${e(student.id)}">Открыть профиль</button></article>`),emptyMessage);
    if(teacherCabinet&&!rows.length&&(filters.search.trim()||filters.groupId||filters.course||at)){
     results.firstElementChild.insertAdjacentHTML('beforeend',' <button type="button" class="secondary" data-directory-reset>Сбросить фильтры</button>');
    }
    pages.hidden=!offset&&!hasMore;prev.disabled=offset===0;next.disabled=!hasMore;
    status.textContent=rows.length?'Показано: '+(offset+1)+'–'+(offset+rows.length):'';
   }catch(error){
    if(!root.isConnected||token!==generation)return;
    results.replaceChildren();pages.hidden=true;status.textContent=error.message||'Не удалось загрузить справочник.';
   }
  }
  root.querySelector('form').onsubmit=event=>{event.preventDefault();load(0);};
  search.oninput=()=>{clearTimeout(timer);generation++;timer=setTimeout(()=>{if(root.isConnected)load(0);},230);};
  group.onchange=course.onchange=()=>{syncFilters();load(0);};
  prev.onclick=()=>load(Math.max(0,offset-40));next.onclick=()=>load(offset+40);
  callFunction('listScheduleGroups',{}).then(groups=>{
   if(!root.isConnected)return;
   for(const item of groups){
    const known=String(item.course??'').trim().match(/^([1-6])(?:\s+курс)?$/iu)?.[1];
    if(known)groupCourses.set(item.id,known);
    group.append(new Option(item.name,item.id));
   }
   syncFilters();
  }).catch(()=>{if(root.isConnected){group.disabled=true;group.title='Не удалось загрузить список групп.';}});
  await load(0);
 }
 return {teachers,students,teacherProfile};
})();
