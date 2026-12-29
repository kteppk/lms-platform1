const LearningAdmin=(()=>{
  const e=value=>escapeHtml(value??'');
  const fold=value=>value.toLocaleLowerCase('ru-RU').replaceAll('ё','е');

  function editor(kind,data,onSaved){
    const isSubject=kind==='subject';
    const isBook=data.kind==='books';
    const label=isSubject?'Описание предмета':isBook?'Описание':'Текст материала';
    const nameLimit=isSubject?200:300,bodyLimit=isSubject?1000:100000;
    const dialog=document.createElement('dialog');
    dialog.className='subscription-dialog learning-editor';
    dialog.setAttribute('aria-labelledby','learningEditorTitle');
    dialog.innerHTML=`<div class="dialog-heading">
      <h2 id="learningEditorTitle">${isSubject?'Редактировать предмет':'Редактировать материал'}</h2>
      ${ActionMenu.icon('close','Закрыть редактор','data-learning-close','ui-icon-button icon-close')}
      </div><form><fieldset class="learning-fields">
        <label>Название<input name="title" required maxlength="${nameLimit}" value="${e(data.title)}"></label>
        <label>${label}<textarea name="body" maxlength="${bodyLimit}" rows="6">${e(data.description??data.text)}</textarea></label>
        ${isBook?`<label>Автор<input name="author" maxlength="300" value="${e(data.author)}"></label>`:''}
        ${isSubject?'':`<fieldset><legend>Вложения</legend>
          ${data.editFiles.map((filename,index)=>`<label class="check-label"><input type="checkbox" name="keep" value="${index}" checked> Сохранить ${e(filename)}</label>`).join('')}
          <label>Добавить файлы<input name="files" type="file" ${isBook?'accept=".pdf"':'multiple accept=".pdf,.doc,.docx,.ppt,.pptx,.mp4,.html"'}></label>
        </fieldset>`}
        <button type="submit" class="primary">Сохранить изменения</button>
      </fieldset><p data-learning-status role="status"></p></form>`;
    document.body.append(dialog);
    const close=dialog.querySelector('[data-learning-close]'),form=dialog.querySelector('form');
    const fields=form.firstElementChild,status=form.querySelector('[data-learning-status]');
    close.onclick=()=>dialog.close();
    dialog.addEventListener('cancel',event=>{if(fields.disabled)event.preventDefault();});
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    form.onsubmit=async event=>{
      event.preventDefault();
      if(fields.disabled)return;
      const values=new FormData(form),title=values.get('title'),body=values.get('body');
      const revision=data.revision,newFiles=[];
      fields.disabled=close.disabled=true;status.textContent='Сохраняем…';
      try {
        if(isSubject)await callFunction('saveSubject',{subjectId:data.id,title,description:body,revision});
        else {
          const keepFiles=values.getAll('keep').map(Number),files=[...form.elements.files.files];
          if(keepFiles.length+files.length>(isBook?1:20))throw Error(isBook?'Оставьте только один PDF.':'Можно сохранить до 20 вложений.');
          for(const file of files){
            status.textContent='Загружаем '+file.name+'…';
            const path=await uploadAttachment(data.kind,file,{materialId:data.id,revision},'createMaterialEditUpload');
            newFiles.push({path,name:file.name});
          }
          status.textContent='Сохраняем…';
          await callFunction('editMaterial',{materialId:data.id,revision,title,body,author:values.get('author'),keepFiles,newFiles});
        }
      }catch(error){
        if(newFiles.length)await callFunction('discardMaterialEditUploads',{
          materialId:data.id,kind:data.kind,paths:newFiles.map(file=>file.path)
        }).catch(()=>{});
        status.textContent=error.message;
        return;
      }finally{fields.disabled=close.disabled=false;}
      dialog.close();
      Portal.toast(isSubject?'Предмет изменён':'Материал изменён','','success');
      await onSaved();
    };
    dialog.showModal();
  }

  async function render(root){
    root.innerHTML=`<h2>Предметы и материалы</h2>
      <div class="actions" role="group" aria-label="Тип контента">
        <button type="button" class="secondary" data-learning-view="subject" aria-pressed="true">Предметы</button>
        <button type="button" class="secondary" data-learning-view="material" aria-pressed="false">Материалы</button>
      </div>
      <form class="platform-filters" role="search">
        <label>Поиск по названию<input name="search" type="search" maxlength="120"></label>
        <label data-learning-filter hidden>Предмет<select name="subject"><option value="">Все предметы</option></select></label>
        <button type="submit" class="primary">Найти</button>
      </form>
      <p data-learning-status role="status"></p><div data-learning-list></div>
      <div class="actions" data-learning-pagination hidden>
        <button type="button" class="secondary" data-learning-offset="-25">Назад</button>
        <button type="button" class="secondary" data-learning-offset="25">Далее</button>
      </div>`;
    const form=root.querySelector('form'),list=root.querySelector('[data-learning-list]');
    const status=root.querySelector('[data-learning-status]'),pagination=root.querySelector('[data-learning-pagination]');
    const viewButtons=[...root.querySelectorAll('[data-learning-view]')];
    let view='subject',offset=0,revision=0,rows=[],subjects=[];

    function card(item){
      const subtitle=view==='subject'?`<p class="meta">Преподавателей: ${e(item.teacherCount)}</p>`:
        `<p class="meta">${e(item.teacher_name)} · ${e(subjects.find(s=>s.id===item.subject_id)?.title||(item.subject_id?'Архивный предмет':'Без предмета'))}</p>`;
      const route=view==='subject'?{subjectId:item.id}:{materialId:item.id};
      return `<article class="item" data-learning-id="${e(item.id)}">
        <h3>${e(item.title)}</h3>${subtitle}
        <div class="actions">${PageLinks.link(route,'Открыть')}
          <button type="button" class="secondary" data-learning-edit>Редактировать</button>
          <button type="button" class="danger-button" data-learning-delete>Удалить</button>
        </div></article>`;
    }

    async function load(){
      const request=++revision,search=form.elements.search.value.trim(),subjectId=form.elements.subject.value;
      const filter=root.querySelector('[data-learning-filter]');
      filter.hidden=view==='subject';pagination.hidden=true;
      list.textContent='';status.textContent='Загрузка…';
      try{
        const refreshed=await callFunction('listSubjects',{},undefined,{fresh:true});
        if(!root.isConnected||request!==revision)return;
        subjects=refreshed;
        form.elements.subject.replaceChildren(new Option('Все предметы',''),...subjects.map(s=>new Option(s.title,s.id)));
        form.elements.subject.value=subjects.some(s=>s.id===subjectId)?subjectId:'';
        let hasMore=false;
        if(view==='subject')rows=subjects.filter(subject=>fold(subject.title).includes(fold(search)));
        else{
          const result=await callFunction('listManagedMaterials',{search,subjectId:form.elements.subject.value,offset},undefined,{fresh:true});
          if(!root.isConnected||request!==revision)return;
          rows=result.rows;hasMore=result.hasMore;
        }
        status.textContent='';
        list.innerHTML=rows.map(card).join('')||'<p class="empty-state">Записей не найдено.</p>';
        pagination.hidden=view==='subject'||(!offset&&!hasMore);
        pagination.querySelector('[data-learning-offset="-25"]').disabled=!offset;
        pagination.querySelector('[data-learning-offset="25"]').disabled=!hasMore;
      }catch(error){if(request===revision&&root.isConnected)status.textContent=error.message;}
    }

    for(const button of viewButtons)button.onclick=()=>{
      view=button.dataset.learningView;offset=0;
      for(const item of viewButtons)item.setAttribute('aria-pressed',String(item===button));
      void load();
    };
    form.onsubmit=event=>{event.preventDefault();offset=0;void load();};
    form.elements.subject.onchange=()=>{offset=0;void load();};
    pagination.onclick=event=>{
      const button=event.target.closest('[data-learning-offset]');
      if(button&&!button.disabled){offset=Math.max(0,offset+Number(button.dataset.learningOffset));void load();}
    };
    list.onclick=async event=>{
      const control=event.target.closest('[data-learning-edit],[data-learning-delete]');
      if(!control||control.disabled)return;
      const item=rows.find(row=>row.id===control.closest('[data-learning-id]').dataset.learningId);
      if(!item)return;
      const kind=view;
      control.disabled=true;
      try{
        if(control.hasAttribute('data-learning-edit')){
          const data=kind==='subject'?item:await callFunction('getMaterial',{materialId:item.id},undefined,{fresh:true});
          if(control.isConnected)editor(kind,data,()=>root.isConnected&&load());
          return;
        }
        const question=kind==='subject'?`Убрать предмет «${item.title}» из каталога? Материалы и результаты сохранятся.`:
          `Удалить материал «${item.title}»?`;
        if(!confirm(question))return;
        if(kind==='subject')await callFunction('deleteSubject',{subjectId:item.id,revision:item.revision});
        else await callFunction('deleteItem',{kind:item.kind,id:item.id,revision:item.revision});
        Portal.toast(kind==='subject'?'Предмет убран из каталога':'Материал удалён','','success');
        if(root.isConnected)await load();
      }catch(error){if(root.isConnected)status.textContent=error.message;}
      finally{control.disabled=false;}
    };
    await load();
  }

  return {render};
})();
