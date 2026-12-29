const StudentMaterials = (() => {
  let mode = 'mine', searchText = '', subjectId = '';
  const normalize = value => value.normalize('NFC').toLocaleLowerCase('ru').replaceAll('ё', 'е');
  const retry = message => `<p role="alert">${message}</p><button type="button" class="secondary" data-material-retry>Повторить</button>`;
  const emptyMine = message => `<div class="empty-state"><p>${message}</p><button type="button" class="secondary" data-material-mode="all">Посмотреть все доступные</button></div>`;

  function row(material) {
    const open = PageLinks.link({ materialId: material.id, fromMaterials: true }, 'Открыть');
    const action = material.hasDownload
      ? `<button type="button" class="secondary" data-material-download="${escapeHtml(material.id)}">Скачать</button>` : open;
    return `<article class="item learning-row student-material-row">
      <div><h3>${escapeHtml(material.title)}</h3><p class="meta">${escapeHtml(material.subjectTitle || 'Общий материал')}</p></div>
      ${action}<p class="student-material-download-status" role="status"></p>
    </article>`;
  }

  async function download(button) {
    const status = button.closest('article').querySelector('[role="status"]');
    button.disabled = true;
    status.textContent = '';
    try {
      const material = await callFunction('getMaterial', { materialId: button.dataset.materialDownload });
      const href = safeMaterialUrl(material.fileUrl);
      if (!href) throw new Error('Файл недоступен.');
      if (button.isConnected) location.assign(href);
    } catch (error) {
      status.textContent = error.message || 'Не удалось скачать файл.';
    } finally { button.disabled = false; }
  }

  function render(root, currentSubjects) {
    root.innerHTML = `<section class="student-materials">
      <div class="learning-page-heading"><h2>Материалы</h2></div>
      <nav class="learning-section-switch" aria-label="Список материалов">
        <button type="button" data-material-mode="mine" aria-pressed="false">По моим предметам</button>
        <button type="button" data-material-mode="all" aria-pressed="false">Все доступные</button>
      </nav>
      <div class="student-material-filters" hidden>
        <div><label for="studentMaterialSearch">Поиск по названию</label><input type="search" id="studentMaterialSearch" autocomplete="off"></div>
        <div><label for="studentMaterialSubject">Предмет</label><select id="studentMaterialSubject"><option value="">Все предметы</option></select></div>
      </div>
      <div data-material-results aria-live="polite"></div>
    </section>`;
    const panel = root.firstElementChild, results = panel.querySelector('[data-material-results]');
    const filters = panel.querySelector('.student-material-filters');
    const search = panel.querySelector('input'), subject = panel.querySelector('select');
    const tabs = panel.querySelectorAll('nav button');
    let rows = null, subjects = null, materialError = false, subjectError = false;
    let materialsPending = false, subjectsPending = false;
    search.value = searchText;

    function draw() {
      if (!panel.isConnected) return;
      const all = mode === 'all';
      for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.materialMode === mode));
      filters.hidden = !all || !rows;
      if (materialError || (!all && subjectError)) {
        results.innerHTML = retry(materialError ? 'Не удалось загрузить материалы.' : 'Не удалось загрузить текущие предметы.');
        return;
      }
      if (!rows || (!all && !subjects)) {
        results.innerHTML = '<p role="status">Загрузка материалов…</p>';
        return;
      }

      let matches;
      if (all) {
        const words = normalize(searchText).trim().split(/\s+/u).filter(Boolean);
        matches = rows.filter(material => (!subject.value || material.subjectId === subject.value) &&
          words.every(word => normalize(material.title).includes(word)));
        results.innerHTML = matches.map(row).join('') || `<p class="empty-state">${rows.length ? 'Поиск не нашёл материалов.' : 'Доступных материалов пока нет.'}</p>`;
        return;
      }
      const ids = new Set(currentSubjects(subjects).map(item => item.id));
      matches = rows.filter(material => ids.has(material.subjectId));
      results.innerHTML = AppConnection.note(subjects) + (matches.map(row).join('') || emptyMine(ids.size
        ? 'По твоим предметам пока нет материалов.'
        : 'Не удалось определить группу или текущие предметы. Проверь учебные данные в профиле.'));
    }

    function load() {
      if (!rows && !materialsPending) {
        materialsPending = true;
        materialError = false;
        callFunction('listMaterials', { catalog: true }).then(materials => {
          const options = new Map(materials.filter(item => item.subjectId).map(item => [item.subjectId, item.subjectTitle]));
          for (const [id, title] of [...options].sort((a, b) => a[1].localeCompare(b[1], 'ru'))) {
            subject.add(new Option(title, id));
          }
          subject.value = options.has(subjectId) ? subjectId : '';
          rows = materials;
        }).catch(() => { materialError = true; }).finally(() => { materialsPending = false; draw(); });
      }
      if (!subjects && !subjectsPending) {
        subjectsPending = true;
        subjectError = false;
        callFunction('listSubjects').then(value => { subjects = value; }, () => { subjectError = true; })
          .finally(() => { subjectsPending = false; if (mode === 'mine') draw(); });
      }
      draw();
    }

    search.addEventListener('input', () => { searchText = search.value; draw(); });
    subject.addEventListener('change', () => { subjectId = subject.value; draw(); });
    panel.addEventListener('click', event => {
      const toggle = event.target.closest('[data-material-mode]');
      if (toggle) {
        const wasInResults = results.contains(toggle);
        mode = toggle.dataset.materialMode;
        draw();
        if (wasInResults) tabs[1].focus();
      }
      if (event.target.closest('[data-material-retry]')) load();
      const file = event.target.closest('[data-material-download]');
      if (file) download(file);
    });
    load();
  }

  return { render };
})();
