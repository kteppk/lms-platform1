const SubjectContent=(()=>{
  function teacherAvatar(name) {
    const initials = name.trim().split(/\s+/).slice(0, 2).map(part => [...part][0]).join('').toUpperCase();
    return `<span class="subject-avatar" aria-hidden="true">${escapeHtml(initials)}</span>`;
  }

  function attachmentActions(file) {
    return `<div class="subject-actions">
      ${file.viewUrl ? materialLink(file.viewUrl, file.mime === 'application/pdf' ? 'Открыть PDF' : 'Открыть видео') : ''}
      ${materialLink(file.downloadUrl, 'Скачать')}
    </div>`;
  }

  function editAttachments(files=[]){
    return `<section class="teacher-current-attachments" aria-label="Текущие вложения">
      <h3>Текущие вложения</h3>
      ${files.length?`<ul>${files.map((file,index)=>`<li><strong>${escapeHtml(file.name||'Вложение '+(index+1))}</strong>${attachmentActions(file)}</li>`).join('')}</ul>`:'<p>У материала пока нет файлов.</p>'}
      <p class="hint">Добавить файлы можно при публикации материала. Заменить вложения в опубликованном материале может администрация в разделе «Предметы и материалы».</p>
    </section>`;
  }

  function subjectSection(title, cards, emptyMessage) {
    return `<section class="subject-section"><h3>${escapeHtml(title)}</h3>
      ${cards.join('') || `<p>${escapeHtml(emptyMessage)}</p>`}</section>`;
  }

  function reviewCards(tests) {
    return tests.map(test => `<article class="item subject-card"><h4>${escapeHtml(test.title)}</h4><p class="meta">Вопросов: ${escapeHtml(test.questionCount)}</p></article>`).join('');
  }

  function chooser({subject,teachers}, open=teacher=>PageLinks.link({subjectId:subject.id,teacherId:teacher.id},'Выбрать')){
    return `<h2 class="subject-heading">${escapeHtml(subject.title)}</h2>
      <p class="subject-description">${escapeHtml(subject.description)}</p>
      <div class="actions">${PageLinks.copyButton({subjectId:subject.id})}</div>
      ${teachers.length?'<h3 style="margin:16px 0 12px">Выберите преподавателя</h3>':''}
      <div class="subjects-grid">${teachers.map(teacher=>`<article class="item subject-card">
        <div class="subject-heading">${teacherAvatar(teacher.name)}<h3>${escapeHtml(teacher.name)}</h3></div>
        <div class="actions">${open(teacher)}
        ${ActionMenu.render(`<button type="button" data-id="${escapeHtml(teacher.id)}" onclick="Portal.openTeacher(this.dataset.id)">О преподавателе</button>`,'Действия с преподавателем')}</div>
      </article>`).join('')||'<p>У этого предмета пока нет преподавателей.</p>'}</div>`;
  }

  function material(data){
    const description=data.kind==='books'?data.description:data.text;
    const subject=data.subject?PageLinks.link({subjectId:data.subject.id,teacherId:data.teacherId},data.subject.title):'';
    const files=data.attachments.map(file=>{
      const video=file.mime==='video/mp4'?safeMaterialUrl(file.viewUrl):'';
      return `<article class="item subject-card">${file.name?`<h3>${escapeHtml(file.name)}</h3>`:''}
        ${video?`<video class="subject-video" src="${escapeHtml(video)}" controls preload="none" aria-label="${escapeHtml(file.name||data.title)}"></video>`:''}
        ${attachmentActions(file)}</article>`;
    });
    return `<h2>${escapeHtml(data.title)}</h2><p class="meta">Преподаватель: ${escapeHtml(data.teacherName)}
      · ${escapeHtml(new Date(data.createdAt).toLocaleDateString('ru-RU'))}</p>
      ${subject?`<p>Предмет: ${subject}</p>`:''}${data.author?`<p>Автор: ${escapeHtml(data.author)}</p>`:''}
      <div class="actions">${PageLinks.copyButton({materialId:data.id})}</div>
      ${description?`<p class="subject-description subject-full-description">${escapeHtml(description)}</p>`:''}
      ${files.length?subjectSection('Вложения',files,''):''}`;
  }

  const materialPage=id=>id?PageLinks.link({materialId:id},'Открыть материал'):'';

  const fileFormats={
    'application/pdf':'PDF','video/mp4':'Видео',
    'application/msword':'DOC','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'DOCX',
    'application/vnd.ms-powerpoint':'PPT','application/vnd.openxmlformats-officedocument.presentationml.presentation':'PPTX',
    'text/html':'HTML',
  };
  function format(data,kind,showFileFormats=false){
    const mime=data.attachments?.map(file=>file.mime)||[];
    if(kind==='books')return 'PDF';
    const types=[];
    if(data.text)types.push('Лекция');
    if(showFileFormats){
      for(const type of new Set(mime.map(value=>Object.hasOwn(fileFormats,value)?fileFormats[value]:'Файл')))types.push(type);
      return types.join(' · ')||'Файл';
    }
    if(mime.includes('application/pdf'))types.push('PDF');
    if(mime.includes('video/mp4'))types.push('Видео');
    if(!types.length||mime.some(value=>value!=='application/pdf'&&value!=='video/mp4'))types.push('Файл');
    return types.join(' · ');
  }

  function render({subject,teacher,lectures,books,tests},testCards=reviewCards,publication='',ownPage=false){
    const materials=[...lectures.map(data=>({...data,kind:'lectures'})),...books.map(data=>({...data,kind:'books'}))]
      .sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
    const materialRows=materials.map(data=>`<article class="learning-row"><div>
      <h3>${escapeHtml(data.title)}</h3><p class="meta">${format(data,data.kind)}${data.author?' · '+escapeHtml(data.author):''}</p>
      </div><div class="actions">${materialPage(data.id)}</div></article>`).join('');
    const cards=ownPage?tests.map(test=>`<article class="learning-row"><div><h3>${escapeHtml(test.title)}</h3><p class="meta">Вопросов: ${escapeHtml(test.questionCount)}</p></div>
      <button type="button" class="secondary" data-id="${escapeHtml(test.id)}" onclick="Gradebook.openTest(this.dataset.id)">Результаты</button></article>`).join(''):testCards(tests);
    return `<section class="learning-subject">
      <div class="subject-heading learning-hero">${teacherAvatar(teacher.name)}<div><h2>${escapeHtml(subject.title)}</h2><p>${escapeHtml(teacher.name)}</p></div></div>
      ${subject.description?`<p class="subject-description subject-full-description">${escapeHtml(subject.description)}</p>`:''}
      <div class="actions"><button class="secondary" data-id="${escapeHtml(teacher.id)}" onclick="Portal.openTeacher(this.dataset.id)">О преподавателе</button>
      ${PageLinks.copyButton({subjectId:subject.id,teacherId:teacher.id},ownPage?'Поделиться со студентами':undefined)}</div>
      ${publication}
      <nav class="learning-section-switch" aria-label="Содержимое предмета">
        <button type="button" data-learning-tab="materials" aria-pressed="true">Материалы</button>
        <button type="button" data-learning-tab="tests" aria-pressed="false">Тесты</button>
      </nav>
      <div class="learning-list" data-learning-panel="materials">${materialRows||'<p class="empty-state">Материалов пока нет.</p>'}</div>
      <div class="learning-list" data-learning-panel="tests" hidden>${cards||'<p class="empty-state">Тестов пока нет.</p>'}</div>
      </section>`;
  }
  document.addEventListener('click',event=>{
    const tab=event.target.closest('[data-learning-tab]');
    if(!tab)return;
    const section=tab.closest('.learning-subject');
    for(const button of section.querySelectorAll('[data-learning-tab]'))button.setAttribute('aria-pressed',String(button===tab));
    for(const panel of section.querySelectorAll('[data-learning-panel]'))panel.hidden=panel.dataset.learningPanel!==tab.dataset.learningTab;
  });
  return {render,avatar:teacherAvatar,chooser,material,materialPage,format,editAttachments};
})();
