import { LIMITS, validateQuest } from './LevelFormat.js';

const $ = id => document.getElementById(id);

export class QuestEditor {
  constructor(catalog, changed) {
    this.catalog = catalog;
    this.changed = changed;
    this.panel = $('quest-tool');
    this.form = $('quest-form');
    this.list = $('quest-selection');
    this.quests = new Map();
    this.field('item').replaceChildren(new Option('Без предмета', ''), ...catalog.items.map(({ id, name }) => new Option(name, id)));
    this.field('type').addEventListener('change', () => this.updateTargets());
    this.field('targetId').addEventListener('change', () => this.updateLimits());
    this.field('item').addEventListener('change', () => this.updateLimits());
    this.form.addEventListener('input', () => {
      this.pending = true;
      this.message('Примените изменения квеста перед сохранением или публикацией карты.');
    });
    this.form.addEventListener('submit', event => { event.preventDefault(); this.save(); });
    this.list.addEventListener('change', () => {
      if (this.pending && !window.confirm('Сбросить изменения в форме квеста?')) this.list.value = this.selected;
      else this.open(this.list.value);
    });
    $('quest-remove').addEventListener('click', () => this.remove());
    this.install([]);
  }

  field(name) { return this.form.elements.namedItem(name); }

  message(text, error = false) {
    const node = $('quest-edit-status');
    node.textContent = text;
    node.classList.toggle('error', error);
  }

  updateTargets(selected) {
    const kill = this.field('type').value === 'kill';
    const target = this.field('targetId');
    target.replaceChildren(...this.catalog[kill ? 'monsters' : 'items'].map(({ id, name }) => new Option(name, id)));
    if (selected) target.value = selected;
    this.updateLimits();
  }

  updateLimits() {
    const findItem = key => this.catalog.items.find(item => item.id === this.field(key).value);
    const target = this.field('type').value === 'collect' && findItem('targetId');
    this.field('requiredCount').max = Math.min(LIMITS.questCount, target ? target.stack : LIMITS.questCount);
    const item = findItem('item'), quantity = this.field('quantity');
    quantity.disabled = !item;
    quantity.max = item?.stack ?? 1;
  }

  install(quests) {
    this.quests = new Map(quests.map(quest => [quest.id, quest]));
    this.refresh();
    this.open('');
  }

  refresh() {
    this.list.replaceChildren(new Option('Новый квест', ''), ...[...this.quests.values()].map(({ title, id }) => new Option(title, id)));
  }

  open(id) {
    const quest = this.quests.get(id);
    this.selected = quest?.id ?? '';
    this.list.value = this.selected;
    this.form.reset();
    if (quest) {
      for (const key of ['title', 'description', 'type', 'requiredCount']) this.field(key).value = quest[key];
      for (const key of ['xp', 'gold', 'item', 'quantity']) if (quest.reward[key] !== undefined) this.field(key).value = quest.reward[key];
    }
    this.updateTargets(quest?.targetId);
    $('quest-apply').textContent = quest ? 'Сохранить квест' : 'Добавить квест';
    $('quest-remove').hidden = !quest;
    this.pending = false;
    this.message('');
  }

  save() {
    try {
      if (!this.selected && this.quests.size >= LIMITS.quests) throw new RangeError('Достигнут лимит квестов на карте.');
      const read = key => this.field(key).value;
      const item = read('item');
      const quest = validateQuest({
        id: this.selected || crypto.randomUUID(), title: read('title'), description: read('description'),
        type: read('type'), targetId: read('targetId'), requiredCount: Number(read('requiredCount')),
        reward: { xp: Number(read('xp')), gold: Number(read('gold')), ...(item ? { item, quantity: Number(read('quantity')) } : {}) },
      }, this.catalog);
      this.quests.set(quest.id, quest);
      this.refresh();
      this.open(quest.id);
      this.changed();
      this.message('Квест сохранён в карте. Назначьте его в режиме NPC.');
    } catch (error) { this.message(error.message, true); }
  }

  remove() {
    if (!this.selected || !window.confirm('Удалить квест из карты и из списков NPC?')) return;
    this.quests.delete(this.selected);
    this.refresh();
    this.open('');
    this.changed();
  }

  requireApplied() {
    if (this.pending) throw new Error('В режиме «Квесты» примените изменения формы перед сохранением или публикацией.');
  }

  serialize() { return [...this.quests.values()]; }
}
