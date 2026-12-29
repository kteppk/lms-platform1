let currentTab = 'home';
let attempt = null;
let attemptTab = null;
let attemptSubject = null;
let subjectView = null;
let allSubjects = false;
const subjectCatalogState = { mine: { query: '', position: null }, all: { query: '', position: null } };
const mySubjects = subjects => subjects.filter(subject => subject.forMyGroup);
let startingTest = false;
let submitting = false;
let timerInterval;
let draftTimer;
let draftPromise = null;
const content = document.getElementById('content');

function switchTab(tab, button, keepSubject = false) {
  rememberSubjectCatalog();
  if (tab === 'subjects' && !keepSubject) {
    subjectView = null;
    allSubjects = false;
  }
  currentTab = tab;
  document.querySelectorAll('.tab-btn').forEach(item => item.classList.toggle('active', item === button));
  return render().catch(showError);
}

const studentSubjectRoute = () => subjectView || (allSubjects ? { section: 'subjects', catalog: 'all' } : null);
const attemptVisible = () => currentTab === attemptTab && attempt && (attemptTab !== 'subjects' ||
  attemptSubject?.subjectId === subjectView?.subjectId && attemptSubject?.teacherId === subjectView?.teacherId);

function showError(error) {
  showStatus(error.message);
}

async function render() {
  showStatus('');
  if (attemptVisible()) {
    if (attempt.result) renderResult(attempt.result);
    else renderTest();
    return;
  }

  if (await Portal.render(currentTab, content)) return;
  if (currentTab === 'results') { await Gradebook.render(content, false); return; }
  if (currentTab === 'lectures') { StudentMaterials.render(content, mySubjects); return; }

  if (currentTab === 'subjects') {
    rememberSubjectCatalog();
    const back = subjectView?.fromProfile ? 'К предметам преподавателя' : subjectView?.fromChooser ? 'К преподавателям' : allSubjects ? 'К каталогу' : 'К моим предметам';
    content.innerHTML = `${subjectView ?
      `<button type="button" class="tab-btn" onclick="backFromSubject()">← ${back}</button>` :
      `<div class="learning-page-heading"><h2>${allSubjects ? 'Все предметы' : 'Мои предметы'}</h2>
        ${allSubjects ? PageLinks.link({section:'subjects'},'← К моим предметам') : PageLinks.link({section:'subjects',catalog:'all'},'Все предметы')}</div>`}
      <div aria-live="polite">Загрузка…</div>`;
    const list = content.lastElementChild;
    try {
      await renderSubjectView(list);
    } catch (error) {
      if (list.isConnected) {
        list.textContent = '';
        showError(error);
      }
    }
    return;
  }

  if(currentTab!=='tests')return;
  content.innerHTML = '<h2 style="margin-bottom:16px">Доступные тесты</h2><div aria-live="polite">Загрузка…</div>';
  const list = content.lastElementChild;
  try {
    const tests = await callFunction('listStudentTests');
    if (list.isConnected) list.innerHTML = testCards(tests) || '<p class="empty-state">Пока нет доступных тестов.</p>';
  } catch {
    if (!list.isConnected) return;
    list.innerHTML = '<p role="alert">Не удалось загрузить тесты.</p><button type="button" class="secondary">Повторить</button>';
    list.querySelector('button').onclick = () => render().catch(showError);
  }
}

function testCards(tests) {
  return tests.map(test => `
    <div class="item subject-card">
      <h3>${escapeHtml(test.title)}</h3>
      <div class="meta">Преподаватель: ${escapeHtml(test.teacherName)} • ${test.questionCount} вопросов ${test.timer ? `• Таймер: ${test.timer} мин` : ''}</div>
      <button class="primary" data-id="${escapeHtml(test.id)}" onclick="startTest(this)">Пройти тест</button>
    </div>`).join('');
}

function rememberSubjectCatalog(openingCard=false) {
  const search=content.querySelector('#subjectSearch');
  const mode=search?.closest('[data-student-subject-catalog]')?.dataset.studentSubjectCatalog;
  if(!mode)return;
  const state=subjectCatalogState[mode];
  state.query=search.value;
  if(openingCard)state.position=window.scrollY;
}

