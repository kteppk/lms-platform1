const PlatformTools = (() => {
  const e = value => escapeHtml(value ?? '');
  const roles = {student:'Студент',curator:'Сапёр',teacher:'Преподаватель',admin:'Администратор'};
  const kinds = {account:'Аккаунт и вход',section:'Разделы',read:'Просмотры и выгрузки',change:'Изменения',denied:'Отказано в доступе'};
  const sections = {home:'Новости',subjects:'Предметы',lectures:'Материалы',tests:'Тесты',results:'Мои результаты',journal:'Результаты тестов',
    teachers:'Преподаватели',students:'Студенты',schedule:'Расписание',profile:'Мой профиль',accounts:'Админ панель',
    audit:'Журнал аудита',help:'Справочник','curator-chat':'Чат сапёров',survey:'Опрос','survey-results':'Ответы на опрос',inviters:'Приглашения',
    'manage-content':'Предметы и материалы'};
  const actions = {
    'auth:login':'Вход в аккаунт','auth:signup':'Регистрация','auth:logout':'Выход из аккаунта','auth:password':'Смена пароля',
    'auth:reset':'Восстановление пароля','auth:profile':'Изменение имени аккаунта','auth:delete':'Удаление аккаунта',
    'auth:createAccountRecovery':'Создание ссылки восстановления',permissionDenied:'Запрос отклонён по правам доступа',
    saveSubject:'Сохранение предмета',deleteSubject:'Архивирование предмета',requestSubjectJoin:'Заявка на вступление в предмет',
    reviewSubjectJoinRequest:'Решение по заявке на предмет',leaveSubject:'Отказ от преподавания предмета',getSubjectContent:'Просмотр материалов предмета',
    createMaterial:'Добавление материала',editMaterial:'Редактирование материала',deleteItem:'Удаление материала или архивирование теста',createTest:'Создание теста',
    startStudentTest:'Начало теста',submitStudentTest:'Сдача теста',reviewResult:'Проверка работы',
    getResult:'Просмотр работы',getTestResults:'Просмотр результатов теста',exportTestResults:'Выгрузка результатов теста',
    saveTestGradingScale:'Изменение шкалы оценок',listResults:'Просмотр попыток',
    saveScheduleCell:'Изменение пары в расписании',createScheduleGroup:'Добавление группы',deleteScheduleGroup:'Удаление группы',
    setScheduleEditor:'Назначение редактора расписания',saveGroupLessonTimes:'Обновление времени пар',
    previewScheduleImport:'Проверка файла расписания',applyScheduleImport:'Импорт расписания',exportSchedule:'Выгрузка расписания',
    saveNewsPost:'Публикация или редактирование новости',deleteNewsPost:'Удаление новости',setNewsLike:'Изменение реакции на новость',
    sendCuratorMessage:'Отправка сообщения в чат сапёров',editCuratorMessage:'Редактирование сообщения в чате',deleteCuratorMessage:'Удаление сообщения в чате',
    updateMyProfile:'Изменение профиля',saveMyEducation:'Изменение учебных данных',saveMyAvatar:'Изменение фотографии профиля',
    saveTeacherProfile:'Изменение профиля преподавателя',addTeacherDocument:'Добавление документа преподавателя',
    deleteTeacherDocument:'Удаление документа преподавателя',getTeacherProfile:'Просмотр профиля преподавателя',
    getDirectoryStudent:'Просмотр профиля студента',setAccountRole:'Изменение роли',listAccounts:'Просмотр списка аккаунтов',
    listDirectoryStudents:'Просмотр справочника студентов',searchPeople:'Поиск пользователя',getPerson:'Просмотр профиля пользователя',
    listStudents:'Просмотр списка студентов',listSubjectTeachers:'Просмотр преподавателей предмета',
    createUpload:'Подготовка загрузки файла',createAvatarUpload:'Подготовка загрузки фотографии',createProfileUpload:'Подготовка загрузки документа',
    removeAvatarUpload:'Удаление загруженной фотографии',removeProfileUpload:'Удаление загруженного документа',
    getMyEducation:'Просмотр учебных данных',getStudentAttempt:'Открытие попытки теста',listResultTests:'Просмотр списка тестов с результатами',
    listRoleChanges:'Просмотр истории ролей',listScheduleEditors:'Просмотр редакторов расписания',listScheduleEdits:'Просмотр истории правок расписания',
    getGroupLessonTimes:'Просмотр времени пар',saveSchedule:'Сохранение разового занятия',deleteSchedule:'Удаление разового занятия',
    readNotifications:'Чтение уведомлений',readAllNotifications:'Отметка уведомлений прочитанными',listNotificationSubscriptions:'Просмотр подписок',
    publishAnnouncement:'Публикация объявления',getLessonReminder:'Просмотр настроек напоминаний',setLessonReminder:'Настройка напоминаний о парах',
    savePushDevice:'Сохранение настроек уведомлений',removePushDevice:'Отключение уведомлений на устройстве',savePortalSettings:'Изменение настроек платформы',
    registrationStatistics:'Просмотр статистики регистраций',
    addNotificationSubscription:'Подписка на уведомления',removeNotificationSubscription:'Отписка от уведомлений',
    savePlatformSurvey:'Сохранение ответа на опрос',getMyPlatformSurvey:'Просмотр своего ответа',
    listPlatformSurvey:'Просмотр ответов на опрос',listPlatformAudit:'Просмотр журнала аудита',
    getPlatformInvite:'Открытие личного приглашения',listPlatformInviters:'Просмотр списка приглашений',
  };
  const time = new Intl.DateTimeFormat('ru-RU', {timeZone:'Asia/Krasnoyarsk',dateStyle:'short',timeStyle:'medium'});
  const surveyRatings = {overall:'Удобство платформы',navigation:'Поиск нужных разделов',mobile:'Работа с телефона'};
  const options = entries => Object.entries(entries).map(([value,label]) => `<option value="${e(value)}">${e(label)}</option>`).join('');
  const timeTag = iso => `<time datetime="${e(iso)}">${time.format(new Date(iso))}</time>`;
  function actionLabel(action) {
    if (action.startsWith('section:')) return `Переход в раздел «${sections[action.slice(8)] ?? action.slice(8)}»`;
    return actions[action] ?? action;
  }

  function listing(root, {title, filters, searchLabel, fetchPage, showRows}) {
    root.innerHTML = `<div class="page-heading"><h2>${title}</h2></div><form class="platform-filters" role="search">
      <label>${searchLabel}<input name="search" type="search" maxlength="120"></label>${filters}
      <button class="primary" type="submit">Найти</button></form>
      <p data-list-status role="status"></p><div data-platform-rows></div>
      <div class="actions" data-list-pagination hidden><button type="button" class="secondary">Назад</button><button type="button" class="secondary">Далее</button></div>`;
    const form = root.querySelector('form');
    const status = root.querySelector('[data-list-status]'), rows = root.querySelector('[data-platform-rows]');
    const pagination = root.querySelector('[data-list-pagination]'), [previous,next] = pagination.querySelectorAll('button');
    const submit = form.querySelector('[type="submit"]');
    let history = [null], page = 0, cursor = null, activeFilters = {};
    async function load(cursors, index, requestedFilters) {
      previous.disabled = next.disabled = submit.disabled = true;
      status.textContent = 'Загрузка…';
      try {
        const result = await fetchPage(requestedFilters,cursors[index],index);
        if (!root.isConnected) return;
        history = cursors;page = index;cursor = result.next;activeFilters = requestedFilters;
        rows.innerHTML = result.rows.length ? showRows(result.rows) : '<p class="empty-state">По этим условиям записей нет.</p>';
        pagination.hidden = page === 0 && cursor === null;
        status.textContent = '';
      } catch (error) { status.textContent = error.message; }
      finally { previous.disabled = page === 0;next.disabled = cursor === null;submit.disabled = false; }
    }
    form.onsubmit = event => {event.preventDefault();if(!submit.disabled)load([null],0,Object.fromEntries(new FormData(form)));};
    previous.onclick = () => load(history,page-1,activeFilters);
    next.onclick = () => load([...history.slice(0,page+1),cursor],page+1,activeFilters);
    return load(history,page,activeFilters);
  }

  function audit(root) {
    return listing(root,{
      title:'Журнал аудита',searchLabel:'ФИО или ID аккаунта',
      filters:`<label>Роль<select name="role"><option value="">Все роли</option>${options(roles)}</select></label>
        <label>Действие<select name="kind"><option value="">Все действия</option>${options(kinds)}</select></label>
        <label>С даты<input name="from" type="date"></label><label>По дату<input name="to" type="date"></label>`,
      fetchPage:(filters,before) => callFunction('listPlatformAudit',{...filters,before}),
      showRows:rows => `<div class="table-wrap audit-table"><table><caption>Время Кызыла</caption><thead><tr><th scope="col">Время</th><th scope="col">Пользователь</th><th scope="col">Действие</th></tr></thead><tbody>
        ${rows.map(row => `<tr><td>${timeTag(row.occurred_at)}</td><td><strong>${e(row.actor_name)}</strong><small>${e(roles[row.actor_role])}</small></td>
          <td>${e(actionLabel(row.action))}<small>${e(kinds[row.kind])}</small></td></tr>`).join('')}</tbody></table></div>`,
    });
  }

  function responses(root) {
    const {admin,...respondents} = roles;
    return listing(root,{
      title:'Ответы на опрос',searchLabel:'Поиск по ФИО или тексту ответа',
      filters:`<label>Роль<select name="role"><option value="">Все роли</option>${options(respondents)}</select></label>
        <label>Удобство платформы<select name="rating"><option value="">Любая оценка</option>${options({1:'1',2:'2',3:'3',4:'4',5:'5'})}</select></label>`,
      async fetchPage(filters,_cursor,page) {
        const result = await callFunction('listPlatformSurvey',{...filters,rating:filters.rating?Number(filters.rating):null,offset:page*25});
        return {...result,next:result.hasMore?page+1:null};
      },
      showRows:rows => rows.map(row => `<article class="item survey-response"><h3>${e(row.name)}</h3>
        <p class="meta">${e(roles[row.respondent_role])} · ${timeTag(row.submitted_at)}</p><dl>
        ${Object.entries(surveyRatings).map(([key,label])=>`<dt>${label}</dt><dd>${row[key]==null?'Без оценки':e(row[key])+' из 5'}</dd>`).join('')}
        ${row.difficulties?`<dt>Что было неудобно</dt><dd>${e(row.difficulties)}</dd>`:''}
        ${row.suggestions?`<dt>Что изменить или добавить</dt><dd>${e(row.suggestions)}</dd>`:''}</dl></article>`).join(''),
    });
  }

  async function survey(root) {
    root.innerHTML = `<h2>Опрос об удобстве платформы</h2><p class="section-lead">Опрос добровольный. Администрация увидит ваши ответы, ФИО и роль. Ответ можно изменить.</p>
      <p data-survey-status role="status">Загрузка…</p>`;
    const status = root.querySelector('[data-survey-status]');
    let result;
    try { result = await callFunction('getMyPlatformSurvey'); }
    catch (error) { status.textContent = error.message;return; }
    if (!root.isConnected) return;
    status.textContent = result?'Ответ уже сохранён.':'';
    const ratings = {1:'1 — очень неудобно',2:'2',3:'3',4:'4',5:'5 — очень удобно'};
    root.insertAdjacentHTML('beforeend',`<form class="platform-survey"><div class="field-grid">
      ${Object.entries(surveyRatings).map(([key,label])=>`<label>${label}<select name="${key}" ${key==='mobile'?'':'required'}>
        <option value="">${key==='mobile'?'Не пользуюсь с телефона':'Выберите оценку'}</option>${options(ratings)}</select></label>`).join('')}
      </div><label>Что было неудобно (необязательно)<textarea name="difficulties" maxlength="2000">${e(result?.difficulties)}</textarea></label>
      <label>Что стоит изменить или добавить (необязательно)<textarea name="suggestions" maxlength="2000">${e(result?.suggestions)}</textarea></label>
      <div class="actions"><button class="primary" type="submit">Сохранить ответ</button></div></form>`);
    const form = root.querySelector('form'), submit = form.querySelector('[type="submit"]');form.append(status);
    for (const key of Object.keys(surveyRatings)) form.elements[key].value = result?.[key] ?? '';
    form.onsubmit = async event => {
      event.preventDefault();if(submit.disabled)return;
      submit.disabled = true;status.textContent = '';
      const {overall,navigation,mobile,difficulties,suggestions} = Object.fromEntries(new FormData(form));
      try {
        await callFunction('savePlatformSurvey',{overall:Number(overall),navigation:Number(navigation),mobile:mobile?Number(mobile):null,difficulties,suggestions});
        status.textContent = 'Ответ сохранён. Спасибо!';
      } catch (error) { status.textContent = error.message; }
      finally { submit.disabled = false; }
    };
  }
  async function share() {
    const dialog = document.createElement('dialog');
    dialog.className = 'subscription-dialog invite-dialog';
    dialog.setAttribute('aria-labelledby','inviteTitle');
    dialog.innerHTML = `<div class="dialog-heading"><h2 id="inviteTitle">Поделиться платформой</h2>
      ${ActionMenu.icon('close','Закрыть приглашение','autofocus','ui-icon-button icon-close')}</div>
      <div data-invite-content><p role="status">Готовим приглашение…</p></div>`;
    document.body.append(dialog);
    dialog.querySelector('.icon-close').onclick = () => dialog.close();
    dialog.addEventListener('close',() => {
      dialog.remove();
      document.querySelector('header .profile-link')?.focus({preventScroll:true});
    },{once:true});
    dialog.showModal();
    const content = dialog.querySelector('[data-invite-content]');
    try {
      const data = await callFunction('getPlatformInvite',{},undefined,{fresh:true});
      if (!dialog.open) return;
      if (typeof data.code !== 'string' || !/^[a-f0-9]{32}$/.test(data.code)) throw Error('Не удалось открыть ссылку приглашения.');
      const url = new URL('./',location.href);
      url.searchParams.set('ref',data.code);
      content.innerHTML = `<p>Отправьте ссылку или QR-код. По ним сразу откроется регистрация на платформе.</p>
        <label>Ваша ссылка<input readonly type="url" value="${e(url.href)}"></label>
        <div class="actions invite-actions"><button class="primary" type="button" data-invite-copy>Скопировать ссылку</button>
          <button class="secondary" type="button" data-invite-share hidden>Поделиться</button></div>
        <div class="invite-qr" hidden><img width="222" height="222" alt="QR-код вашей ссылки приглашения">
          <a class="feedback-link" download="kteppk-invite.svg">Скачать QR-код</a></div>
        <p class="meta">Регистраций по вашей ссылке: <strong>${e(data.registrations)}</strong></p><p role="status"></p>`;
      const status = content.querySelector('[role="status"]'), field = content.querySelector('input');
      content.querySelector('[data-invite-copy]').onclick = async () => {
        try { await navigator.clipboard.writeText(url.href); status.textContent = 'Ссылка скопирована.'; }
        catch { field.focus(); field.select(); status.textContent = 'Скопируйте выделенную ссылку.'; }
      };
      const shareButton = content.querySelector('[data-invite-share]');
      if (navigator.share) {
        shareButton.hidden = false;
        shareButton.onclick = async () => {
          try { await navigator.share({title:'Учебная платформа КТЭиП ПК',url:url.href}); }
          catch (error) { if(error.name !== 'AbortError') status.textContent = 'Скопируйте ссылку, чтобы отправить её.'; }
        };
      }
      try {
        const {qrcode} = await import('./qrcode-generator.mjs?v=2.0.4');
        if (!dialog.open) return;
        const qr = qrcode(0,'M'); qr.addData(url.href); qr.make();
        const src = 'data:image/svg+xml,'+encodeURIComponent(qr.createSvgTag({cellSize:6,margin:24,scalable:true}));
        const container = content.querySelector('.invite-qr');
        container.querySelector('img').src = src;
        container.querySelector('a').href = src;
        container.hidden = false;
      } catch { status.textContent = 'QR-код не загрузился. Ссылка доступна для копирования.'; }
    } catch (error) { content.querySelector('[role="status"]').textContent = error.message; }
  }

  function inviters(root) {
    return listing(root,{
      title:'Приглашения на платформу',searchLabel:'Поиск по ФИО',filters:'',
      async fetchPage(filters,_cursor,page) {
        const result = await callFunction('listPlatformInviters',{...filters,offset:page*25},undefined,{fresh:true});
        return {...result,next:result.hasMore?page+1:null};
      },
      showRows:rows => `<div class="table-wrap audit-table"><table>
        <thead><tr><th scope="col">Кто приглашает</th><th scope="col">Регистраций</th><th scope="col">Последняя регистрация</th></tr></thead><tbody>
        ${rows.map(row=>`<tr><td><strong>${e(row.name)}</strong><small>${e(roles[row.role])}</small></td>
          <td>${e(row.registrations)}</td><td>${row.last_registration_at?timeTag(row.last_registration_at):'—'}</td></tr>`).join('')}
        </tbody></table></div>`,
    });
  }
  return {audit,survey,responses,share,inviters};
})();
