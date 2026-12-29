// Only loaded by the teacher cabinet.
const TeacherEdits = (() => {
  const forms = new WeakMap();
  const historyKey = 'lmsTeacherEntry';
  let position = history.state?.[historyKey] ?? 0;
  let restoring = null, question = null;
  history.replaceState({ ...history.state, [historyKey]: position }, '');

  function snapshot(form) {
    return JSON.stringify([...form.elements].filter(field => field.matches('input, textarea, select')).map(field => {
      if (field.type === 'file') return [...field.files].map(file => [file.name, file.size, file.lastModified]);
      if (field.type === 'checkbox' || field.type === 'radio') return field.checked;
      return field.value;
    }));
  }

  function track(form, options = {}) {
    const state = { baseline: snapshot(form), saving: false, ...options };
    forms.set(form, state);
    form.dataset.teacherEdit = '';
    const change = () => state.onChange?.(changed(form));
    form.addEventListener('input', change);
    form.addEventListener('change', change);
  }

  function changed(form) {
    const state = forms.get(form);
    return !!state && (snapshot(form) !== state.baseline || state.extraDirty?.() === true);
  }

  function outstanding(root = document) {
    if (!root) return [];
    const candidates = root.matches?.('form[data-teacher-edit]') ? [root] : [...root.querySelectorAll('form[data-teacher-edit]')];
    return candidates.filter(form => forms.get(form)?.saving || changed(form));
  }

  function saved(form) {
    const state = forms.get(form);
    if (state) state.baseline = snapshot(form);
  }

  function lock(form) {
    const state = forms.get(form);
    if (!state) return () => {};
    state.saving = true;
    form.inert = true;
    return () => { state.saving = false; form.inert = false; };
  }

  function confirmLeave() {
    if (question) return question;
    const opener = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'subscription-dialog teacher-edits-dialog';
    dialog.setAttribute('aria-labelledby', 'teacherEditsTitle');
    dialog.innerHTML = `<form method="dialog">
      <h2 id="teacherEditsTitle">Есть несохранённые правки</h2>
      <p>Если уйти, изменения в открытых формах будут сброшены.</p>
      <div class="actions"><button type="submit" value="stay" class="primary" autofocus>Остаться</button>
      <button type="submit" value="discard" class="secondary">Уйти без сохранения</button></div>
      </form>`;
    document.body.append(dialog);
    question = new Promise(resolve => {
      const finish = discard => {
        dialog.close();
        dialog.remove();
        question = null;
        if (!discard) requestAnimationFrame(() => {
          if (question) return;
          if (opener?.isConnected && !opener.disabled && opener !== document.body) opener.focus({preventScroll:true});
          else outstanding()[0]?.querySelector('input, textarea, select, button')?.focus({preventScroll:true});
        });
        resolve(discard);
      };
      dialog.addEventListener('submit', event => {
        event.preventDefault();
        finish(event.submitter?.value === 'discard');
      });
      dialog.addEventListener('cancel', event => {
        event.preventDefault();
        finish(false);
      });
    });
    const [stay, discard] = dialog.querySelectorAll('button');
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Tab') return;
      event.preventDefault();
      const current = document.activeElement;
      (current === stay ? discard : current === discard ? stay : event.shiftKey ? discard : stay).focus();
    });
    dialog.showModal();
    stay.focus();
    return question;
  }

  async function leave(root) {
    const pending = outstanding(root);
    if (!pending.length) return true;
    if (pending.some(form => forms.get(form).saving)) {
      Portal.toast('Сохранение ещё выполняется', 'Дождитесь результата.');
      return false;
    }
    if (!await confirmLeave()) return false;
    for (const form of pending) {
      forms.get(form).onDiscard?.();
      saved(form);
    }
    return true;
  }

  function address(url, replace = false, details = {}) {
    if (!replace) position++;
    history[replace ? 'replaceState' : 'pushState']({ ...details, [historyKey]: position }, '', url);
  }

  async function pop(event, open) {
    const target = event.state?.[historyKey];
    if (restoring) {
      if (target !== position) return;
      const { delta } = restoring;
      restoring = null;
      if (await leave()) history.go(delta);
      return;
    }
    if (outstanding().length && Number.isInteger(target) && target !== position) {
      restoring = { delta: target - position };
      history.go(-restoring.delta);
      return;
    }
    if (Number.isInteger(target)) position = target;
    return open();
  }

  function editorRoute() {
    const uid = new URLSearchParams(location.search).get('editTeacher');
    return TeacherLinks.valid(uid) ? { uid, fromCard: history.state?.teacherEditorFromCard === true } : null;
  }

  window.addEventListener('beforeunload', event => {
    if (!outstanding().length) return;
    event.preventDefault();
    event.returnValue = '';
  });

  return { track, outstanding, saved, lock, leave, address, pop, editorRoute };
})();