async function renderSubjectView(list) {
  const selection = subjectView;
  if (!selection) {
    const subjects = await callFunction('listSubjects');
    if (!list.isConnected) return;
    const openButton=subject=>`<button class="primary" data-id="${escapeHtml(subject.id)}" onclick="openSubject(this)">Открыть предмет</button>`;
    const mode=allSubjects?'all':'mine';
    const state=subjectCatalogState[mode];
    list.dataset.studentSubjectCatalog=mode;
    list.innerHTML=AppConnection.note(subjects)+SubjectSearch.toolbar()+SubjectSearch.cards(
      allSubjects?subjects:mySubjects(subjects),openButton,true,
      allSubjects?'Предметов пока нет.':'Для вашей группы пока нет подтверждённых предметов.');
    list.querySelector('#subjectSearch').value=state.query;
    SubjectSearch.update(true);
    const position=state.position;
    state.position=null;
    if(position!==null)requestAnimationFrame(()=>{if(list.isConnected)window.scrollTo(0,position);});
    return;
  }

  if (selection.teacherId) {
    const page = await callFunction('getSubjectContent', {
      subjectId: selection.subjectId, teacherId: selection.teacherId
    });
    if (!list.isConnected) return;
    list.innerHTML = SubjectContent.render(page,testCards);
    return;
  }

  const { subject, teachers } = await callFunction('listSubjectTeachers', { subjectId: selection.subjectId });
  if (!list.isConnected) return;
  if (teachers.length === 1) {
    subjectView = { subjectId: subject.id, teacherId: teachers[0].id, fromChooser: false };
    Portal.address(subjectView,true);
    await render();
    return;
  }

  list.innerHTML = SubjectContent.chooser({subject,teachers},teacher=>
    `<button class="primary" data-id="${escapeHtml(teacher.id)}" onclick="chooseInstructor(this)">Выбрать</button>`);
}

function openSubject(button) {
  rememberSubjectCatalog(true);
  subjectView = { subjectId: button.dataset.id };
  render().catch(showError);
}

function chooseInstructor(button) {
  subjectView = { subjectId: subjectView.subjectId, teacherId: button.dataset.id, fromChooser: true };
  render().catch(showError);
}

function openInstructorSubject(subjectId,teacherId) {
  return openLinkedSubject({subjectId,teacherId,fromProfile:true});
}

function openLinkedSubject(route) {
  subjectView=route;
  return switchTab('subjects',document.querySelector('.tabs [data-tab="subjects"]'),true);
}

function openStudentSubjectCatalog(){
  subjectView=null;
  allSubjects=true;
  return switchTab('subjects',document.querySelector('.tabs [data-tab="subjects"]'),true);
}

function backFromSubject() {
  if(subjectView?.fromProfile){
    const {teacherId}=subjectView;
    subjectView=null;
    Portal.openTeacher(teacherId,true);
    return;
  }
  subjectView = subjectView?.fromChooser ? { subjectId: subjectView.subjectId } : null;
  render().catch(showError);
}

async function startTest(button) {
  if (attempt) {
    showStatus('Завершите текущую попытку, прежде чем начать другой тест.');
    return;
  }
  if (startingTest) return;
  const sourceTab = currentTab;
  const sourceSubject = subjectView;
  startingTest = true;
  button.disabled = true;
  showStatus('');
  try {
    const test = await callFunction('startStudentTest', { testId: button.dataset.id });
    await adoptAttempt(test, sourceTab, sourceSubject);
  } catch (error) {
    showError(error);
  } finally {
    startingTest = false;
    button.disabled = false;
  }
}

