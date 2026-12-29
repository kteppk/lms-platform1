const EducationProfile=(()=>{
 const e=v=>escapeHtml(v??'');
 const date=v=>v?new Date(v+'T12:00:00Z').toLocaleDateString('ru-RU',{timeZone:'UTC'}):'Не указана';
 function age(birth){if(!birth)return null;const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Krasnoyarsk',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),[y,m,d]=today.split('-').map(Number),[by,bm,bd]=birth.split('-').map(Number);return y-by-(m<bm||(m===bm&&d<bd)?1:0);}
 function ageLabel(n){if(n==null)return 'Не указан';const a=n%100,b=n%10;return n+' '+(a>=11&&a<=14?'лет':b===1?'год':b>=2&&b<=4?'года':'лет');}
 async function render(root){
  root.innerHTML='<p role="status">Загрузка учебных данных…</p>';
  const {profile,groups}=await callFunction('getMyEducation');
  if(!root.isConnected)return;
  let own=profile;
  root.innerHTML=`<h3 id="educationHeading">Обучение</h3>
    <dl class="person-facts" data-education-overview>
      <div><dt>Специальность</dt><dd data-education-specialty></dd></div>
      <div><dt>Курс</dt><dd data-education-course></dd></div>
      <div><dt>Группа</dt><dd class="student-profile-group"><strong data-education-group></strong>
        <button type="button" class="secondary" data-own-group hidden>Расписание моей группы</button>
        <span class="hint" data-education-no-schedule hidden>Для этой группы расписание пока недоступно.</span>
      </dd></div>
    </dl>
    <details class="education-details"><summary>Подробные данные</summary>
      <dl class="person-facts"><div><dt>Дата поступления</dt><dd data-education-enrolled></dd></div><div><dt>Дата рождения</dt><dd data-education-birth></dd></div></dl>
      <p class="hint">Точная дата рождения доступна вам и администрации.</p>
    </details>
    <details class="education-editor"><summary>Изменить учебные данные</summary>
      <form data-education-form>
        <div class="field-grid">
          <div>
            <label for="educationGroup">Группа<select id="educationGroup" aria-describedby="educationGroupHint">
              <option value="">Не выбрана</option>
              ${groups.map(g=>`<option value="${e(g.id)}" ${g.id===own.groupId?'selected':''}>${e(g.name)}</option>`).join('')}
            </select></label>
            <p class="hint" id="educationGroupHint">Если номер группы взят из списка техникума, исправить его в списке может учебная часть.</p>
          </div>
          <label for="educationCourse">Курс<input id="educationCourse" type="number" min="1" max="6" value="${e(own.course)}"></label>
        </div>
        <label for="educationSpecialty">Специальность<input id="educationSpecialty" maxlength="200" value="${e(own.specialty)}"></label>
        <div class="field-grid">
          <label for="educationEnrolled">Дата поступления<input id="educationEnrolled" type="date" value="${e(own.enrolledOn)}"></label>
          <label for="educationBirth">Дата рождения<input id="educationBirth" type="date" aria-describedby="educationBirthHint" value="${e(own.birthDate)}" max="${new Date().toISOString().slice(0,10)}"></label>
        </div>
        <p class="hint" id="educationBirthHint">Точная дата рождения доступна вам и администрации.</p>
        <p>Возраст сейчас: <strong data-own-age>${e(ageLabel(age(own.birthDate)))}</strong></p>
        <p data-education-status role="status"></p>
        <button type="submit" class="primary">Сохранить учебные данные</button>
      </form>
    </details>`;
  root.setAttribute('aria-labelledby','educationHeading');
  const schedule=root.querySelector('[data-own-group]');
  const normalize=value=>value.trim().toLocaleLowerCase('ru').replace(/\s+/gu,'');
  const overview=()=>{
   const linked=groups.find(group=>group.id===own.groupId);
   const name=own.groupName||linked?.name||'';
   const matches=groups.filter(group=>normalize(group.name)===normalize(name));
   const group=matches.includes(linked)?linked:matches.length===1?matches[0]:null;
   root.querySelector('[data-education-specialty]').textContent=own.specialty||'Не указана';
   root.querySelector('[data-education-course]').textContent=own.course??'Не указан';
   root.querySelector('[data-education-group]').textContent=name||'Не выбрана';
   root.querySelector('[data-education-enrolled]').textContent=date(own.enrolledOn);
   root.querySelector('[data-education-birth]').textContent=date(own.birthDate);
   root.querySelector('[data-education-no-schedule]').hidden=!name||Boolean(group);
   schedule.dataset.groupId=group?.id??'';
   schedule.hidden=!group;
  };
  overview();
  schedule.onclick=()=>{if(schedule.dataset.groupId){Schedule.selectGroup(schedule.dataset.groupId);Portal.navigate('schedule');}};
  root.querySelector('#educationGroup').onchange=event=>{const g=groups.find(g=>g.id===event.target.value);if(g){root.querySelector('#educationSpecialty').value=g.program||'';root.querySelector('#educationCourse').value=/^[1-6]$/.test(g.course)?g.course:'';}};
  const update=()=>{const el=root.querySelector('[data-own-age]');if(el)el.textContent=ageLabel(age(root.querySelector('#educationBirth').value));};root.querySelector('#educationBirth').oninput=update;
  root.querySelector('form').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('button'),get=id=>root.querySelector('#'+id).value;if(button.disabled)return;button.disabled=true;
   const complete=Portal.saveButton(button);
   try{own=await callFunction('saveMyEducation',{revision:own.revision,groupId:get('educationGroup')||null,specialty:get('educationSpecialty'),course:get('educationCourse')?Number(get('educationCourse')):null,enrolledOn:get('educationEnrolled')||null,birthDate:get('educationBirth')||null});complete(true);form.querySelector('[data-education-status]').textContent='Учебные данные сохранены.';update();overview();Portal.toast('Профиль сохранён','','success');}catch(error){complete(false);form.querySelector('[data-education-status]').textContent=error.message;}finally{button.disabled=false;}
  };
 }
 setInterval(()=>{document.querySelectorAll('[data-own-age]').forEach(n=>{const birth=n.closest('form')?.querySelector('#educationBirth')?.value;n.textContent=ageLabel(age(birth));});},60000);
 return {render};
})();
