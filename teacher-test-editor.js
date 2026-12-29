const TeacherTestEditor = (() => {
  const drafts = new Map();
  const maxQuestions = 100;
  let active = null;
  const blankQuestion = () => ({ text: '', type: 'choice', options: ['', '', '', ''], correct: '1' });
  const keyFor = (uid, id, subjectId) => `lms-test-author-draft:v1:${uid}:${id || (subjectId ? 'subject:'+subjectId : 'new')}`;

  function read(key) {
    if (drafts.has(key)) return drafts.get(key);
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }

  function store(key, value) {
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
      drafts.delete(key);
      return true;
    } catch {
      if (value) drafts.set(key, value);
      return false;
    }
  }

  function snapshot(editor) {
    const form = editor.form;
    return {
      revision: editor.revision,
      title: form.elements.title.value,
      subjectId: form.elements.subjectId.value,
      timer: form.elements.timer.value,
      questions: [...form.querySelectorAll('.question-block')].map(block => ({
        text: block.querySelector('.q-text').value,
        type: block.querySelector('.q-type').value,
        options: [...block.querySelectorAll('.q-opt')].map(input => input.value),
        correct: block.querySelector('.q-correct').value,
      })),
    };
  }

  function showStatus(editor, message) {
    const status = editor.root.querySelector('[data-test-draft-status]');
    if (status.textContent !== message) status.textContent = message;
  }

  function persist(editor) {
    if (!editor.dirty) return true;
    const saved = store(editor.key, snapshot(editor));
    showStatus(editor, saved ? (editor.conflict ? 'Черновик сохранён. После его создания тест изменился на сервере.' : 'Черновик сохранён в этом браузере.') :
      'Не удалось сохранить черновик в браузере. Он доступен в этой вкладке до её закрытия.');
    return saved;
  }

  function beforeLeave() {
    if (!active) return true;
    if (active.saving) return false;
    if (!persist(active) && !confirm('Черновик доступен только в этой вкладке. Перейти в другой раздел?')) return false;
    active = null;
    return true;
  }

  window.addEventListener('beforeunload', event => {
    if (!active || persist(active)) return;
    event.preventDefault();
    event.returnValue = '';
  });

  const field = (id, label, element) => `<div class="form-group"><label for="${id}">${label}</label>${element}<small id="${id}-error" class="teacher-field-error" hidden></small></div>`;
  const input = (id, label, attrs) => field(id, label, `<input id="${id}" ${attrs}>`);

  function syncOptions(block) {
    const choice = block.querySelector('.q-type').value === 'choice';
    const options = block.querySelector('.q-options');
    options.hidden = !choice;
    for (const control of options.querySelectorAll('input')) {
      control.disabled = !choice;
      if (!choice) clearError(control);
    }
  }

  function addQuestion(editor, data = blankQuestion()) {
    const container = editor.form.querySelector('#questionsContainer');
    const number = container.children.length + 1;
    const id = `test-question-${number}`;
    const prompt = `Вопрос ${number}`;
    const block = document.createElement('fieldset');
    block.className = 'question-block';
    block.innerHTML = `<legend>${prompt}</legend>
      ${input(id+'-text', `${prompt}. Текст вопроса`, 'class="q-text" maxlength="2000" required')}
      ${field(id+'-type', `${prompt}. Тип ответа`, `<select id="${id}-type" class="q-type"><option value="choice">Варианты ответа</option><option value="text">Текстовый ответ</option><option value="photo">Фото-ответ</option></select>`)}
      <div class="q-options">${[1,2,3,4].map(position => input(`${id}-option-${position}`, `${prompt}. Вариант ${position}`, 'class="q-opt" maxlength="500" required')).join('')}
      ${input(id+'-correct', `${prompt}. Правильный вариант (1–4)`, 'class="q-correct" type="number" min="1" max="4" required')}</div>
      <button type="button" class="secondary" data-remove-question aria-label="Удалить вопрос ${number}">Удалить вопрос</button>`;
    block.querySelector('.q-text').value = data.text;
    block.querySelector('.q-type').value = data.type;
    block.querySelector('.q-correct').value = data.correct;
    block.querySelectorAll('.q-opt').forEach((el, i) => { el.value = data.options[i] ?? ''; });
    syncOptions(block);
    container.append(block);
    updateQuestionControls(editor.form);
    return block;
  }

  function updateQuestionControls(form) {
    const buttons = form.querySelectorAll('[data-remove-question]');
    for (const button of buttons) button.hidden = buttons.length === 1;
    form.querySelector('[data-last-question]').hidden = buttons.length !== 1;
    form.querySelector('[data-add-question]').disabled = buttons.length >= maxQuestions;
  }

  function clearError(control) {
    control.removeAttribute('aria-invalid');
    control.removeAttribute('aria-describedby');
    const message = document.getElementById(control.id+'-error');
    if (message) message.hidden = true;
  }

  function showError(control, text) {
    const message = document.getElementById(control.id+'-error');
    if (!message) return;
    message.textContent = text;
    message.hidden = false;
    control.setAttribute('aria-invalid', 'true');
    control.setAttribute('aria-describedby', message.id);
  }

  async function submit(editor, event) {
    event.preventDefault();
    if (editor.saving || auth.currentUser?.uid !== editor.uid) return;
    const data = snapshot(editor);
    const subject = editor.form.elements.subjectId;
    if (subject.selectedOptions[0]?.dataset.unavailable) {
      showError(subject, 'Выберите предмет, который вы ведёте, или оставьте поле пустым.');
      subject.focus();
      return;
    }
    const empty = [...editor.form.querySelectorAll('input[required]:not(:disabled):not([type="number"])')].find(field => !field.value.trim());
    if (empty) { showError(empty, 'Введите текст.'); empty.focus(); return; }
    const questions = data.questions.map(q => q.type === 'choice'
      ? { text: q.text, type: q.type, options: q.options, correct: Number(q.correct) - 1 }
      : { text: q.text, type: q.type });
    const payload = { title: data.title, timer: Number(data.timer), questions, subjectId: data.subjectId || null };
    if (editor.id) Object.assign(payload, { testId: editor.id, revision: data.revision });
    editor.saving = true;
    const submitButton = editor.form.querySelector('[type="submit"]');
    editor.form.elements.fields.disabled = true;
    submitButton.disabled = true;
    const alert = editor.form.querySelector('[data-test-save-error]');
    alert.hidden = true;
    try {
      await callFunction(editor.id ? 'editOwnTest' : 'createTest', payload);
    } catch (error) {
      editor.dirty = true;
      persist(editor);
      alert.textContent = error.code === 'conflict'
        ? 'Тест изменился на сервере. Чтобы открыть актуальную версию, сначала скопируйте нужные правки и удалите черновик.'
        : error.message;
      alert.hidden = false;
      alert.focus();
      return;
    } finally {
      editor.saving = false;
      editor.form.elements.fields.disabled = false;
      submitButton.disabled = false;
    }
    const removed = store(editor.key, null);
    if (!removed) drafts.set(editor.key, null);
    active = null;
    editor.onClose();
    Portal.toast('Тест сохранён', removed ? '' : 'Не удалось удалить локальную копию черновика.', 'success');
  }

  function open(root, id, subjects, test, onClose, presetSubject = null) {
    const uid = auth.currentUser.uid;
    const key = keyFor(uid, id, presetSubject?.id);
    const saved = read(key);
    const assigned = presetSubject?.id || test?.subject_id || '';
    const data = saved || { subjectId: assigned, title: test?.title || '', timer: String(test?.timer ?? 0), revision: test?.revision,
      questions: test?.questions.map(q => ({ ...blankQuestion(), ...q, correct: String((q.correct ?? 0) + 1) })) ?? [blankQuestion()] };
    root.innerHTML = `<h2>${id ? 'Редактировать тест' : 'Создать тест'}</h2>
      <p data-test-draft-status role="status">Черновик сохраняется в этом браузере.</p>
      <form class="learning-editor" id="teacherTestForm">
        <fieldset name="fields">
        ${field('testSubject','Предмет','<select id="testSubject" name="subjectId"></select>')}
        ${input('testTitle','Название теста','name="title" maxlength="200" required')}
        ${input('testTimer','Таймер (минуты, 0 = без таймера)','name="timer" type="number" min="0" max="1440" required')}
        <div id="questionsContainer"></div>
        <p class="hint" data-last-question>В тесте должен остаться хотя бы один вопрос.</p>
        <button type="button" class="secondary" data-add-question>+ Добавить вопрос</button>
        </fieldset>
        <p data-test-save-error role="alert" tabindex="-1" hidden></p>
        <div class="actions"><button type="submit" class="primary">Сохранить тест</button>
        <button type="button" class="secondary" data-close-test>К списку тестов</button>
        <button type="button" class="danger-button" data-delete-test-draft>Удалить черновик</button></div>
      </form>`;
    const form = root.querySelector('form');
    const editor = active = { root, form, uid, id, key, revision: data.revision, dirty: Boolean(saved), onClose, conflict: Boolean(saved && id && saved.revision !== test.revision) };
    const subject = form.elements.subjectId;
    subject.append(new Option('Без предмета', ''), ...subjects.filter(s => s.joined).map(s => new Option(s.title, s.id)));
    if (presetSubject) {
      subject.replaceChildren(new Option(presetSubject.title, presetSubject.id));
      subject.disabled = true;
    }
    if (!presetSubject && data.subjectId && ![...subject.options].some(o => o.value === data.subjectId)) {
      const unavailable = new Option('Предмет недоступен', data.subjectId);
      unavailable.dataset.unavailable = 'true';
      subject.append(unavailable);
    }
    subject.value = presetSubject?.id ?? data.subjectId;
    form.elements.title.value = data.title;
    form.elements.timer.value = data.timer;
    for (const question of data.questions) addQuestion(editor, question);
    const discard = form.querySelector('[data-delete-test-draft]');
    discard.disabled = !saved;
    if (saved) persist(editor);
    const changed = () => { editor.dirty = true; discard.disabled = false; persist(editor); };
    form.addEventListener('input', event => { clearError(event.target); changed(); });
    form.addEventListener('change', event => {
      clearError(event.target);
      if (event.target.matches('.q-type')) syncOptions(event.target.closest('.question-block'));
      changed();
    });
    form.addEventListener('invalid', event => showError(event.target, event.target.validationMessage), true);
    form.querySelector('[data-add-question]').onclick = () => {
      addQuestion(editor).querySelector('.q-text').focus();
      changed();
    };
    const questions = form.querySelector('#questionsContainer');
    questions.onclick = event => {
      const button = event.target.closest('[data-remove-question]');
      if (!button || questions.children.length <= 1) return;
      const index = [...questions.children].indexOf(button.closest('.question-block'));
      const data = snapshot(editor).questions;
      const question = data[index];
      const filled = question.text.trim() || question.options.some(option => option.trim()) || question.type !== 'choice' || question.correct !== '1';
      if (filled && !confirm('Удалить заполненный вопрос?')) return;
      data.splice(index, 1);
      questions.replaceChildren();
      for (const remaining of data) addQuestion(editor, remaining);
      questions.children[Math.min(index, data.length - 1)].querySelector('.q-text').focus();
      changed();
    };
    form.querySelector('[data-close-test]').onclick = () => { if (beforeLeave()) onClose(); };
    discard.onclick = () => {
      if (editor.saving || !confirm('Удалить несохранённый черновик теста?')) return;
      if (!store(key, null)) { showStatus(editor, 'Не удалось удалить сохранённую копию в браузере.'); return; }
      active = null;
      onClose();
    };
    form.onsubmit = event => submit(editor, event);
    form.elements.title.focus();
  }

  return { beforeLeave, open, hasDraft: (uid, id, subjectId) => Boolean(read(keyFor(uid,id,subjectId))) };
})();