function sessionKey() { return 'lms-attempt-' + auth.currentUser.uid; }
function draftKey(id) { return sessionKey() + '-' + id; }
function draftStorage(){return AppConnection.draftStorage();}
function draftMessage(message) {
  const el = document.getElementById('draftStatus');
  if (el) el.textContent = message;
}
function cacheDraft(active) {
  try {
    if (active.dirty) draftStorage()?.setItem(draftKey(active.attemptId), JSON.stringify({ revision: active.revision, answers: active.answers }));
    else draftStorage()?.removeItem(draftKey(active.attemptId));
  } catch { draftMessage('Браузер не смог сохранить локальную копию. Дождитесь сохранения на сервере.'); }
}
function setAnswer(index, value) {
  if (!attempt || attempt.result || submitting) return;
  attempt.answers[index] = value;
  attempt.dirty = true;
  cacheDraft(attempt);
  draftMessage('Сохранение…');
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => saveDraftNow().catch(showError), 300);
}
async function saveDraftNow() {
  clearTimeout(draftTimer);
  if (draftPromise) await draftPromise;
  const active = attempt;
  if (!active || active.result || !active.dirty) return;
  draftPromise = (async () => {
    while (attempt === active && active.dirty && !active.result) {
      const answers = { ...active.answers };
      const response = await callFunction('saveStudentDraft', { attemptId: active.attemptId, revision: active.revision, answers });
      active.revision = response.revision;
      active.dirty = JSON.stringify(answers) !== JSON.stringify(active.answers);
      cacheDraft(active);
      draftMessage(active.dirty ? 'Сохранение…' : 'Ответы сохранены на сервере.');
    }
  })();
  try { await draftPromise; }
  catch (e) { draftMessage('Ответы не сохранены на сервере. Локальная копия остаётся в этом браузере.'); throw e; }
  finally { draftPromise = null; }
}
async function adoptAttempt(data, tab, selection) {
  clearInterval(timerInterval);
  attempt = { ...data, answers: data.answers ?? {}, pendingPhotos: new Map(), dirty: false,
    endsAt: data.remainingMs === null ? null : performance.now() + data.remainingMs };
  attemptTab = tab;
  attemptSubject = selection;
  subjectView = selection;
  let conflict = false;
  try {
    const local = JSON.parse(draftStorage()?.getItem(draftKey(data.attemptId)) || 'null');
    if (!data.result && local && (data.remainingMs === null || data.remainingMs > 0)) {
      if (local.revision === data.revision) { attempt.answers = local.answers; attempt.dirty = true; }
      else if (JSON.stringify(local.answers) !== JSON.stringify(data.answers)) conflict = true;
    }
    if (data.result) draftStorage()?.removeItem(draftKey(data.attemptId));
    sessionStorage.setItem(sessionKey(), JSON.stringify({ id: data.attemptId, tab, selection }));
  } catch { /* Server restoration still works when browser storage is disabled. */ }
  currentTab = tab;
  Portal.address(selection||{section:tab});
  document.querySelectorAll('.tabs .tab-btn').forEach(b => b.classList.toggle('active', b.getAttribute('onclick')?.includes("'" + tab + "'")));
  await render();
  if (conflict) showStatus('На сервере более новая версия ответов. Локальная копия сохранена; перед продолжением скачайте её для сверки.');
  if (attempt.dirty) saveDraftNow().catch(showError);
  if (!data.result && attempt.endsAt !== null) timerInterval = setInterval(updateTimer, 250);
  await refreshActiveAttempts();
}
async function resumeSavedAttempt(button) {
  button.disabled = true;
  try {
    if (attempt && !attempt.result) await saveDraftNow();
    const data = await callFunction('getStudentAttempt', { attemptId: button.dataset.id });
    const selection = data.subjectId ? { subjectId: data.subjectId, teacherId: data.teacherId, fromChooser: true } : null;
    await adoptAttempt(data, selection ? 'subjects' : 'tests', selection);
  } catch (e) { showError(e); } finally { button.disabled = false; }
}
async function refreshActiveAttempts() {
  const active = await callFunction('listActiveAttempts');
  const el = document.getElementById('resumeNotice');
  el.hidden = !active.length;
  el.innerHTML = `<p>Незавершённые работы</p>${active.map(a => `<button class="tab-btn" data-id="${escapeHtml(a.attemptId)}" onclick="resumeSavedAttempt(this)">Продолжить: ${escapeHtml(a.title)}</button>`).join('')}`;
}
function downloadLocalDraft() {
  const raw = draftStorage()?.getItem(draftKey(attempt.attemptId));
  if (!raw) { showStatus('Локальных несохранённых ответов нет.'); return; }
  const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = 'my-draft.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function initializeStudent(initialRoute) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(sessionKey()) || 'null');
    const sameAttemptPage = !initialRoute || saved?.tab === 'tests' && initialRoute.section === 'tests' ||
      Boolean(initialRoute.subjectId && saved?.selection?.subjectId === initialRoute.subjectId &&
        saved.selection.teacherId === initialRoute.teacherId);
    if (saved && sameAttemptPage) {
      const data = await callFunction('getStudentAttempt', { attemptId: saved.id });
      await adoptAttempt(data, saved.tab === 'subjects' ? 'subjects' : 'tests', saved.selection);
      return;
    }
  } catch { try { sessionStorage.removeItem(sessionKey()); } catch {} }
  if (initialRoute) {
    await Portal.openRoute(initialRoute,true);
    return refreshActiveAttempts().catch(showError);
  }
  await render();
  await refreshActiveAttempts();
}

