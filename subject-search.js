const SubjectSearch=(()=>{
  const e=v=>escapeHtml(v),normalize=v=>v.normalize('NFC').toLocaleLowerCase('ru').replace(/ё/g,'е').trim();
  function toolbar(){return '<div class="subject-search"><label for="subjectSearch">Найти предмет</label><input type="search" id="subjectSearch" autocomplete="off" placeholder="Название или описание"><p id="subjectSearchStatus" role="status" aria-live="polite"></p></div>';}
  function attrs(s){return `data-subject-search="${e(normalize(s.title+' '+s.description))}"`;}
  function catalog(subjects,openButton,showTeacherCount=true){
    return toolbar()+cards(subjects,openButton,showTeacherCount);
  }
  function cards(subjects,openButton,showTeacherCount=true,emptyMessage='Предметов пока нет.'){
    return `<div class="subjects-grid">${subjects.map(subject=>`
      <article class="item subject-card" ${attrs(subject)}>
        <h3>${e(subject.title)}</h3>
        <p class="subject-description subject-preview">${e(subject.description)}</p>
        ${showTeacherCount?`<p class="meta">Преподавателей: ${e(subject.teacherCount)}</p>`:''}
        ${openButton(subject)}
      </article>`).join('')||`<p>${e(emptyMessage)}</p>`}</div>`;
  }
  function update(revealMatches=false){
    const input=document.getElementById('subjectSearch');if(!input)return;
    const words=normalize(input.value).split(/\s+/u).filter(Boolean),cards=[...document.querySelectorAll('[data-subject-search]')];let visible=0;
    for(const card of cards){card.hidden=!words.every(w=>card.dataset.subjectSearch.includes(w));if(!card.hidden)visible++;}
    for(const count of document.querySelectorAll('[data-subject-count]')){
      const value=String(count.closest('.subject-section').querySelectorAll('[data-subject-search]:not([hidden])').length);
      if(count.textContent!==value)count.textContent=value;
    }
    const disclosure=document.getElementById('otherGroupSubjects')||document.querySelector('[data-subject-disclosure]');
    if(revealMatches&&disclosure){
      if(words.length){
        disclosure.dataset.beforeSearch??=String(disclosure.open);
        if(disclosure.querySelector('[data-subject-search]:not([hidden])'))disclosure.open=true;
      }else if(disclosure.dataset.beforeSearch!==undefined){
        disclosure.open=disclosure.dataset.beforeSearch==='true';
        delete disclosure.dataset.beforeSearch;
      }
    }
    document.getElementById('subjectSearchStatus').textContent=words.length?(visible?'Найдено предметов: '+visible:'Ничего не найдено. Попробуйте другое название.'):
      document.querySelector('[data-subject-catalog-total]')?'':'Всего предметов: '+cards.length;
    previews();
  }
  function previews(){for(const p of document.querySelectorAll('.subject-preview'))if(p.clientHeight)p.classList.toggle('is-truncated',p.scrollHeight>p.clientHeight+1);}
  window.addEventListener('resize',previews);
  document.addEventListener('input',event=>{if(event.target.id==='subjectSearch')update(true);});
  return {toolbar,attrs,catalog,cards,update};
})();
