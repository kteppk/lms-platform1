const Gradebook = (() => {
  let state,pendingTest=null,pendingReview=false;
  const memory=new Map(),e=value=>escapeHtml(value??'');
  const date=value=>ResultsExport.date(value);
  const status=row=>row.status==='pending_review'?'Ожидает проверки':`${row.score} из ${row.total} (${row.percentage}%)`;
  const button=(label,action,extra='',cls='secondary')=>`<button type="button" class="${cls}" data-grade="${action}" ${extra}>${label}</button>`;
  const percent=row=>row.status==='graded'&&row.total>0?(row.score*100/row.total).toLocaleString('ru-RU',{maximumFractionDigits:2})+'%':'—';
  const alive=current=>state===current&&current.root.isConnected;
  const showError=error=>{showStatus(error.message);if(typeof Portal!=='undefined')Portal.toast('Не удалось выполнить действие',error.message,'danger');};
  async function render(root,teacher){
    root.innerHTML='<section class="test-results-page"></section>';root=root.firstElementChild;
    const key=auth.currentUser.uid+':'+teacher,old=memory.get(key);
    const review=teacher&&pendingReview;
    const current={root,teacher,review,key,offset:0,subject:'',filters:{testId:review?'':pendingTest||old?.testId||'',mode:review?'all':old?.mode||(teacher?'latest':'all'),sort:old?.sort||(teacher?'name':'date'),status:review?'pending_review':'',studentName:''},token:{}};
    pendingTest=null;pendingReview=false;state=current;
    root.innerHTML=`<h2>${teacher?'Результаты тестов':'Мои результаты'}</h2><p role="status">Загрузка тестов…</p>`;
    try{
      current.catalog=await callFunction('listResultTests');if(!alive(current))return;
      if(!current.catalog.some(t=>t.id===current.filters.testId))current.filters.testId=teacher&&!review&&current.catalog.length===1?current.catalog[0].id:'';
      await draw(current);
    }catch(error){
      if(alive(current))root.innerHTML=`<h2>Результаты тестов</h2><p role="alert">${teacher?'Не удалось загрузить список тестов.':e(error.message)}</p>${button('Повторить','retry')}`;
      if(!teacher)throw error;
    }
  }
  function testOptions(current){
    return '<option value="">Выберите тест</option>'+current.catalog.map(t=>`<option value="${e(t.id)}" ${t.id===current.filters.testId?'selected':''}>${e(t.title)}${t.subject_title?' · '+e(t.subject_title):''}${t.state==='archived'?' · В архиве':t.state==='retained'?' · Сохранённые результаты':''} · попыток: ${t.attempts}</option>`).join('');
  }
  function studentCatalog(current,rows){
    const subjects=new Map(current.catalog.filter(test=>test.subject_id).map(t=>[t.subject_id,t.subject_title]));
    const tests=current.catalog.filter(test=>!current.subject||test.subject_id===current.subject);
    const cards=tests.map(test=>{
      const active=test.id===current.filters.testId;
      const score=test.last_status==='pending_review'?'На проверке':
        test.last_status==='graded'?`${test.last_score} / ${test.last_total}`:'';
      return `<article class="learning-result-card"><button type="button" class="learning-result-toggle" data-grade="test" data-id="${e(test.id)}" aria-expanded="${active}"><span><strong>${e(test.title)}</strong><small>${e(test.subject_title||'')}${test.state==='archived'?' · В архиве':test.state==='retained'?' · Сохранённые результаты':''}</small></span>
        <span class="result-state ${test.last_status==='pending_review'?'pending':''}">${e(score)}</span><span class="learning-result-arrow" aria-hidden="true">⌄</span></button>${active?rows:''}</article>`;
    }).join('');
    return `<label class="learning-result-subject" for="resultSubject">Предмет<select id="resultSubject"><option value="">Все предметы</option>
      ${[...subjects].sort((a,b)=>a[1].localeCompare(b[1],'ru')).map(([id,title])=>`<option value="${e(id)}" ${id===current.subject?'selected':''}>${e(title)}</option>`).join('')}</select></label>
      <div class="learning-result-list">${cards||'<p class="empty-state">Здесь появятся завершённые попытки, в том числе ожидающие ручной проверки.</p>'}</div>`;
  }
  async function draw(current){
    if(!alive(current))return;
    current.token={};
    current.result=null;
    const f=current.filters;
    if(current.teacher&&!current.catalog.length){
      current.root.innerHTML='<h2>Результаты тестов</h2><p class="empty-state">У вас пока нет тестов.</p>'+button('Создать первый тест','create','','primary');
      return;
    }
    const choose=current.teacher&&f.status==='pending_review'?'Выберите тест, чтобы увидеть попытки, ожидающие проверки.':'Выберите один тест из списка.';
    const rows=`<div id="gradeRows" aria-live="polite">${f.testId?'<p role="status">Загрузка результатов…</p>':`<p class="empty-state">${current.catalog.length?choose:'Создайте тест в разделе «Тесты».'}</p>`}</div>`;
    const filters=`<form id="gradeFilters" class="results-filters" data-grade-form="filter">${current.teacher?`<label class="results-test-label" for="resultTestSelect">Тест<select id="resultTestSelect" name="testId">${testOptions(current)}</select></label>`:`<input type="hidden" name="testId" value="${e(f.testId)}">`}
      ${current.teacher?`<label for="resultStudentSearch">ФИО студента<input id="resultStudentSearch" name="studentName" maxlength="120" value="${e(f.studentName)}" placeholder="Поиск по ФИО"></label>`:''}
      <label for="resultMode">Попытки<select id="resultMode" name="mode"><option value="latest" ${f.mode==='latest'?'selected':''}>Последняя у каждого</option><option value="all" ${f.mode==='all'?'selected':''}>Все попытки</option></select></label>
      <label for="resultStatus">Статус<select id="resultStatus" name="status"><option value="">Все</option><option value="pending_review" ${f.status==='pending_review'?'selected':''}>Ожидает проверки</option><option value="graded" ${f.status==='graded'?'selected':''}>Проверено</option></select></label>
      <label for="resultSort">Сортировка<select id="resultSort" name="sort">${(current.teacher?[['name','По ФИО'],['date','Сначала новые'],['score','По результату']]:[['date','Сначала новые'],['score','По результату']]).map(([v,t])=>`<option value="${v}" ${v===f.sort?'selected':''}>${t}</option>`).join('')}</select></label><button class="primary" type="submit">Показать</button></form>`;
    current.root.innerHTML=`<div class="learning-page-heading"><div><h2>${current.teacher?'Результаты тестов':'Мои результаты'}</h2><p>${current.teacher?'Попытки студентов и ручная проверка':'Баллы, комментарии и история попыток'}</p></div></div>
      ${current.teacher?filters+rows:studentCatalog(current,`<details class="learning-attempt-filters"><summary>Фильтры попыток</summary>${filters}</details>${rows}`)}`;
    if(f.testId)await load(current);
  }
  async function load(current=state){
    if(!alive(current)||!current.filters.testId)return;
    const target=current.root.querySelector('#gradeRows');if(!target)return;
    const token=current.token={};
    memory.set(current.key,{testId:current.filters.testId,mode:current.filters.mode,sort:current.filters.sort});
    let data;
    try{
      data=await callFunction('getTestResults',{...current.filters,offset:current.offset});
    }catch(error){
      if(!current.teacher)throw error;
      if(alive(current)&&current.token===token)target.innerHTML='<p role="alert">Не удалось загрузить попытки по этому тесту.</p>'+button('Повторить','refresh');
      return;
    }
    if(!alive(current)||current.token!==token)return;
    current.data=data;
    const scale=data.scale,teacher=current.teacher;
    const noAttempts=teacher&&Number(current.catalog.find(test=>test.id===data.test.id)?.attempts)===0;
    const emptyMessage=data.summary.rows?'Нет записей на этой странице.':noAttempts?'По этому тесту пока нет попыток.':'Попыток с такими фильтрами нет.';
    target.innerHTML=`<div class="results-heading"><h3 id="resultsHeading" ${teacher?'':'class="results-sr-only"'}>${e(data.test.title)}</h3>${teacher?ActionMenu.render(button('Обновить','refresh')+button('Скачать Excel (.xlsx)','excel',data.summary.rows?'':'disabled')+button('Печать','print',data.summary.rows?'':'disabled'),'Действия с результатами'):''}</div>
      ${current.filters.studentId?`<p class="results-history-scope">История: ${e(current.historyName)} ${button('Все студенты','clear-history')}</p>`:''}
      <p class="results-summary">${teacher?`Студентов: <strong>${data.summary.students}</strong> · `:''}Попыток в списке: <strong>${data.summary.rows}</strong> · На проверке: <strong>${data.summary.pending}</strong></p>
      <p class="results-scale">${e(ResultsExport.scaleLabel(scale))}</p>
      ${teacher&&data.test.canSetScale?`<details id="resultScaleEditor"><summary>${scale?'Изменить шкалу 2–5':'Настроить шкалу 2–5'}</summary><p>Укажите минимальные проценты для оценок. Изменение пересчитает оценки всех попыток этого теста. Баллы и ручные проверки сохранятся.</p><form data-grade-form="scale" class="results-scale-form">${[['Three',3,scale?.min_three,50],['Four',4,scale?.min_four,70],['Five',5,scale?.min_five,85]].map(([id,mark,value,sample])=>`<label for="scale${id}">Оценка ${mark}, от %<input id="scale${id}" type="number" min="0" max="100" step="1" required value="${value??''}" placeholder="Например, ${sample}"></label>`).join('')}<button class="primary" type="submit">Сохранить шкалу</button></form></details>`:''}
      ${teacher?`<p class="results-caption">Выгрузка и печать доступны в меню «⋯» и включают весь список с выбранными фильтрами, а не только эту страницу. Время — Кызыл (UTC+7).</p>`:'<p class="results-caption">Время — Кызыл (UTC+7). Непроверенные ответы не получают итоговую оценку.</p>'}
      <div class="results-table-scroll" tabindex="0" role="region" aria-label="Таблица результатов"><table class="results-table"><caption class="results-sr-only">${e(data.test.title)} — ${teacher?'результаты студентов':'мои попытки'}</caption><thead><tr>${teacher?'<th scope="col">ФИО студента</th>':''}<th scope="col">Попытка</th><th scope="col">Баллы</th><th scope="col">Процент</th><th scope="col">Оценка</th><th scope="col">Статус</th><th scope="col">Сдано</th><th scope="col">Ответы</th></tr></thead><tbody>${data.rows.map(row=>`<tr data-result-id="${e(row.id)}">${teacher?`<th scope="row">${e(row.student_name)}</th>`:''}<${teacher?'td':'th scope="row"'} data-label="Попытка">${row.attempt_number} из ${row.attempt_count}</${teacher?'td':'th'}><td data-label="Баллы">${row.status==='graded'?`${row.score} / ${row.total}`:'—'}</td><td data-label="Процент">${percent(row)}</td><td data-label="Оценка" class="result-mark">${row.mark??'—'}</td><td data-label="Статус"><span class="result-state ${row.status==='pending_review'?'pending':''}">${row.status==='pending_review'?'Ожидает проверки':'Проверено'}</span></td><td data-label="Сдано">${e(date(row.submitted_at))}</td><td data-label="Ответы"><div class="results-row-actions">${button(teacher?(row.status==='pending_review'?'Проверить':'Открыть работу'):'Посмотреть','open',`data-id="${e(row.id)}"`)}${teacher?ActionMenu.render(button('История','history',`data-id="${e(row.id)}"`),'Действия с попыткой'):''}</div></td></tr>`).join('')||`<tr><td colspan="${teacher?8:7}" class="results-empty">${emptyMessage}</td></tr>`}</tbody></table></div>
      <div class="results-pagination">${button('← Назад','prev',current.offset?'':'disabled')}<span>Страница ${current.offset/50+1}</span>${button('Далее →','next',data.hasMore?'':'disabled')}</div>`;
  }
  function readFilters(current){
    const form=current.root.querySelector('#gradeFilters'),values=Object.fromEntries(new FormData(form));
    if(values.testId!==current.filters.testId){delete current.filters.studentId;current.historyName='';}
    current.filters={...current.filters,...values};current.offset=0;
  }
  async function open(node){
    const current=state,token=current.token={};node.disabled=true;showStatus('');
    try{
      const row=await callFunction('getResult',{resultId:node.dataset.id});if(!alive(current)||current.token!==token)return;current.result=row;
      const entry=[...current.root.querySelectorAll('[data-result-id]')].find(el=>el.dataset.resultId===node.dataset.id);
      if(!entry)return;
      current.root.querySelector('.learning-review-row')?.remove();
      const detail=`<div class="learning-review"><div class="results-heading"><h3>${e(current.teacher?row.studentName:row.title)}</h3>${button(current.teacher?'Закрыть проверку':'← К результатам','back')}</div>
      ${current.teacher?'':`<p class="meta">${e(row.teacherName)}</p>`}<p class="grade-status">${e(status(row))}</p><p class="meta">Сдано: ${e(date(row.submittedAt))}</p><form id="reviewForm" data-grade-form="review">
      ${row.questions.map((q,i)=>{
        const answer=q.type==='photo'?(q.photoUrl?`${materialLink(q.photoUrl,'Открыть фотоответ')}<img class="review-photo" src="${e(safeMaterialUrl(q.photoUrl))}" alt="Фотоответ на вопрос ${i+1}">`:'Фото не приложено'):
          e(q.type==='choice'?(q.options[q.answer]??'Нет ответа'):(q.answer||'Нет ответа'));
        return `<section class="item subject-section"><h3>${i+1}. ${e(q.text)}</h3><div class="review-answer">${answer}</div>${q.type==='choice'&&current.teacher?`<p>Правильный вариант: ${e(q.options[q.correct])}</p>`:''}${q.type!=='choice'&&current.teacher?`<label>Баллы (максимум 1)<select class="manual-score" data-index="${i}" required><option value="">Выберите оценку</option><option value="0" ${q.score===0?'selected':''}>0 — не зачтено</option><option value="1" ${q.score===1?'selected':''}>1 — зачтено</option></select></label>`:`<p>Баллы: ${q.score===null?'ожидает проверки':e(q.score)+' / 1'}</p>`}</section>`;
      }).join('')||'<p>Версия вопросов для старого результата не сохранилась.</p>'}
      ${current.teacher&&row.questions.some(q=>q.type!=='choice')?`<label for="reviewFeedback">Комментарий преподавателя</label><textarea id="reviewFeedback" maxlength="5000">${e(row.feedback)}</textarea><button class="primary" type="submit">Сохранить проверку</button>`:`<p class="review-answer">${e(row.feedback||'Комментариев пока нет.')}</p>`}</form>
      ${row.gradedAt?`<p class="meta">Проверено: ${e(date(row.gradedAt))}</p>`:''}${current.teacher&&row.reviews?.length?`<details><summary>История проверок</summary>${row.reviews.map(r=>`<p>${e(date(r.reviewed_at))}: ${r.score} / ${row.total} — ${e(r.feedback)}</p>`).join('')}</details>`:''}</div>`;
      entry.insertAdjacentHTML('afterend',`<tr class="learning-review-row"><td colspan="${current.teacher?8:7}">${detail}</td></tr>`);
      if(node.isConnected)current.root.querySelector('.learning-review [data-grade="back"]').focus();
    }finally{node.disabled=false;}
  }
  async function exportRows(current,kind){
    const filters={...current.filters},token=current.token;
    const data=await callFunction('exportTestResults',filters);
    if(!alive(current)||current.token!==token)throw new Error('Список изменился. Повторите выгрузку с текущими фильтрами.');
    if(!data.rows.length)throw new Error('В выбранном списке нет результатов.');
    if(kind==='excel')ResultsExport.download(data,filters);else await ResultsExport.print(data,filters);
  }
  async function action(name,node){
    const current=state;
    if(name==='retry'){
      pendingReview=current.review;
      pendingTest=current.filters.testId;
      return render(current.teacher?current.root.parentElement:current.root,current.teacher);
    }
    if(name==='create')return openTeacherTestCreation();
    if(name==='test'&&!current.teacher){
      const id=node.dataset.id;
      current.filters={...current.filters,testId:current.filters.testId===id?'':id,status:'',mode:'all'};
      current.result=null;
      current.offset=0;
      const drawing=draw(current);
      [...current.root.querySelectorAll('[data-grade="test"]')].find(b=>b.dataset.id===id)?.focus();
      return drawing;
    }
    if(name==='open')return open(node);
    if(name==='back'){
      const detail=node.closest('.learning-review-row'),trigger=detail.previousElementSibling?.querySelector('[data-grade="open"]');
      current.result=null;
      detail.remove();
      trigger?.focus();
      return;
    }
    if(name==='refresh')return load(current);
    if(name==='prev'||name==='next'){current.offset=Math.max(0,current.offset+(name==='next'?50:-50));return load(current);}
    if(name==='history'){
      const row=current.data.rows.find(r=>r.id===node.dataset.id);if(!row)return;
      current.filters={...current.filters,studentId:row.student_id,studentName:'',mode:'all',status:''};current.historyName=row.student_name;current.offset=0;return draw(current);
    }
    if(name==='clear-history'){delete current.filters.studentId;current.offset=0;return draw(current);}
    if(name==='excel'||name==='print')return exportRows(current,name);
  }
  document.addEventListener('change',event=>{
    if(!state?.root.contains(event.target))return;
    if(event.target.id==='resultSubject'&&!state.teacher){
      state.subject=event.target.value;
      if(state.subject&&!state.catalog.some(t=>t.id===state.filters.testId&&t.subject_id===state.subject)){
        state.filters.testId='';
        state.result=null;
      }
      state.offset=0;
      draw(state).catch(showError);
      state.root.querySelector('#resultSubject')?.focus();
    }else if(['resultTestSelect','resultStatus'].includes(event.target.id)){
      const field=event.target.id;
      readFilters(state);draw(state).catch(showError);
      state.root.querySelector('#'+field)?.focus();
    }
  });
  document.addEventListener('click',async event=>{
    const node=event.target.closest('[data-grade]');if(!node||node.disabled||!state?.root.contains(node))return;
    node.disabled=true;try{await action(node.dataset.grade,node);}catch(error){showError(error);}finally{node.disabled=false;}
  });
  document.addEventListener('submit',async event=>{
    const form=event.target.closest('[data-grade-form]');if(!form||!state?.root.contains(form))return;
    event.preventDefault();const node=form.querySelector('[type="submit"]');if(node.disabled)return;node.disabled=true;showStatus('');
    const current=state;
    try{
      if(form.dataset.gradeForm==='filter'){readFilters(current);await draw(current);}
      if(form.dataset.gradeForm==='scale'){
        await callFunction('saveTestGradingScale',{testId:current.filters.testId,revision:current.data.scale?.revision??-1,
          minThree:Number(form.querySelector('#scaleThree').value),minFour:Number(form.querySelector('#scaleFour').value),minFive:Number(form.querySelector('#scaleFive').value)});
        if(alive(current)&&form.isConnected){await load(current);Portal.toast('Шкала сохранена','Оценки пересчитаны.','success');}
      }
      if(form.dataset.gradeForm==='review'){
        const grades=Object.fromEntries([...form.querySelectorAll('.manual-score')].map(el=>[el.dataset.index,Number(el.value)]));
        await callFunction('reviewResult',{resultId:current.result.id,revision:current.result.reviewRevision,grades,feedback:form.querySelector('#reviewFeedback').value});
        if(alive(current)&&form.isConnected){await draw(current);Portal.toast('Проверка сохранена','','success');}
      }
    }catch(error){showError(error);}finally{node.disabled=false;}
  });
  function openTest(id){pendingReview=false;pendingTest=id;document.querySelector('.tabs [data-tab="journal"]')?.click();}
  function openReview(){pendingReview=true;pendingTest=null;document.querySelector('.tabs [data-tab="journal"]')?.click();}
  document.addEventListener('lms-live-update',event=>{const current=state;if(!current||!alive(current)||!event.detail.topics.some(t=>['resync','results','content'].includes(t)))return;
    if(current.result&&current.root.querySelector('#reviewForm')){
      Realtime.update('result-detail',current.root,()=>open({dataset:{id:current.result.id},disabled:false}));return;
    }
    Realtime.update('results',current.root,async()=>{
      const catalog=await callFunction('listResultTests');
      if(!alive(current))return;
      const changed=JSON.stringify(catalog)!==JSON.stringify(current.catalog);
      current.catalog=catalog;
      if(!catalog.some(t=>t.id===current.filters.testId))current.filters.testId='';
      if(current.subject&&!catalog.some(t=>t.subject_id===current.subject))current.subject='';
      if(changed)return draw(current);
      if(current.filters.testId)await load(current);
    });
  });
  return {render,openTest,openReview};
})();