function updateTimer() {
  const seconds = Math.max(0, Math.ceil((attempt.endsAt - performance.now()) / 1000));
  const timer = document.getElementById('timer');
  if (timer) {
    timer.textContent = `⏱ Осталось: ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }
  if (!seconds) {
    clearInterval(timerInterval);
    submitTest(true);
  }
}

function renderTest() {
  const questions = attempt.questions.map((question, index) => {
    let input;
    const saved = attempt.answers[index];
    if (question.type === 'choice') {
      input = question.options.map((option, choice) => `
        <label class="quiz-option">
          <input type="radio" name="q${index}" ${saved === choice ? 'checked' : ''} onchange="setAnswer(${index},${choice})">
          ${escapeHtml(option)}
        </label>`).join('');
    } else if (question.type === 'text') {
      input = `<textarea maxlength="5000" aria-label="Ответ ${index + 1}" style="width:100%;padding:10px;min-height:80px" oninput="setAnswer(${index},this.value)">${escapeHtml(saved)}</textarea>`;
    } else {
      input = `<input type="file" accept="image/*" aria-label="Фото ${index + 1}" onchange="uploadPhoto(${index}, this)">
        <small id="photo-status-${index}">${saved ? 'Фото загружено' : ''}</small>`;
    }
    return `<div class="item" style="margin:20px 0"><h4>${index + 1}. ${escapeHtml(question.text)}</h4>${input}</div>`;
  }).join('');

  content.innerHTML = `
    ${attempt.endsAt !== null ? '<div id="timer" class="timer"></div>' : ''}
    <h2>${escapeHtml(attempt.title)}</h2>
    <p id="draftStatus" role="status">${attempt.dirty ? 'Есть несохранённые изменения.' : 'Ответы сохранены на сервере.'}</p>
    <fieldset id="test-answers" style="border:0" ${submitting ? 'disabled' : ''}>${questions}</fieldset>
    <button id="submit-test" class="primary" onclick="submitTest()" ${submitting ? 'disabled' : ''}>Завершить тест</button>
    <button id="leave-test" class="tab-btn" onclick="returnToTests()" ${submitting ? 'disabled' : ''}>Сохранить и выйти</button>
    <button class="tab-btn" onclick="downloadLocalDraft()">Скачать локальный черновик</button>`;
  if (attempt.endsAt !== null) updateTimer();
}

async function uploadPhoto(index, input) {
  const file = input.files[0];
  if (!file) return;
  const active = attempt;
  const pending = Symbol();
  active.pendingPhotos.set(index, pending);
  document.getElementById('photo-status-' + index).textContent = 'Загрузка…';
  try {
    const path = await uploadAttachment('photo', file, { attemptId: active.attemptId });
    if (active.pendingPhotos.get(index) === pending) {
      if (attempt === active) setAnswer(index, path);
      const status = document.getElementById('photo-status-' + index);
      if (attempt === active && status) status.textContent = 'Фото загружено';
    }
  } catch (error) {
    if (attempt === active && active.pendingPhotos.get(index) === pending) {
      input.value = '';
      const status = document.getElementById('photo-status-' + index);
      if (status) status.textContent = '';
      showStatus('Не удалось загрузить фото. ' + error.message);
    }
  } finally {
    if (active.pendingPhotos.get(index) === pending) active.pendingPhotos.delete(index);
  }
}

function toggleTestControls(disabled) {
  for (const id of ['test-answers', 'submit-test', 'leave-test']) {
    const element = document.getElementById(id);
    if (element) element.disabled = disabled;
  }
}

async function submitTest(timedOut = false) {
  if (!attempt || attempt.result || submitting) return;
  if (!timedOut && attempt.pendingPhotos.size) {
    showStatus('Дождитесь загрузки фото.');
    return;
  }
  submitting = true;
  toggleTestControls(true);
  showStatus('');
  try {
    try { await saveDraftNow(); } catch (error) { if (!timedOut || error.code !== 'deadline-exceeded') throw error; }
    attempt.result = await callFunction('submitStudentTest', {
      attemptId: attempt.attemptId,
      answers: { ...attempt.answers }, revision: attempt.revision
    });
    attempt.dirty = false;
    cacheDraft(attempt);
    clearInterval(timerInterval);
    if (currentTab === attemptTab) renderResult(attempt.result);
    await refreshActiveAttempts();
  } catch (error) {
    showError(error);
  } finally {
    submitting = false;
    toggleTestControls(false);
  }
}

function renderResult({ score, total, percentage, status, feedback }) {
  const pending = status === 'pending_review';
  content.innerHTML = `
    <div class="result">
      <h2>${pending ? 'Работа отправлена' : `Результат: ${score} из ${total} (${percentage}%)`}</h2>
      <p>${pending ? 'Ожидает проверки преподавателем. Итог появится в разделе «Мои результаты».' : 'Результат сохранён. Все попытки и комментарии доступны в разделе «Мои результаты».'}</p>
      ${feedback ? `<p class="review-answer">${escapeHtml(feedback)}</p>` : ''}
      <button class="primary" onclick="returnToTests()" style="margin-top:16px">
        ${attemptTab === 'subjects' ? testReturnLabel() : 'Вернуться к тестам'}
      </button>
    </div>`;
}

function testReturnLabel() {
  return attemptTab === 'subjects' ? 'К материалам предмета' : 'К списку тестов';
}

async function returnToTests() {
  if (attempt && !attempt.result) {
    if (attempt.pendingPhotos.size) { showStatus('Дождитесь загрузки фото.'); return; }
    try { await saveDraftNow(); } catch (e) { showError(e); return; }
  }
  clearInterval(timerInterval);
  attempt = null;
  attemptTab = null;
  attemptSubject = null;
  try { sessionStorage.removeItem(sessionKey()); } catch {}
  await render().catch(showError);
  await refreshActiveAttempts().catch(showError);
}

watchCabinet('student', initializeStudent);
document.addEventListener('lms-live-update',event=>{
  const changed=event.detail.topics;if(!changed.some(t=>['resync','content','results','people'].includes(t)))return;
  if(attemptVisible()){
    if(attempt.result&&changed.some(t=>['resync','results'].includes(t))){const active=attempt;
      callFunction('getStudentAttempt',{attemptId:active.attemptId}).then(data=>{if(attempt===active&&currentTab===attemptTab&&data.result){active.result=data.result;renderResult(data.result);}}).catch(()=>{});
    }return;
  }
  const tab=currentTab;if(['subjects','lectures','tests'].includes(tab))Realtime.update('student-learning',content,()=>currentTab===tab&&!attemptVisible()?render():undefined);
});
